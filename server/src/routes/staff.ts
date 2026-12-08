import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess } from '../middleware/auth.js';
import { ALL_STAFF_PERMISSIONS, ROLE_PERMISSION_PRESETS } from '../db/seed.js';
import { hashPassword } from '../utils/crypto.js';
import { nowIso } from '../utils/date.js';
import { logAudit } from '../services/audit.js';

export const staffRouter = Router({ mergeParams: true });

// --- BRANCHES ---
staffRouter.get('/branches', requireBusinessAccess(undefined, { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const branches = db.prepare('SELECT * FROM branches WHERE business_id = ? ORDER BY is_main DESC, id ASC').all(bizId);
  res.json({ branches });
});

staffRouter.post('/branches', requireBusinessAccess('settings.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    name: z.string().min(2).max(120),
    code: z.string().min(2).max(20),
    phone: z.string().max(15).optional(),
    address: z.string().min(5).max(300),
    locality: z.string().min(2).max(100),
    city: z.string().default('Nagpur'),
    pinCode: z.string().regex(/^\d{6}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid branch payload' });
    return;
  }

  const db = getDb();
  const plan = db
    .prepare(`
      SELECT sp.branch_limit, sp.name
      FROM business_subscriptions bs
      JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE bs.business_id = ? ORDER BY bs.id DESC LIMIT 1
    `)
    .get(bizId) as { branch_limit: number; name: string } | undefined;

  const existingBranches = db
    .prepare('SELECT COUNT(*) as cnt FROM branches WHERE business_id = ? AND is_active = 1')
    .get(bizId) as { cnt: number };

  if (plan && existingBranches.cnt >= plan.branch_limit) {
    res.status(403).json({
      error: `Your ${plan.name} plan allows up to ${plan.branch_limit} branch(es). Upgrade to Multi-Branch Pro to add more branches.`,
    });
    return;
  }

  const d = parsed.data;
  const now = nowIso();
  try {
    const info = db
      .prepare(`
        INSERT INTO branches (business_id, name, code, phone, address, locality, city, pin_code, is_main, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
      `)
      .run(bizId, d.name.trim(), d.code.trim().toUpperCase(), d.phone ?? null, d.address.trim(), d.locality.trim(), d.city.trim(), d.pinCode, now, now);
    res.status(201).json({ branch: db.prepare('SELECT * FROM branches WHERE id = ?').get(Number(info.lastInsertRowid)) });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

// --- STAFF & GRANULAR PERMISSIONS ---
staffRouter.get('/staff', requireBusinessAccess('staff.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const members = db
    .prepare(`
      SELECT bm.*, u.full_name, u.email, u.phone, u.status as user_status, br.name as branch_name
      FROM business_memberships bm
      JOIN users u ON u.id = bm.user_id
      LEFT JOIN branches br ON br.id = bm.branch_id
      WHERE bm.business_id = ?
      ORDER BY CASE bm.staff_role WHEN 'owner' THEN 0 ELSE 1 END, bm.id ASC
    `)
    .all(bizId) as Array<Record<string, unknown>>;

  res.json({
    staff: members.map((m) => ({ ...m, permissions: JSON.parse(String(m.permissions_json || '[]')) })),
    availablePermissions: ALL_STAFF_PERMISSIONS,
    rolePresets: ROLE_PERMISSION_PRESETS,
  });
});

staffRouter.post('/staff', requireBusinessAccess('staff.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    fullName: z.string().min(2).max(120),
    phone: z.string().min(10).max(15),
    email: z.string().email().optional().or(z.literal('')),
    password: z.string().min(8).max(128),
    staffRole: z.enum(['accountant', 'attendance_manager', 'kitchen_manager', 'branch_manager', 'general_staff']),
    branchId: z.number().int().positive().optional().nullable(),
    permissions: z.array(z.string()).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid staff payload' });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const plan = db
    .prepare(`
      SELECT sp.staff_limit, sp.name
      FROM business_subscriptions bs
      JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE bs.business_id = ? ORDER BY bs.id DESC LIMIT 1
    `)
    .get(bizId) as { staff_limit: number; name: string } | undefined;

  const activeStaff = db
    .prepare("SELECT COUNT(*) as cnt FROM business_memberships WHERE business_id = ? AND staff_role != 'owner' AND status = 'active'")
    .get(bizId) as { cnt: number };

  if (plan && activeStaff.cnt >= plan.staff_limit) {
    res.status(403).json({ error: `Your ${plan.name} plan allows up to ${plan.staff_limit} staff accounts.` });
    return;
  }

  const perms = d.permissions && d.permissions.length > 0 ? d.permissions : ROLE_PERMISSION_PRESETS[d.staffRole];
  const now = nowIso();
  const cleanPhone = d.phone.trim();
  const cleanEmail = d.email?.trim() ? d.email.trim().toLowerCase() : null;

  const membership = withTransaction(db, () => {
    let user = db
      .prepare('SELECT id FROM users WHERE phone = ? OR (email IS NOT NULL AND email = ?)')
      .get(cleanPhone, cleanEmail) as { id: number } | undefined;

    if (!user) {
      const uInfo = db
        .prepare(`
          INSERT INTO users (full_name, email, phone, password_hash, role, status, terms_accepted_at, privacy_accepted_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'staff', 'active', ?, ?, ?, ?)
        `)
        .run(d.fullName.trim(), cleanEmail, cleanPhone, hashPassword(d.password), now, now, now, now);
      user = { id: Number(uInfo.lastInsertRowid) };
      db.prepare('INSERT INTO notification_preferences (user_id, updated_at) VALUES (?, ?)').run(user.id, now);
    }

    const existingMem = db
      .prepare('SELECT id FROM business_memberships WHERE business_id = ? AND user_id = ?')
      .get(bizId, user.id) as { id: number } | undefined;

    if (existingMem) {
      db.prepare(
        "UPDATE business_memberships SET branch_id = ?, staff_role = ?, permissions_json = ?, status = 'active', updated_at = ? WHERE id = ?"
      ).run(d.branchId ?? null, d.staffRole, JSON.stringify(perms), now, existingMem.id);
      return db.prepare('SELECT * FROM business_memberships WHERE id = ?').get(existingMem.id);
    }

    const mInfo = db
      .prepare(`
        INSERT INTO business_memberships (business_id, branch_id, user_id, staff_role, permissions_json, invited_contact, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `)
      .run(bizId, d.branchId ?? null, user.id, d.staffRole, JSON.stringify(perms), cleanPhone, now, now);

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId: d.branchId ?? null,
      action: 'staff.added',
      entityType: 'business_membership',
      entityId: Number(mInfo.lastInsertRowid),
      after: { fullName: d.fullName, staffRole: d.staffRole, permissions: perms },
      ipAddress: req.ip,
    });

    return db.prepare('SELECT * FROM business_memberships WHERE id = ?').get(Number(mInfo.lastInsertRowid));
  });

  res.status(201).json({ membership });
});

staffRouter.put('/staff/:memberId', requireBusinessAccess('staff.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const memberId = Number(req.params.memberId);
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM business_memberships WHERE id = ? AND business_id = ?')
    .get(memberId, bizId) as { id: number; staff_role: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Staff membership not found' });
    return;
  }
  if (existing.staff_role === 'owner') {
    res.status(400).json({ error: 'Owner permissions cannot be restricted' });
    return;
  }

  const schema = z.object({
    staffRole: z.enum(['accountant', 'attendance_manager', 'kitchen_manager', 'branch_manager', 'general_staff']).optional(),
    branchId: z.number().int().positive().nullable().optional(),
    permissions: z.array(z.string()).optional(),
    status: z.enum(['active', 'deactivated']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid staff update payload' });
    return;
  }
  const d = parsed.data;
  const now = nowIso();

  db.prepare(`
    UPDATE business_memberships SET
      staff_role = COALESCE(?, staff_role),
      branch_id = CASE WHEN ? THEN ? ELSE branch_id END,
      permissions_json = COALESCE(?, permissions_json),
      status = COALESCE(?, status),
      updated_at = ?
    WHERE id = ? AND business_id = ?
  `).run(
    d.staffRole ?? null,
    d.branchId !== undefined ? 1 : 0,
    d.branchId ?? null,
    d.permissions ? JSON.stringify(d.permissions) : null,
    d.status ?? null,
    now,
    memberId,
    bizId
  );

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    action: 'staff.permissions_updated',
    entityType: 'business_membership',
    entityId: memberId,
    after: d,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});
