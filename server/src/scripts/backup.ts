import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getDb, closeDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';

runMigrations();
const db = getDb();
fs.mkdirSync(config.backupDir, { recursive: true });
const backupFile = path.join(config.backupDir, `manual-backup-${Date.now()}.sqlite`);
db.exec(`VACUUM INTO '${backupFile.replace(/'/g, "''")}'`);
closeDb();
console.log('Backup created:', backupFile);
