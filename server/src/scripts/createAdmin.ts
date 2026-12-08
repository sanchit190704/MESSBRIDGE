import { z } from 'zod';
import { getDb, withTransaction, closeDb } from '../db/connection.js';
import { runMigrations } from '../db/migrate.js';
import { hashPassword } from '../utils/crypto.js';
import { nowIso } from '../utils/date.js';
import { logAudit } from '../services/audit.js';

const input = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().transform((s) => s.toLowerCase()),
  phone: z.string().trim().regex(/^[0-9]{10,15}$/),
  password: z.string().min(14).max(128),
}).safeParse({
  name: process.env.MESSBRIDGE_ADMIN_NAME,
  email: process.env.MESSBRIDGE_ADMIN_EMAIL,
  phone: process.env.MESSBRIDGE_ADMIN_PHONE,
  password: process.env.MESSBRIDGE_ADMIN_PASSWORD,
});

if (!input.success) {
  console.error('Provide a name, email, phone, and a password of 14–128 characters in the admin provisioning environment.');
  process.exitCode = 1;
} else {
  try {
    const db = getDb();
    runMigrations(db);
    const { name, email, phone, password } = input.data;
    const now = nowIso();
    const created = withTransaction(db, () => {
      if (db.prepare('SELECT 1 FROM users WHERE lower(email) = ? OR phone = ?').get(email, phone)) return false;
      const id = Number(db.prepare(`INSERT INTO users (full_name, email, phone, password_hash, role, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'super_admin', 'active', ?, ?)`).run(name, email, phone, hashPassword(password), now, now).lastInsertRowid);
      db.prepare('INSERT INTO notification_preferences (user_id, updated_at) VALUES (?, ?)').run(id, now);
      logAudit(db, { action: 'admin.provisioned', entityType: 'user', entityId: id, after: { role: 'super_admin' } });
      return true;
    });
    if (created) console.log('Admin account created.');
    else { console.error('An account already uses that email or phone. No account was changed.'); process.exitCode = 1; }
  } catch {
    console.error('Admin provisioning failed. Check the database path and permissions.');
    process.exitCode = 1;
  } finally {
    closeDb();
  }
}
