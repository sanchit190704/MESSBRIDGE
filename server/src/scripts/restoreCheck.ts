import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';

if (!fs.existsSync(config.backupDir)) {
  console.error('No backup directory found at', config.backupDir);
  process.exit(1);
}

const files = fs
  .readdirSync(config.backupDir)
  .filter((f) => f.endsWith('.sqlite'))
  .sort((a, b) => fs.statSync(path.join(config.backupDir, b)).mtimeMs - fs.statSync(path.join(config.backupDir, a)).mtimeMs);

if (files.length === 0) {
  console.error('No backup .sqlite files found. Run `npm run backup` first.');
  process.exit(1);
}

const latest = path.join(config.backupDir, files[0]);
const verifyDb = new DatabaseSync(latest);
const integrity = verifyDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
const tables = verifyDb.prepare("SELECT COUNT(*) as cnt FROM sqlite_master WHERE type='table'").get() as { cnt: number };
const bizCount = verifyDb.prepare('SELECT COUNT(*) as cnt FROM businesses').get() as { cnt: number };
verifyDb.close();

if (integrity.integrity_check !== 'ok') {
  console.error('Backup integrity check failed:', integrity);
  process.exit(1);
}

console.log(`Restore check PASSED for ${latest}: integrity=ok, tables=${tables.cnt}, businesses=${bizCount.cnt}`);
