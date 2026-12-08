import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { config } from '../config.js';
import { generateRandomToken } from './crypto.js';

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DOC_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function createUploader(subFolder: 'public-media' | 'private-docs' | 'bills' | 'complaints', allowPdf = false) {
  const targetDir = path.join(config.uploadDir, subFolder);
  ensureDir(targetDir);

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureDir(targetDir);
      cb(null, targetDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '');
      const safeExt = ext || '.bin';
      cb(null, `${Date.now()}-${generateRandomToken(8)}${safeExt}`);
    },
  });

  const allowed = allowPdf ? DOC_MIMES : IMAGE_MIMES;
  return multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      if (!allowed.has(file.mimetype)) {
        cb(new Error(`Unsupported file type: ${file.mimetype}`));
        return;
      }
      cb(null, true);
    },
  });
}
