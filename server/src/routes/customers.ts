import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { generateRandomToken } from '../utils/crypto.js';
import { nowIso, todayIST } from '../utils/date.js';
import { logAudit } from '../services/audit.js';
import { parseCsv, toCsv } from '../utils/csv.js';
import { addMoney, subMoney } from '../utils/money.js';
import { generateFinancialReportPdf } from '../services/pdf.js';

export const customersRouter = Router({ mergeParams: true });

function nextCustomerCode(db: import('node:sqlite').DatabaseSync, bizId: number): string {
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM customers WHERE business_id = ?')
    .get(bizId) as { cnt: number };
  return `CUS-${String(row.cnt + 1).padStart(4, '0')}`;
}

export function checkCustomerPlanLimit(db: import('node:sqlite').DatabaseSync, bizId: number, addingCount = 1): string | null {
  const plan = db
    .prepare(`
      SELECT sp.customer_limit, sp.name
      FROM business_subscriptions bs
      JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE bs.business_id = ?
      ORDER BY bs.id DESC LIMIT 1
    `)
    .get(bizId) as { customer_limit: number; name: string } | undefined;

  if (!plan) return null;
  const activeCount = db
    .prepare("SELECT COUNT(*) as cnt FROM customers WHERE business_id = ? AND deleted_at IS NULL AND status != 'archived'")
    .get(bizId) as { cnt: number };
  if (activeCount.cnt + addingCount > plan.customer_limit) {
    return `Your ${plan.name} plan allows up to ${plan.customer_limit} customers. Upgrade your SaaS subscription to add more.`;
  }
  return null;
}

customersRouter.get('/', requireBusinessAccess('customers.view'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const search = String(req.query.search || '').trim();
  const status = String(req.query.status || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
  const offset = (page - 1) * limit;

  const where: string[] = ['c.business_id = ?', 'c.deleted_at IS NULL'];
  const params: Array<string | number> = [bizId];

  if (scopedBranch) {
    where.push('c.branch_id = ?');
    params.push(scopedBranch);
  }
  if (status && status !== 'all') {
    where.push('c.status = ?');
    params.push(status);
  }
  if (search) {
    where.push('(LOWER(c.full_name) LIKE LOWER(?) OR c.phone LIKE ? OR LOWER(c.customer_code) LIKE LOWER(?))');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }

  const whereSql = where.join(' AND ');
  const totalRow = db.prepare(`SELECT COUNT(*) as cnt FROM customers c WHERE ${whereSql}`).get(...params) as { cnt: number };

  const rows = db
    .prepare(`
      SELECT c.*, br.name as branch_name,
        COALESCE((SELECT SUM(i.balance_due) FROM invoices i WHERE i.customer_id = c.id AND i.status IN ('unpaid','partial','overdue')), 0) as outstanding_balance,
        (SELECT mp.name FROM customer_subscriptions cs JOIN meal_plans mp ON mp.id = cs.meal_plan_id WHERE cs.customer_id = c.id ORDER BY cs.id DESC LIMIT 1) as current_plan_name,
        (SELECT cs.end_date FROM customer_subscriptions cs WHERE cs.customer_id = c.id ORDER BY cs.id DESC LIMIT 1) as current_plan_end_date,
        (SELECT cs.status FROM customer_subscriptions cs WHERE cs.customer_id = c.id ORDER BY cs.id DESC LIMIT 1) as current_subscription_status
      FROM customers c
      JOIN branches br ON br.id = c.branch_id
      WHERE ${whereSql}
      ORDER BY c.id DESC
      LIMIT ? OFFSET ?
    `)
    .all(...params, limit, offset);

  res.json({
    customers: rows,
    pagination: { page, limit, total: totalRow.cnt, totalPages: Math.ceil(totalRow.cnt / limit) },
  });
});

const createCustomerSchema = z.object({
  branchId: z.number().int().positive().optional(),
  fullName: z.string().min(2).max(120),
  phone: z.string().min(10).max(15),
  email: z.string().email().optional().or(z.literal('')),
  address: z.string().max(300).optional(),
  emergencyContactName: z.string().max(100).optional(),
  emergencyContactPhone: z.string().max(15).optional(),
  emergencyContactReason: z.string().max(200).optional(),
  joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dietaryPreference: z.enum(['veg', 'non_veg', 'veg_nonveg', 'jain', 'egg']).default('veg'),
  notes: z.string().max(1000).optional(),
});

customersRouter.post('/', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const parsed = createCustomerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid customer payload' });
    return;
  }

  const d = parsed.data;
  if ((d.emergencyContactName || d.emergencyContactPhone) && !d.emergencyContactReason) {
    res.status(400).json({ error: 'Emergency contact requires a recorded justification/reason for data minimization.' });
    return;
  }

  const db = getDb();
  const limitErr = checkCustomerPlanLimit(db, bizId, 1);
  if (limitErr) {
    res.status(403).json({ error: limitErr });
    return;
  }

  let branchId: number | null;
  try {
    branchId = resolveScopedBranchId(req, d.branchId);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }
  if (!branchId) {
    const mainBr = db
      .prepare('SELECT id FROM branches WHERE business_id = ? AND is_active = 1 ORDER BY is_main DESC, id ASC LIMIT 1')
      .get(bizId) as { id: number } | undefined;
    if (!mainBr) {
      res.status(400).json({ error: 'No active branch found for business' });
      return;
    }
    branchId = mainBr.id;
  }

  const branchCheck = db.prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?').get(branchId, bizId);
  if (!branchCheck) {
    res.status(400).json({ error: 'Invalid branch for this business' });
    return;
  }

  const now = nowIso();
  const cleanPhone = d.phone.trim();
  const existingUser = db
    .prepare("SELECT id FROM users WHERE phone = ? AND role = 'customer' AND deleted_at IS NULL")
    .get(cleanPhone) as { id: number } | undefined;

  const created = withTransaction(db, () => {
    const code = nextCustomerCode(db, bizId);
    const qrToken = `QR-${generateRandomToken(12)}`;
    const info = db
      .prepare(`
        INSERT INTO customers (
          business_id, branch_id, user_id, customer_code, full_name, phone, email, address,
          emergency_contact_name, emergency_contact_phone, emergency_contact_reason,
          joining_date, status, dietary_preference, notes, qr_token, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
      `)
      .run(
        bizId,
        branchId,
        existingUser?.id ?? null,
        code,
        d.fullName.trim(),
        cleanPhone,
        d.email?.trim() || null,
        d.address?.trim() || null,
        d.emergencyContactName?.trim() || null,
        d.emergencyContactPhone?.trim() || null,
        d.emergencyContactReason?.trim() || null,
        d.joiningDate || todayIST(),
        d.dietaryPreference,
        d.notes?.trim() || null,
        qrToken,
        now,
        now
      );
    const custId = Number(info.lastInsertRowid);

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId,
      action: 'customer.created',
      entityType: 'customer',
      entityId: custId,
      after: { code, fullName: d.fullName, phone: cleanPhone },
      ipAddress: req.ip,
    });

    return db.prepare('SELECT * FROM customers WHERE id = ?').get(custId);
  });

  res.status(201).json({ customer: created });
});

customersRouter.get('/export/csv', requireBusinessAccess('customers.export', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const sql = scopedBranch
    ? 'SELECT customer_code, full_name, phone, email, address, joining_date, status, dietary_preference FROM customers WHERE business_id = ? AND branch_id = ? AND deleted_at IS NULL ORDER BY id ASC'
    : 'SELECT customer_code, full_name, phone, email, address, joining_date, status, dietary_preference FROM customers WHERE business_id = ? AND deleted_at IS NULL ORDER BY id ASC';
  const rows = (scopedBranch ? db.prepare(sql).all(bizId, scopedBranch) : db.prepare(sql).all(bizId)) as Array<Record<string, unknown>>;

  const csv = toCsv(
    ['Customer ID', 'Full Name', 'Phone', 'Email', 'Address', 'Joining Date', 'Status', 'Dietary Preference'],
    rows.map((r) => [r.customer_code, r.full_name, r.phone, r.email, r.address, r.joining_date, r.status, r.dietary_preference])
  );

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    branchId: scopedBranch,
    action: 'customer.exported_csv',
    entityType: 'customer',
    entityId: 'bulk',
    after: { count: rows.length },
    ipAddress: req.ip,
  });

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="customers-biz-${bizId}.csv"`);
  res.send(csv);
});

customersRouter.post('/import/csv', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const csvText = String(req.body?.csvText || '');
  if (!csvText.trim()) {
    res.status(400).json({ error: 'csvText is required' });
    return;
  }

  const db = getDb();
  let branchId: number | null;
  try {
    branchId = resolveScopedBranchId(req, req.body?.branchId);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }
  if (!branchId) {
    const mainBr = db
      .prepare('SELECT id FROM branches WHERE business_id = ? AND is_active = 1 ORDER BY is_main DESC, id ASC LIMIT 1')
      .get(bizId) as { id: number } | undefined;
    branchId = mainBr?.id || null;
  }
  if (!branchId) {
    res.status(400).json({ error: 'No active branch found' });
    return;
  }

  const records = parseCsv(csvText);
  if (records.length === 0) {
    res.status(400).json({ error: 'No data rows found in CSV. Expected columns: full_name, phone, email, address, dietary_preference' });
    return;
  }

  const limitErr = checkCustomerPlanLimit(db, bizId, records.length);
  if (limitErr) {
    res.status(403).json({ error: limitErr });
    return;
  }

  const invalidRows: Array<{ row: number; reason: string; raw: Record<string, string> }> = [];
  const importedIds: number[] = [];
  const now = nowIso();
  const today = todayIST();

  withTransaction(db, () => {
    records.forEach((rec, idx) => {
      const rowNum = idx + 2;
      const name = (rec.full_name || rec.name || '').trim();
      const phone = (rec.phone || rec.mobile || '').trim();
      const dietary = ['veg', 'non_veg', 'veg_nonveg', 'jain', 'egg'].includes(rec.dietary_preference)
        ? rec.dietary_preference
        : 'veg';

      if (name.length < 2) {
        invalidRows.push({ row: rowNum, reason: 'Missing or invalid full_name', raw: rec });
        return;
      }
      if (!/^\+?\d{10,15}$/.test(phone.replace(/[\s-]/g, ''))) {
        invalidRows.push({ row: rowNum, reason: 'Invalid phone number (10-15 digits required)', raw: rec });
        return;
      }

      const dup = db
        .prepare('SELECT id FROM customers WHERE business_id = ? AND phone = ? AND deleted_at IS NULL')
        .get(bizId, phone) as { id: number } | undefined;
      if (dup) {
        invalidRows.push({ row: rowNum, reason: `Phone ${phone} already exists in this business`, raw: rec });
        return;
      }

      const code = nextCustomerCode(db, bizId);
      const info = db
        .prepare(`
          INSERT INTO customers (business_id, branch_id, customer_code, full_name, phone, email, address, joining_date, status, dietary_preference, qr_token, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
        `)
        .run(
          bizId,
          branchId,
          code,
          name,
          phone,
          rec.email?.trim() || null,
          rec.address?.trim() || null,
          /^\d{4}-\d{2}-\d{2}$/.test(rec.joining_date || '') ? rec.joining_date : today,
          dietary,
          `QR-${generateRandomToken(12)}`,
          now,
          now
        );
      importedIds.push(Number(info.lastInsertRowid));
    });
  });

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    branchId,
    action: 'customer.imported_csv',
    entityType: 'customer',
    entityId: 'bulk',
    after: { imported: importedIds.length, invalid: invalidRows.length },
    ipAddress: req.ip,
  });

  res.json({ importedCount: importedIds.length, invalidCount: invalidRows.length, invalidRows });
});

customersRouter.post('/bulk-action', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    customerIds: z.array(z.number().int().positive()).min(1),
    action: z.enum(['activate', 'pause', 'discontinue', 'archive']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid customerIds and action are required' });
    return;
  }

  const statusMap: Record<string, string> = {
    activate: 'active',
    pause: 'paused',
    discontinue: 'discontinued',
    archive: 'archived',
  };
  const nextStatus = statusMap[parsed.data.action];
  const db = getDb();
  const scopedBranch = req.membership?.branch_id ?? null;
  const now = nowIso();

  let updated = 0;
  withTransaction(db, () => {
    const stmt = scopedBranch
      ? db.prepare('UPDATE customers SET status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND branch_id = ?')
      : db.prepare('UPDATE customers SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?');
    for (const cid of parsed.data.customerIds) {
      const info = scopedBranch ? stmt.run(nextStatus, now, cid, bizId, scopedBranch) : stmt.run(nextStatus, now, cid, bizId);
      updated += Number(info.changes);
    }
    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId: scopedBranch,
      action: `customer.bulk_${parsed.data.action}`,
      entityType: 'customer',
      entityId: parsed.data.customerIds.join(','),
      after: { updated, status: nextStatus },
      ipAddress: req.ip,
    });
  });

  res.json({ updatedCount: updated, status: nextStatus });
});

customersRouter.get('/:custId', requireBusinessAccess('customers.view'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const custId = Number(req.params.custId);
  const db = getDb();
  const cust = db
    .prepare('SELECT c.*, br.name as branch_name FROM customers c JOIN branches br ON br.id = c.branch_id WHERE c.id = ? AND c.business_id = ? AND c.deleted_at IS NULL')
    .get(custId, bizId) as Record<string, unknown> | undefined;

  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  if (req.membership?.branch_id && cust.branch_id !== req.membership.branch_id) {
    res.status(403).json({ error: 'Forbidden: branch access denied' });
    return;
  }

  const subscriptions = db
    .prepare(`
      SELECT cs.*, mp.name as plan_name, mp.plan_type
      FROM customer_subscriptions cs
      JOIN meal_plans mp ON mp.id = cs.meal_plan_id
      WHERE cs.customer_id = ? AND cs.business_id = ?
      ORDER BY cs.id DESC
    `)
    .all(custId, bizId);

  const history = db
    .prepare(`
      SELECT h.*, fp.name as from_plan_name, tp.name as to_plan_name
      FROM customer_subscription_history h
      LEFT JOIN meal_plans fp ON fp.id = h.from_plan_id
      LEFT JOIN meal_plans tp ON tp.id = h.to_plan_id
      WHERE h.customer_id = ? AND h.business_id = ?
      ORDER BY h.id DESC
    `)
    .all(custId, bizId);

  const invoices = db
    .prepare('SELECT * FROM invoices WHERE customer_id = ? AND business_id = ? ORDER BY id DESC')
    .all(custId, bizId) as Array<{ total_amount: number; paid_amount: number; balance_due: number; status: string }>;

  const payments = db
    .prepare('SELECT * FROM payments WHERE customer_id = ? AND business_id = ? ORDER BY id DESC')
    .all(custId, bizId);

  const notes = db
    .prepare(`
      SELECT cn.*, u.full_name as author_name
      FROM customer_notes cn
      LEFT JOIN users u ON u.id = cn.author_user_id
      WHERE cn.customer_id = ? AND cn.business_id = ?
      ORDER BY cn.id DESC
    `)
    .all(custId, bizId);

  const totalBilled = invoices.reduce((s, i) => addMoney(s, i.total_amount), 0);
  const totalPaid = invoices.reduce((s, i) => addMoney(s, i.paid_amount), 0);
  const outstandingBalance = subMoney(totalBilled, totalPaid);

  res.json({
    customer: cust,
    subscriptions,
    subscriptionHistory: history,
    invoices,
    payments,
    notes,
    summary: { totalBilled, totalPaid, outstandingBalance },
  });
});

customersRouter.put('/:custId', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const custId = Number(req.params.custId);
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND deleted_at IS NULL')
    .get(custId, bizId) as Record<string, unknown> | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  if (req.membership?.branch_id && existing.branch_id !== req.membership.branch_id) {
    res.status(403).json({ error: 'Forbidden: branch access denied' });
    return;
  }

  const schema = z.object({
    fullName: z.string().min(2).max(120).optional(),
    phone: z.string().min(10).max(15).optional(),
    email: z.string().email().optional().or(z.literal('')),
    address: z.string().max(300).optional(),
    status: z.enum(['active', 'paused', 'overdue', 'discontinued', 'archived']).optional(),
    dietaryPreference: z.enum(['veg', 'non_veg', 'veg_nonveg', 'jain', 'egg']).optional(),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE customers SET
      full_name = COALESCE(?, full_name),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      address = COALESCE(?, address),
      status = COALESCE(?, status),
      dietary_preference = COALESCE(?, dietary_preference),
      notes = COALESCE(?, notes),
      updated_at = ?
    WHERE id = ? AND business_id = ?
  `).run(
    d.fullName ?? null,
    d.phone ?? null,
    d.email === '' ? null : (d.email ?? null),
    d.address ?? null,
    d.status ?? null,
    d.dietaryPreference ?? null,
    d.notes ?? null,
    nowIso(),
    custId,
    bizId
  );

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    branchId: Number(existing.branch_id),
    action: 'customer.updated',
    entityType: 'customer',
    entityId: custId,
    before: existing,
    after: d,
    ipAddress: req.ip,
  });

  res.json({ customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(custId) });
});

customersRouter.post('/:custId/notes', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const custId = Number(req.params.custId);
  const schema = z.object({
    noteType: z.enum(['note', 'call', 'whatsapp', 'email', 'system']).default('note'),
    content: z.string().min(1).max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Note content is required' });
    return;
  }

  const db = getDb();
  const cust = db.prepare('SELECT id, branch_id FROM customers WHERE id = ? AND business_id = ?').get(custId, bizId) as
    | { id: number; branch_id: number }
    | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const info = db
    .prepare('INSERT INTO customer_notes (business_id, customer_id, author_user_id, note_type, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(bizId, custId, req.user!.id, parsed.data.noteType, parsed.data.content.trim(), nowIso());

  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

customersRouter.get('/:custId/statement/pdf', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const custId = Number(req.params.custId);
  const db = getDb();
  const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(bizId) as { name: string };
  const cust = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(custId, bizId) as
    | { full_name: string; customer_code: string; phone: string; joining_date: string }
    | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  const invoices = db.prepare('SELECT * FROM invoices WHERE customer_id = ? AND business_id = ?').all(custId, bizId) as Array<{
    invoice_number: string;
    total_amount: number;
    paid_amount: number;
    balance_due: number;
    status: string;
  }>;
  const totalBilled = invoices.reduce((s, i) => addMoney(s, i.total_amount), 0);
  const totalPaid = invoices.reduce((s, i) => addMoney(s, i.paid_amount), 0);
  const balance = subMoney(totalBilled, totalPaid);

  const rows: Array<[string, string]> = [
    ['Customer', `${cust.full_name} (${cust.customer_code}) | ${cust.phone}`],
    ['Joining Date', cust.joining_date],
    ['Total Invoiced', `INR ${totalBilled.toFixed(2)}`],
    ['Total Paid', `INR ${totalPaid.toFixed(2)}`],
    ['Net Outstanding Balance', `INR ${balance.toFixed(2)}`],
    ...invoices.map((i): [string, string] => [
      `Invoice ${i.invoice_number} (${i.status})`,
      `Total INR ${Number(i.total_amount).toFixed(2)} | Paid INR ${Number(i.paid_amount).toFixed(2)} | Due INR ${Number(i.balance_due).toFixed(2)}`,
    ]),
  ];

  const pdf = await generateFinancialReportPdf({
    title: 'Customer Account Statement',
    businessName: biz.name,
    periodLabel: `Generated on ${todayIST()}`,
    rows,
  });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="statement-${cust.customer_code}.pdf"`);
  res.send(pdf);
});
