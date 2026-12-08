import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { nowIso } from '../utils/date.js';
import { config } from '../config.js';

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

notificationsRouter.get('/', (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT n.*,
             (SELECT json_group_array(json_object('channel', nd.channel, 'status', nd.status, 'error_message', nd.error_message))
              FROM notification_deliveries nd WHERE nd.notification_id = n.id) as deliveries_json
      FROM notifications n
      WHERE n.user_id = ?
      ORDER BY n.id DESC LIMIT 60
    `)
    .all(req.user!.id) as Array<Record<string, unknown>>;

  res.json({
    notifications: rows.map((r) => ({
      ...r,
      deliveries: JSON.parse(String(r.deliveries_json || '[]')),
    })),
    channelsConfigured: {
      inApp: true,
      emailSmtp: config.smtp.isConfigured,
      whatsapp: config.whatsapp.isConfigured,
      webPush: config.webPush.isConfigured,
      vapidPublicKey: config.webPush.isConfigured ? config.webPush.publicKey : null,
    },
  });
});

notificationsRouter.post('/push-subscribe', (req, res) => {
  const schema = z.object({
    endpoint: z.string().url(),
    keys: z.object({ p256dh: z.string().min(10), auth: z.string().min(6) }),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid push subscription payload' });
    return;
  }
  const db = getDb();
  db.prepare(`
    INSERT INTO web_push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth
  `).run(req.user!.id, parsed.data.endpoint, parsed.data.keys.p256dh, parsed.data.keys.auth, req.get('user-agent') || null, nowIso());
  res.status(201).json({ ok: true });
});

notificationsRouter.post('/:id/read', (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1, read_at = ? WHERE id = ? AND user_id = ?').run(
    nowIso(),
    Number(req.params.id),
    req.user!.id
  );
  res.json({ ok: true });
});

notificationsRouter.post('/read-all', (req, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND is_read = 0').run(
    nowIso(),
    req.user!.id
  );
  res.json({ ok: true });
});

notificationsRouter.get('/preferences', (req, res) => {
  const db = getDb();
  let prefs = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(req.user!.id);
  if (!prefs) {
    db.prepare('INSERT INTO notification_preferences (user_id, updated_at) VALUES (?, ?)').run(req.user!.id, nowIso());
    prefs = db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(req.user!.id);
  }
  res.json({ preferences: prefs });
});

notificationsRouter.put('/preferences', (req, res) => {
  const schema = z.object({
    inAppEnabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    whatsappEnabled: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    feeReminders: z.boolean().optional(),
    menuUpdates: z.boolean().optional(),
    announcements: z.boolean().optional(),
    marketingOptIn: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preferences' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  db.prepare(`
    UPDATE notification_preferences SET
      in_app_enabled = COALESCE(?, in_app_enabled),
      email_enabled = COALESCE(?, email_enabled),
      whatsapp_enabled = COALESCE(?, whatsapp_enabled),
      push_enabled = COALESCE(?, push_enabled),
      fee_reminders = COALESCE(?, fee_reminders),
      menu_updates = COALESCE(?, menu_updates),
      announcements = COALESCE(?, announcements),
      marketing_opt_in = COALESCE(?, marketing_opt_in),
      updated_at = ?
    WHERE user_id = ?
  `).run(
    d.inAppEnabled !== undefined ? (d.inAppEnabled ? 1 : 0) : null,
    d.emailEnabled !== undefined ? (d.emailEnabled ? 1 : 0) : null,
    d.whatsappEnabled !== undefined ? (d.whatsappEnabled ? 1 : 0) : null,
    d.pushEnabled !== undefined ? (d.pushEnabled ? 1 : 0) : null,
    d.feeReminders !== undefined ? (d.feeReminders ? 1 : 0) : null,
    d.menuUpdates !== undefined ? (d.menuUpdates ? 1 : 0) : null,
    d.announcements !== undefined ? (d.announcements ? 1 : 0) : null,
    d.marketingOptIn !== undefined ? (d.marketingOptIn ? 1 : 0) : null,
    nowIso(),
    req.user!.id
  );
  res.json({ preferences: db.prepare('SELECT * FROM notification_preferences WHERE user_id = ?').get(req.user!.id) });
});
