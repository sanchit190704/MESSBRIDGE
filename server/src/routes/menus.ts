import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { createUploader } from '../utils/uploads.js';
import { dispatchNotification } from '../services/notifications.js';

export const menusRouter = Router({ mergeParams: true });
const uploadMenuPhoto = createUploader('public-media', false);

menusRouter.get('/menus', requireBusinessAccess('menus.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const fromDate = String(req.query.from || todayIST());
  const toDate = String(req.query.to || addDaysISO(fromDate, 7));
  const includeTemplates = req.query.templates === 'true';
  const db = getDb();

  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const branchClause = scopedBranch ? 'AND m.branch_id = ?' : '';
  const dateMenus = db
    .prepare(`
      SELECT m.*, br.name as branch_name, u.full_name as updated_by_name
      FROM menus m
      JOIN branches br ON br.id = m.branch_id
      LEFT JOIN users u ON u.id = m.updated_by
      WHERE m.business_id = ? AND m.is_template = 0 AND m.menu_date BETWEEN ? AND ? ${branchClause}
      ORDER BY m.menu_date ASC, CASE m.meal_slot WHEN 'breakfast' THEN 1 WHEN 'lunch' THEN 2 WHEN 'snacks' THEN 3 ELSE 4 END
    `)
    .all(...(scopedBranch ? [bizId, fromDate, toDate, scopedBranch] : [bizId, fromDate, toDate]));

  const templates = includeTemplates
    ? db
        .prepare(`SELECT * FROM menus WHERE business_id = ? AND is_template = 1 ${branchClause} ORDER BY day_of_week ASC, meal_slot ASC`)
        .all(...(scopedBranch ? [bizId, scopedBranch] : [bizId]))
    : [];

  res.json({ menus: dateMenus, templates });
});

const menuItemSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(250).default(''),
  dietary: z.enum(['veg', 'non_veg', 'jain', 'egg']).default('veg'),
  allergens: z.array(z.string()).default([]),
});

const saveMenuSchema = z.object({
  branchId: z.number().int().positive().optional(),
  menuDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  dayOfWeek: z.number().int().min(0).max(6).optional().nullable(),
  isTemplate: z.boolean().default(false),
  templateName: z.string().max(100).optional().nullable(),
  mealSlot: z.enum(['breakfast', 'lunch', 'snacks', 'dinner']),
  items: z.array(menuItemSchema).min(1),
  isPublished: z.boolean().default(true),
  publishAt: z.string().optional().nullable(),
  publicVisible: z.boolean().default(true),
  photoUrl: z.string().max(300).optional().nullable(),
});

menusRouter.post('/menus', requireBusinessAccess('menus.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const parsed = saveMenuSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid menu payload' });
    return;
  }
  const d = parsed.data;
  if (!d.isTemplate && !d.menuDate) {
    res.status(400).json({ error: 'menuDate is required for scheduled daily menus' });
    return;
  }

  const db = getDb();
  let branchId: number | null;
  try {
    branchId = resolveScopedBranchId(req, d.branchId);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }
  if (!branchId) {
    const mainBr = db.prepare('SELECT id FROM branches WHERE business_id = ? ORDER BY is_main DESC, id ASC LIMIT 1').get(bizId) as { id: number };
    branchId = mainBr.id;
  }

  const now = nowIso();
  const itemsJson = JSON.stringify(d.items);

  const menuId = withTransaction(db, () => {
    const existing = !d.isTemplate
      ? (db
          .prepare('SELECT id FROM menus WHERE business_id = ? AND branch_id = ? AND is_template = 0 AND menu_date = ? AND meal_slot = ?')
          .get(bizId, branchId, d.menuDate!, d.mealSlot) as { id: number } | undefined)
      : undefined;

    let id: number;
    if (existing) {
      db.prepare(`
        UPDATE menus SET items_json = ?, photo_url = COALESCE(?, photo_url), is_published = ?, publish_at = ?, public_visible = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(itemsJson, d.photoUrl ?? null, d.isPublished ? 1 : 0, d.publishAt ?? null, d.publicVisible ? 1 : 0, req.user!.id, now, existing.id);
      id = existing.id;
    } else {
      const info = db
        .prepare(`
          INSERT INTO menus (business_id, branch_id, menu_date, day_of_week, is_template, template_name, meal_slot, items_json, photo_url, is_published, publish_at, public_visible, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          bizId,
          branchId,
          d.menuDate ?? null,
          d.dayOfWeek ?? null,
          d.isTemplate ? 1 : 0,
          d.templateName ?? null,
          d.mealSlot,
          itemsJson,
          d.photoUrl ?? null,
          d.isPublished ? 1 : 0,
          d.publishAt ?? null,
          d.publicVisible ? 1 : 0,
          req.user!.id,
          now,
          now
        );
      id = Number(info.lastInsertRowid);
    }

    db.prepare('INSERT INTO menu_change_logs (menu_id, business_id, changed_by, summary, snapshot_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      bizId,
      req.user!.id,
      existing ? `Updated ${d.mealSlot} menu` : `Created ${d.mealSlot} menu`,
      itemsJson,
      now
    );

    return id;
  });

  if (d.isPublished && !d.isTemplate && d.menuDate === todayIST()) {
    const linkedUsers = db
      .prepare("SELECT DISTINCT user_id FROM customers WHERE business_id = ? AND branch_id = ? AND user_id IS NOT NULL AND status = 'active'")
      .all(bizId, branchId) as Array<{ user_id: number }>;
    for (const u of linkedUsers) {
      await dispatchNotification(db, {
        userId: u.user_id,
        businessId: bizId,
        type: 'menu_updated',
        title: `Today's ${d.mealSlot.toUpperCase()} Menu Published`,
        body: d.items.map((i) => i.name).join(', '),
        linkUrl: '/portal',
        channels: ['in_app'],
      });
    }
  }

  res.status(201).json({ menu: db.prepare('SELECT * FROM menus WHERE id = ?').get(menuId) });
});

menusRouter.post('/menus/photo', requireBusinessAccess('menus.manage'), uploadMenuPhoto.single('photo'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Menu photo is required' });
    return;
  }
  res.json({ photoUrl: `/uploads/public-media/${path.basename(req.file.path)}` });
});

menusRouter.get('/menus/:menuId/history', requireBusinessAccess('menus.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const menuId = Number(req.params.menuId);
  const db = getDb();
  const logs = db
    .prepare(`
      SELECT l.*, u.full_name as changed_by_name
      FROM menu_change_logs l
      LEFT JOIN users u ON u.id = l.changed_by
      WHERE l.menu_id = ? AND l.business_id = ?
      ORDER BY l.id DESC
    `)
    .all(menuId, bizId);
  res.json({ history: logs });
});

menusRouter.get('/announcements', requireBusinessAccess('menus.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT a.*, br.name as branch_name, c.full_name as target_customer_name,
             (SELECT COUNT(*) FROM announcement_reads ar WHERE ar.announcement_id = a.id) as read_count
      FROM announcements a
      LEFT JOIN branches br ON br.id = a.branch_id
      LEFT JOIN customers c ON c.id = a.target_customer_id
      WHERE a.business_id = ?
      ORDER BY a.id DESC LIMIT 100
    `)
    .all(bizId);
  res.json({ announcements: rows });
});

menusRouter.post('/announcements', requireBusinessAccess('announcements.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    branchId: z.number().int().positive().optional().nullable(),
    targetCustomerId: z.number().int().positive().optional().nullable(),
    category: z.enum(['general', 'holiday', 'closure', 'special_meal', 'price_change']),
    title: z.string().min(3).max(160),
    message: z.string().min(3).max(2000),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid announcement' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const now = nowIso();

  const info = db
    .prepare(`
      INSERT INTO announcements (business_id, branch_id, target_customer_id, category, title, message, effective_date, is_published, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)
    .run(bizId, d.branchId ?? null, d.targetCustomerId ?? null, d.category, d.title.trim(), d.message.trim(), d.effectiveDate ?? null, req.user!.id, now);

  // Notify targeted customers
  const custQuery = d.targetCustomerId
    ? db.prepare('SELECT user_id FROM customers WHERE id = ? AND business_id = ? AND user_id IS NOT NULL').all(d.targetCustomerId, bizId)
    : d.branchId
      ? db.prepare("SELECT DISTINCT user_id FROM customers WHERE business_id = ? AND branch_id = ? AND user_id IS NOT NULL AND status IN ('active','paused','overdue')").all(bizId, d.branchId)
      : db.prepare("SELECT DISTINCT user_id FROM customers WHERE business_id = ? AND user_id IS NOT NULL AND status IN ('active','paused','overdue')").all(bizId);

  for (const row of custQuery as Array<{ user_id: number }>) {
    await dispatchNotification(db, {
      userId: row.user_id,
      businessId: bizId,
      type: `announcement_${d.category}`,
      title: d.title.trim(),
      body: d.message.trim(),
      linkUrl: '/portal',
    });
  }

  res.status(201).json({ announcement: db.prepare('SELECT * FROM announcements WHERE id = ?').get(Number(info.lastInsertRowid)) });
});
