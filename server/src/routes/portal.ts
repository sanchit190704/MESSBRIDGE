import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth } from '../middleware/auth.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { generateInvoicePdf, generateReceiptPdf } from '../services/pdf.js';
import { dispatchNotification } from '../services/notifications.js';
import { generateCode } from '../utils/crypto.js';

export const portalRouter = Router();

portalRouter.use(requireAuth);

portalRouter.get('/dashboard', (req, res) => {
  const db = getDb();
  const uid = req.user!.id;
  const today = todayIST();

  const memberships = db
    .prepare(`
      SELECT c.*, b.name as business_name, b.slug as business_slug, b.phone as business_phone,
             b.address as business_address, b.locality, b.attendance_rules_json,
             br.name as branch_name
      FROM customers c
      JOIN businesses b ON b.id = c.business_id
      JOIN branches br ON br.id = c.branch_id
      WHERE c.user_id = ? AND c.deleted_at IS NULL
      ORDER BY c.id DESC
    `)
    .all(uid) as Array<Record<string, unknown>>;

  const custIds = memberships.map((m) => Number(m.id));
  let subscriptions: Array<Record<string, unknown>> = [];
  let invoices: Array<Record<string, unknown>> = [];
  let payments: Array<Record<string, unknown>> = [];
  let attendance: Array<Record<string, unknown>> = [];
  let leaveRequests: Array<Record<string, unknown>> = [];
  let menus: Array<Record<string, unknown>> = [];
  let announcements: Array<Record<string, unknown>> = [];

  if (custIds.length > 0) {
    const placeholders = custIds.map(() => '?').join(',');
    subscriptions = db
      .prepare(`
        SELECT cs.*, mp.name as plan_name, mp.plan_type, mp.meals_included_json, b.name as business_name
        FROM customer_subscriptions cs
        JOIN meal_plans mp ON mp.id = cs.meal_plan_id
        JOIN businesses b ON b.id = cs.business_id
        WHERE cs.customer_id IN (${placeholders})
        ORDER BY cs.id DESC
      `)
      .all(...custIds) as Array<Record<string, unknown>>;

    invoices = db
      .prepare(`
        SELECT i.*, b.name as business_name
        FROM invoices i
        JOIN businesses b ON b.id = i.business_id
        WHERE i.customer_id IN (${placeholders})
        ORDER BY i.id DESC LIMIT 30
      `)
      .all(...custIds) as Array<Record<string, unknown>>;

    payments = db
      .prepare(`
        SELECT p.*, b.name as business_name, i.invoice_number
        FROM payments p
        JOIN businesses b ON b.id = p.business_id
        LEFT JOIN invoices i ON i.id = p.invoice_id
        WHERE p.customer_id IN (${placeholders})
        ORDER BY p.id DESC LIMIT 30
      `)
      .all(...custIds) as Array<Record<string, unknown>>;

    attendance = db
      .prepare(`
        SELECT ar.*, b.name as business_name
        FROM attendance_records ar
        JOIN businesses b ON b.id = ar.business_id
        WHERE ar.customer_id IN (${placeholders})
        ORDER BY ar.attendance_date DESC, ar.id DESC LIMIT 60
      `)
      .all(...custIds) as Array<Record<string, unknown>>;

    leaveRequests = db
      .prepare(`SELECT * FROM leave_pause_requests WHERE customer_id IN (${placeholders}) ORDER BY id DESC LIMIT 20`)
      .all(...custIds) as Array<Record<string, unknown>>;

    const bizIds = [...new Set(memberships.map((m) => Number(m.business_id)))];
    const bizPlaceholders = bizIds.map(() => '?').join(',');
    menus = db
      .prepare(`
        SELECT m.*, b.name as business_name
        FROM menus m
        JOIN businesses b ON b.id = m.business_id
        WHERE m.business_id IN (${bizPlaceholders}) AND m.is_template = 0 AND m.is_published = 1 AND m.menu_date BETWEEN ? AND ?
        ORDER BY m.menu_date ASC
      `)
      .all(...bizIds, today, addDaysISO(today, 6)) as Array<Record<string, unknown>>;

    announcements = db
      .prepare(`
        SELECT a.*, b.name as business_name,
               CASE WHEN ar.id IS NOT NULL THEN 1 ELSE 0 END as is_read
        FROM announcements a
        JOIN businesses b ON b.id = a.business_id
        LEFT JOIN announcement_reads ar ON ar.announcement_id = a.id AND ar.user_id = ?
        WHERE a.business_id IN (${bizPlaceholders}) AND a.is_published = 1
          AND (a.target_customer_id IS NULL OR a.target_customer_id IN (${placeholders}))
        ORDER BY a.id DESC LIMIT 20
      `)
      .all(uid, ...bizIds, ...custIds) as Array<Record<string, unknown>>;
  }

  const enquiries = db
    .prepare(`
      SELECT e.*, b.name as business_name, b.slug as business_slug, mp.name as meal_plan_name
      FROM enquiries e
      JOIN businesses b ON b.id = e.business_id
      LEFT JOIN meal_plans mp ON mp.id = e.meal_plan_id
      WHERE e.customer_user_id = ? OR (e.customer_phone = ? AND ? IS NOT NULL)
      ORDER BY e.id DESC
    `)
    .all(uid, req.user!.phone || '', req.user!.phone);

  const outstandingBalance = invoices
    .filter((i) => ['unpaid', 'partial', 'overdue'].includes(String(i.status)))
    .reduce((sum, i) => sum + Number(i.balance_due || 0), 0);

  res.json({
    customerProfiles: memberships,
    subscriptions,
    outstandingBalance: Number(outstandingBalance.toFixed(2)),
    invoices,
    payments,
    attendance,
    leaveRequests,
    menus,
    announcements,
    enquiries,
  });
});

portalRouter.post('/leave-request', async (req, res) => {
  const schema = z.object({
    customerId: z.number().int().positive(),
    requestType: z.enum(['leave', 'meal_pause']),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    mealSlots: z.array(z.enum(['breakfast', 'lunch', 'snacks', 'dinner'])).min(1),
    reason: z.string().min(3).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid leave request' });
    return;
  }
  const d = parsed.data;
  if (d.endDate < d.startDate) {
    res.status(400).json({ error: 'End date cannot be earlier than start date' });
    return;
  }

  const db = getDb();
  const cust = db
    .prepare('SELECT c.id, c.business_id, c.branch_id, c.full_name, b.owner_user_id FROM customers c JOIN businesses b ON b.id = c.business_id WHERE c.id = ? AND c.user_id = ?')
    .get(d.customerId, req.user!.id) as
    | { id: number; business_id: number; branch_id: number; full_name: string; owner_user_id: number }
    | undefined;
  if (!cust) {
    res.status(403).json({ error: 'Customer profile not found for your account' });
    return;
  }

  const info = db
    .prepare(`
      INSERT INTO leave_pause_requests (business_id, branch_id, customer_id, request_type, start_date, end_date, meal_slots_json, reason, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `)
    .run(cust.business_id, cust.branch_id, cust.id, d.requestType, d.startDate, d.endDate, JSON.stringify(d.mealSlots), d.reason.trim(), nowIso());

  await dispatchNotification(db, {
    userId: cust.owner_user_id,
    businessId: cust.business_id,
    type: 'leave_requested',
    title: `New ${d.requestType === 'meal_pause' ? 'Meal-Pause' : 'Leave'} Request`,
    body: `${cust.full_name} requested ${d.requestType} from ${d.startDate} to ${d.endDate}.`,
    linkUrl: '/app/attendance',
  });

  res.status(201).json({ id: Number(info.lastInsertRowid), status: 'pending' });
});

portalRouter.post('/attendance-correction', (req, res) => {
  const schema = z.object({
    customerId: z.number().int().positive(),
    attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    mealSlot: z.enum(['breakfast', 'lunch', 'snacks', 'dinner']),
    requestedStatus: z.enum(['present', 'absent', 'leave']),
    reason: z.string().min(3).max(400),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid correction request' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const cust = db
    .prepare('SELECT id, business_id, branch_id FROM customers WHERE id = ? AND user_id = ?')
    .get(d.customerId, req.user!.id) as { id: number; business_id: number; branch_id: number } | undefined;
  if (!cust) {
    res.status(403).json({ error: 'Customer profile not found for your account' });
    return;
  }
  const info = db
    .prepare(`
      INSERT INTO attendance_corrections (business_id, branch_id, customer_id, attendance_date, meal_slot, requested_status, reason, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `)
    .run(cust.business_id, cust.branch_id, cust.id, d.attendanceDate, d.mealSlot, d.requestedStatus, d.reason.trim(), nowIso());
  res.status(201).json({ id: Number(info.lastInsertRowid), status: 'pending' });
});

// Self-check-in (only when business attendance rules allow it, prevents duplicates)
portalRouter.post('/self-checkin', (req, res) => {
  const customerId = Number(req.body?.customerId);
  const mealSlot = String(req.body?.mealSlot || 'lunch');
  if (!['breakfast', 'lunch', 'snacks', 'dinner'].includes(mealSlot)) {
    res.status(400).json({ error: 'Invalid meal slot' });
    return;
  }
  const db = getDb();
  const cust = db
    .prepare(`
      SELECT c.id, c.business_id, c.branch_id, c.status, b.attendance_rules_json
      FROM customers c JOIN businesses b ON b.id = c.business_id
      WHERE c.id = ? AND c.user_id = ? AND c.deleted_at IS NULL
    `)
    .get(customerId, req.user!.id) as
    | { id: number; business_id: number; branch_id: number; status: string; attendance_rules_json: string }
    | undefined;

  if (!cust) {
    res.status(403).json({ error: 'Customer profile not found' });
    return;
  }
  const rules = JSON.parse(cust.attendance_rules_json || '{}');
  if (!rules.allowSelfCheckIn) {
    res.status(403).json({ error: 'Self check-in is disabled by this mess. Please use QR scan at the dining counter.' });
    return;
  }

  const today = todayIST();
  const existing = db
    .prepare('SELECT id, status FROM attendance_records WHERE business_id = ? AND customer_id = ? AND attendance_date = ? AND meal_slot = ?')
    .get(cust.business_id, cust.id, today, mealSlot) as { id: number; status: string } | undefined;
  if (existing && existing.status === 'present') {
    res.status(409).json({ error: 'You have already checked in for this meal today.' });
    return;
  }

  const now = nowIso();
  if (existing) {
    db.prepare("UPDATE attendance_records SET status = 'present', check_in_method = 'self_checkin', marked_by = ?, updated_at = ? WHERE id = ?").run(
      req.user!.id,
      now,
      existing.id
    );
  } else {
    db.prepare(`
      INSERT INTO attendance_records (business_id, branch_id, customer_id, attendance_date, meal_slot, status, check_in_method, marked_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'present', 'self_checkin', ?, ?, ?)
    `).run(cust.business_id, cust.branch_id, cust.id, today, mealSlot, req.user!.id, now, now);
  }
  res.json({ ok: true, date: today, mealSlot });
});

portalRouter.post('/announcements/:annId/read', (req, res) => {
  const db = getDb();
  db.prepare('INSERT OR IGNORE INTO announcement_reads (announcement_id, user_id, read_at) VALUES (?, ?, ?)').run(
    Number(req.params.annId),
    req.user!.id,
    nowIso()
  );
  res.json({ ok: true });
});

portalRouter.post('/plan-request', async (req, res) => {
  const schema = z.object({
    customerId: z.number().int().positive(),
    requestKind: z.enum(['renewal', 'plan_change']),
    message: z.string().min(3).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  const db = getDb();
  const cust = db
    .prepare('SELECT c.id, c.business_id, c.full_name, b.owner_user_id FROM customers c JOIN businesses b ON b.id = c.business_id WHERE c.id = ? AND c.user_id = ?')
    .get(parsed.data.customerId, req.user!.id) as
    | { id: number; business_id: number; full_name: string; owner_user_id: number }
    | undefined;
  if (!cust) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const code = generateCode('TKT');
  const now = nowIso();
  const info = db
    .prepare(`
      INSERT INTO support_tickets (ticket_code, user_id, business_id, subject, category, priority, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'medium', 'open', ?, ?)
    `)
    .run(code, req.user!.id, cust.business_id, `Customer ${parsed.data.requestKind} request`, parsed.data.requestKind, now, now);

  db.prepare('INSERT INTO support_ticket_messages (ticket_id, sender_user_id, message, created_at) VALUES (?, ?, ?, ?)').run(
    Number(info.lastInsertRowid),
    req.user!.id,
    parsed.data.message.trim(),
    now
  );

  await dispatchNotification(db, {
    userId: cust.owner_user_id,
    businessId: cust.business_id,
    type: 'customer_plan_request',
    title: `${cust.full_name} requested subscription ${parsed.data.requestKind.replace('_', ' ')}`,
    body: parsed.data.message.trim(),
    linkUrl: '/app/customers',
  });

  res.status(201).json({ ticketCode: code });
});

portalRouter.get('/invoices/:invoiceId/pdf', async (req, res) => {
  const db = getDb();
  const inv = db
    .prepare(`
      SELECT i.*, c.full_name as customer_name, c.customer_code, c.phone as customer_phone,
             b.name as business_name, b.address as business_address, b.phone as business_phone
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      JOIN businesses b ON b.id = i.business_id
      WHERE i.id = ? AND c.user_id = ?
    `)
    .get(Number(req.params.invoiceId), req.user!.id) as Record<string, unknown> | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  const items = db
    .prepare('SELECT description, quantity, unit_price, total_price FROM invoice_items WHERE invoice_id = ?')
    .all(Number(inv.id)) as Array<{ description: string; quantity: number; unit_price: number; total_price: number }>;

  const pdf = await generateInvoicePdf({
    businessName: String(inv.business_name),
    businessAddress: String(inv.business_address),
    businessPhone: String(inv.business_phone),
    invoiceNumber: String(inv.invoice_number),
    createdAt: String(inv.created_at),
    dueDate: String(inv.due_date),
    periodStart: String(inv.billing_period_start),
    periodEnd: String(inv.billing_period_end),
    customerName: String(inv.customer_name),
    customerCode: String(inv.customer_code),
    customerPhone: String(inv.customer_phone),
    items,
    subtotal: Number(inv.subtotal),
    discountAmount: Number(inv.discount_amount),
    totalAmount: Number(inv.total_amount),
    paidAmount: Number(inv.paid_amount),
    balanceDue: Number(inv.balance_due),
    status: String(inv.status),
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${inv.invoice_number}.pdf"`);
  res.send(pdf);
});

portalRouter.get('/payments/:paymentId/receipt/pdf', async (req, res) => {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT p.*, c.full_name as customer_name, c.customer_code, c.phone as customer_phone,
             i.invoice_number, b.name as business_name, b.address as business_address, b.phone as business_phone
      FROM payments p
      JOIN customers c ON c.id = p.customer_id
      JOIN businesses b ON b.id = p.business_id
      LEFT JOIN invoices i ON i.id = p.invoice_id
      WHERE p.id = ? AND c.user_id = ?
    `)
    .get(Number(req.params.paymentId), req.user!.id) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Receipt not found' });
    return;
  }

  const pdf = await generateReceiptPdf({
    businessName: String(row.business_name),
    businessAddress: String(row.business_address),
    businessPhone: String(row.business_phone),
    receiptNumber: String(row.receipt_number),
    paidAt: String(row.paid_at),
    customerName: String(row.customer_name),
    customerCode: String(row.customer_code),
    customerPhone: String(row.customer_phone),
    invoiceNumber: row.invoice_number ? String(row.invoice_number) : null,
    amount: Number(row.amount),
    paymentMethod: String(row.payment_method),
    verificationStatus: String(row.verification_status),
    transactionRef: row.transaction_ref ? String(row.transaction_ref) : null,
    notes: row.notes ? String(row.notes) : null,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${row.receipt_number}.pdf"`);
  res.send(pdf);
});
