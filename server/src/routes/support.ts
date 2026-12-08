import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { generateCode } from '../utils/crypto.js';
import { nowIso } from '../utils/date.js';

export const supportRouter = Router();
supportRouter.use(requireAuth);

supportRouter.get('/tickets', (req, res) => {
  const db = getDb();
  const rows =
    req.user!.role === 'super_admin'
      ? db
          .prepare(`
            SELECT t.*, u.full_name as user_name, b.name as business_name
            FROM support_tickets t
            JOIN users u ON u.id = t.user_id
            LEFT JOIN businesses b ON b.id = t.business_id
            ORDER BY t.id DESC
          `)
          .all()
      : db
          .prepare(`
            SELECT t.*, b.name as business_name
            FROM support_tickets t
            LEFT JOIN businesses b ON b.id = t.business_id
            WHERE t.user_id = ?
            ORDER BY t.id DESC
          `)
          .all(req.user!.id);

  res.json({ tickets: rows });
});

supportRouter.post('/tickets', (req, res) => {
  const schema = z.object({
    businessId: z.number().int().positive().optional().nullable(),
    subject: z.string().min(3).max(160),
    category: z.string().min(2).max(60),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
    message: z.string().min(5).max(2000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ticket' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const now = nowIso();
  const code = generateCode('TKT');

  const ticket = withTransaction(db, () => {
    const info = db
      .prepare(`
        INSERT INTO support_tickets (ticket_code, user_id, business_id, subject, category, priority, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)
      `)
      .run(code, req.user!.id, d.businessId ?? null, d.subject.trim(), d.category.trim(), d.priority, now, now);
    const tid = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO support_ticket_messages (ticket_id, sender_user_id, message, created_at) VALUES (?, ?, ?, ?)').run(
      tid,
      req.user!.id,
      d.message.trim(),
      now
    );
    return db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(tid);
  });

  res.status(201).json({ ticket });
});

supportRouter.get('/tickets/:ticketId', (req, res) => {
  const tid = Number(req.params.ticketId);
  const db = getDb();
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(tid) as { user_id: number } | undefined;
  if (!ticket || (req.user!.role !== 'super_admin' && ticket.user_id !== req.user!.id)) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  const messages = db
    .prepare(`
      SELECT m.*, u.full_name as sender_name, u.role as sender_role
      FROM support_ticket_messages m
      JOIN users u ON u.id = m.sender_user_id
      WHERE m.ticket_id = ?
      ORDER BY m.id ASC
    `)
    .all(tid);
  res.json({ ticket, messages });
});

supportRouter.post('/tickets/:ticketId/messages', (req, res) => {
  const tid = Number(req.params.ticketId);
  const message = String(req.body?.message || '').trim();
  const status = req.body?.status ? String(req.body.status) : null;
  if (message.length < 2) {
    res.status(400).json({ error: 'Message is required' });
    return;
  }
  const db = getDb();
  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(tid) as { user_id: number } | undefined;
  if (!ticket || (req.user!.role !== 'super_admin' && ticket.user_id !== req.user!.id)) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  const now = nowIso();
  db.prepare('INSERT INTO support_ticket_messages (ticket_id, sender_user_id, message, created_at) VALUES (?, ?, ?, ?)').run(
    tid,
    req.user!.id,
    message,
    now
  );
  if (status && req.user!.role === 'super_admin' && ['open', 'in_progress', 'waiting_user', 'resolved', 'closed'].includes(status)) {
    db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(status, now, tid);
  } else {
    db.prepare('UPDATE support_tickets SET updated_at = ? WHERE id = ?').run(now, tid);
  }
  res.status(201).json({ ok: true });
});
