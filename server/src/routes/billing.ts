import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { nowIso, todayIST } from '../utils/date.js';
import { addMoney, roundMoney, subMoney } from '../utils/money.js';
import { logAudit } from '../services/audit.js';
import { dispatchNotification } from '../services/notifications.js';
import { generateInvoicePdf, generateReceiptPdf } from '../services/pdf.js';
import {
  createRazorpayOrder,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from '../services/paymentGateway.js';
import { config } from '../config.js';
import { toCsv } from '../utils/csv.js';

export const billingRouter = Router({ mergeParams: true });

function nextReceiptNumber(db: import('node:sqlite').DatabaseSync, bizId: number): string {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM payments WHERE business_id = ?').get(bizId) as { cnt: number };
  return `RCP-${bizId}-${String(row.cnt + 1).padStart(4, '0')}`;
}

function nextInvoiceNumber(db: import('node:sqlite').DatabaseSync, bizId: number): string {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM invoices WHERE business_id = ?').get(bizId) as { cnt: number };
  return `INV-${bizId}-${String(row.cnt + 1).padStart(4, '0')}`;
}

billingRouter.get('/gateway-status', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), (_req, res) => {
  res.json({
    razorpayConfigured: config.razorpay.isConfigured,
    keyId: config.razorpay.isConfigured ? config.razorpay.keyId : null,
  });
});

billingRouter.get('/invoices', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const status = String(req.query.status || '');
  const where = ['i.business_id = ?'];
  const params: Array<string | number> = [bizId];
  if (scopedBranch) {
    where.push('i.branch_id = ?');
    params.push(scopedBranch);
  }
  if (status && status !== 'all') {
    where.push('i.status = ?');
    params.push(status);
  }

  const rows = db
    .prepare(`
      SELECT i.*, c.full_name as customer_name, c.customer_code, c.phone as customer_phone, br.name as branch_name
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      JOIN branches br ON br.id = i.branch_id
      WHERE ${where.join(' AND ')}
      ORDER BY i.id DESC
      LIMIT 200
    `)
    .all(...params);

  res.json({ invoices: rows });
});

billingRouter.post('/invoices', requireBusinessAccess('billing.record_payment'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    customerId: z.number().int().positive(),
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    discountAmount: z.number().min(0).default(0),
    creditAdjustment: z.number().min(0).default(0),
    notes: z.string().max(500).optional(),
    items: z
      .array(
        z.object({
          itemType: z.enum(['subscription', 'deposit', 'extra_meal', 'guest_meal', 'discount', 'adjustment']),
          description: z.string().min(2).max(200),
          quantity: z.number().positive(),
          unitPrice: z.number(),
        })
      )
      .min(1),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invoice payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const cust = db
    .prepare('SELECT id, branch_id FROM customers WHERE id = ? AND business_id = ? AND deleted_at IS NULL')
    .get(d.customerId, bizId) as { id: number; branch_id: number } | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const subtotal = d.items.reduce((sum, it) => addMoney(sum, roundMoney(it.quantity * it.unitPrice)), 0);
  const totalAmount = Math.max(0, subMoney(subtotal, addMoney(d.discountAmount, d.creditAdjustment)));
  const now = nowIso();

  const invoice = withTransaction(db, () => {
    const invNum = nextInvoiceNumber(db, bizId);
    const info = db
      .prepare(`
        INSERT INTO invoices (
          invoice_number, business_id, branch_id, customer_id, billing_period_start, billing_period_end,
          subtotal, discount_amount, credit_adjustment, total_amount, paid_amount, balance_due,
          status, due_date, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'unpaid', ?, ?, ?, ?, ?)
      `)
      .run(
        invNum,
        bizId,
        cust.branch_id,
        cust.id,
        d.periodStart,
        d.periodEnd,
        subtotal,
        roundMoney(d.discountAmount),
        roundMoney(d.creditAdjustment),
        totalAmount,
        totalAmount,
        d.dueDate,
        d.notes ?? null,
        req.user!.id,
        now,
        now
      );
    const invoiceId = Number(info.lastInsertRowid);
    const insItem = db.prepare(
      'INSERT INTO invoice_items (invoice_id, item_type, description, quantity, unit_price, total_price) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const it of d.items) {
      insItem.run(invoiceId, it.itemType, it.description, it.quantity, roundMoney(it.unitPrice), roundMoney(it.quantity * it.unitPrice));
    }

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId: cust.branch_id,
      action: 'invoice.created',
      entityType: 'invoice',
      entityId: invoiceId,
      after: { invoiceNumber: invNum, totalAmount },
      ipAddress: req.ip,
    });

    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  res.status(201).json({ invoice });
});

billingRouter.get('/invoices/:invoiceId/pdf', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const invoiceId = Number(req.params.invoiceId);
  const db = getDb();
  const inv = db
    .prepare(`
      SELECT i.*, c.full_name as customer_name, c.customer_code, c.phone as customer_phone,
             b.name as business_name, b.address as business_address, b.phone as business_phone
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      JOIN businesses b ON b.id = i.business_id
      WHERE i.id = ? AND i.business_id = ?
    `)
    .get(invoiceId, bizId) as Record<string, unknown> | undefined;

  if (!inv) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }
  const items = db
    .prepare('SELECT description, quantity, unit_price, total_price FROM invoice_items WHERE invoice_id = ?')
    .all(invoiceId) as Array<{ description: string; quantity: number; unit_price: number; total_price: number }>;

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

billingRouter.get('/payments', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const fromDate = String(req.query.from || '');
  const toDate = String(req.query.to || '');
  const where = ['p.business_id = ?'];
  const params: Array<string | number> = [bizId];

  if (scopedBranch) {
    where.push('p.branch_id = ?');
    params.push(scopedBranch);
  }
  if (fromDate) {
    where.push('substr(p.paid_at, 1, 10) >= ?');
    params.push(fromDate);
  }
  if (toDate) {
    where.push('substr(p.paid_at, 1, 10) <= ?');
    params.push(toDate);
  }

  const rows = db
    .prepare(`
      SELECT p.*, c.full_name as customer_name, c.customer_code, c.phone as customer_phone, i.invoice_number, u.full_name as recorded_by_name
      FROM payments p
      JOIN customers c ON c.id = p.customer_id
      LEFT JOIN invoices i ON i.id = p.invoice_id
      LEFT JOIN users u ON u.id = p.recorded_by
      WHERE ${where.join(' AND ')}
      ORDER BY p.id DESC
      LIMIT 250
    `)
    .all(...params);

  res.json({ payments: rows });
});

// Record Manual Payment (Cash / UPI / Bank Transfer) or Failed Attempt
const recordPaymentSchema = z.object({
  customerId: z.number().int().positive(),
  invoiceId: z.number().int().positive().optional().nullable(),
  amount: z.number().positive(),
  paymentMethod: z.enum(['cash', 'upi', 'bank_transfer']),
  isAdvance: z.boolean().default(false),
  markAsFailed: z.boolean().default(false),
  transactionRef: z.string().max(120).optional(),
  idempotencyKey: z.string().max(120).optional(),
  paidAt: z.string().optional(),
  notes: z.string().max(500).optional(),
});

export function applyPaymentToInvoiceAndLedger(
  db: import('node:sqlite').DatabaseSync,
  params: {
    bizId: number;
    branchId: number;
    customerId: number;
    invoiceId: number | null;
    amount: number;
    paymentMethod: 'cash' | 'upi' | 'bank_transfer' | 'razorpay' | 'advance_credit';
    verificationStatus: 'recorded_manual' | 'gateway_verified' | 'failed';
    isAdvance: boolean;
    gatewayProvider?: string | null;
    gatewayOrderId?: string | null;
    gatewayPaymentId?: string | null;
    gatewaySignatureVerified?: number;
    idempotencyKey?: string | null;
    transactionRef?: string | null;
    notes?: string | null;
    recordedBy: number | null;
    paidAt: string;
  }
) {
  if (params.idempotencyKey) {
    const existing = db
      .prepare('SELECT * FROM payments WHERE idempotency_key = ?')
      .get(params.idempotencyKey);
    if (existing) {
      return { payment: existing, duplicate: true };
    }
  }

  const receiptNo = nextReceiptNumber(db, params.bizId);
  const amt = roundMoney(params.amount);

  const payment = withTransaction(db, () => {
    const pInfo = db
      .prepare(`
        INSERT INTO payments (
          receipt_number, business_id, branch_id, customer_id, invoice_id, amount,
          payment_method, verification_status, is_advance, gateway_provider, gateway_order_id,
          gateway_payment_id, gateway_signature_verified, idempotency_key, transaction_ref,
          notes, recorded_by, paid_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        receiptNo,
        params.bizId,
        params.branchId,
        params.customerId,
        params.invoiceId,
        amt,
        params.paymentMethod,
        params.verificationStatus,
        params.isAdvance ? 1 : 0,
        params.gatewayProvider ?? null,
        params.gatewayOrderId ?? null,
        params.gatewayPaymentId ?? null,
        params.gatewaySignatureVerified ?? 0,
        params.idempotencyKey ?? null,
        params.transactionRef ?? null,
        params.notes ?? null,
        params.recordedBy,
        params.paidAt,
        nowIso()
      );
    const paymentId = Number(pInfo.lastInsertRowid);

    if (params.verificationStatus !== 'failed') {
      if (params.invoiceId) {
        const inv = db
          .prepare('SELECT id, total_amount, paid_amount FROM invoices WHERE id = ? AND business_id = ?')
          .get(params.invoiceId, params.bizId) as { id: number; total_amount: number; paid_amount: number } | undefined;
        if (inv) {
          const newPaid = addMoney(inv.paid_amount, amt);
          const balance = Math.max(0, subMoney(inv.total_amount, newPaid));
          const nextStatus = balance <= 0 ? 'paid' : 'partial';
          db.prepare('UPDATE invoices SET paid_amount = ?, balance_due = ?, status = ?, updated_at = ? WHERE id = ?').run(
            newPaid,
            balance,
            nextStatus,
            nowIso(),
            inv.id
          );
        }
      }

      // Double-entry accounting ledger entry (Cash/Bank Debit, Accounts Receivable/Customer Revenue Credit)
      const assetAccount = params.paymentMethod === 'cash' ? 'Cash in Hand' : 'Bank / UPI Account';
      db.prepare(`
        INSERT INTO accounting_entries (business_id, branch_id, entry_date, reference_type, reference_id, debit_account, credit_account, amount, description, created_by, created_at)
        VALUES (?, ?, ?, 'payment', ?, ?, 'Customer Collections / Receivables', ?, ?, ?, ?)
      `).run(
        params.bizId,
        params.branchId,
        params.paidAt.slice(0, 10),
        paymentId,
        assetAccount,
        amt,
        `Payment ${receiptNo} (${params.paymentMethod}, ${params.verificationStatus})`,
        params.recordedBy,
        nowIso()
      );
    }

    logAudit(db, {
      actorUserId: params.recordedBy,
      businessId: params.bizId,
      branchId: params.branchId,
      action: `payment.${params.verificationStatus}`,
      entityType: 'payment',
      entityId: paymentId,
      after: { receiptNo, amount: amt, method: params.paymentMethod, invoiceId: params.invoiceId },
    });

    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  });

  return { payment, duplicate: false };
}

billingRouter.post('/payments', requireBusinessAccess('billing.record_payment'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const parsed = recordPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  const cust = db
    .prepare('SELECT id, branch_id, user_id, full_name FROM customers WHERE id = ? AND business_id = ? AND deleted_at IS NULL')
    .get(d.customerId, bizId) as { id: number; branch_id: number; user_id: number | null; full_name: string } | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  if (req.membership?.branch_id && cust.branch_id !== req.membership.branch_id) {
    res.status(403).json({ error: 'Forbidden: branch access denied' });
    return;
  }

  let invoiceId: number | null = d.invoiceId ?? null;
  if (invoiceId) {
    const inv = db
      .prepare('SELECT id, balance_due FROM invoices WHERE id = ? AND business_id = ? AND customer_id = ?')
      .get(invoiceId, bizId, cust.id) as { id: number; balance_due: number } | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found for this customer' });
      return;
    }
    if (!d.isAdvance && d.amount > addMoney(inv.balance_due, 0.01)) {
      res.status(400).json({
        error: `Payment amount (₹${d.amount}) exceeds invoice balance due (₹${inv.balance_due}). Mark as advance payment or adjust amount.`,
      });
      return;
    }
  }

  // IMPORTANT: Manually recorded Cash/UPI/Bank payments are NEVER labeled gateway_verified!
  const verificationStatus = d.markAsFailed ? 'failed' : 'recorded_manual';
  const result = applyPaymentToInvoiceAndLedger(db, {
    bizId,
    branchId: cust.branch_id,
    customerId: cust.id,
    invoiceId,
    amount: d.amount,
    paymentMethod: d.paymentMethod,
    verificationStatus,
    isAdvance: d.isAdvance,
    idempotencyKey: d.idempotencyKey || null,
    transactionRef: d.transactionRef || null,
    notes: d.notes || null,
    recordedBy: req.user!.id,
    paidAt: d.paidAt || nowIso(),
  });

  if (cust.user_id && verificationStatus !== 'failed' && !result.duplicate) {
    const p = result.payment as { receipt_number: string };
    await dispatchNotification(db, {
      userId: cust.user_id,
      businessId: bizId,
      type: 'payment_recorded',
      title: `Payment Receipt ${p.receipt_number}`,
      body: `We recorded your ${d.paymentMethod.toUpperCase()} payment of ₹${roundMoney(d.amount).toFixed(2)} (Manual entry).`,
      linkUrl: '/portal',
    });
  }

  res.status(result.duplicate ? 200 : 201).json(result);
});

// Razorpay Online Checkout Order + Verify
billingRouter.post('/payments/razorpay/order', requireBusinessAccess('billing.record_payment'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const invoiceId = Number(req.body?.invoiceId);
  const db = getDb();
  const inv = db
    .prepare('SELECT id, invoice_number, balance_due, customer_id FROM invoices WHERE id = ? AND business_id = ?')
    .get(invoiceId, bizId) as { id: number; invoice_number: string; balance_due: number; customer_id: number } | undefined;
  if (!inv || inv.balance_due <= 0) {
    res.status(400).json({ error: 'Unpaid invoice not found' });
    return;
  }
  try {
    const order = await createRazorpayOrder({
      amountInr: inv.balance_due,
      receipt: inv.invoice_number,
      notes: { businessId: String(bizId), invoiceId: String(inv.id), customerId: String(inv.customer_id) },
    });
    res.json({ order });
  } catch (err) {
    res.status(503).json({ error: (err as Error).message });
  }
});

billingRouter.post('/payments/razorpay/verify', requireBusinessAccess('billing.record_payment'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    invoiceId: z.number().int().positive(),
    razorpayOrderId: z.string().min(5),
    razorpayPaymentId: z.string().min(5),
    razorpaySignature: z.string().min(10),
    amount: z.number().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Missing Razorpay verification fields' });
    return;
  }
  const d = parsed.data;
  if (!verifyRazorpayCheckoutSignature(d.razorpayOrderId, d.razorpayPaymentId, d.razorpaySignature)) {
    res.status(400).json({ error: 'Payment signature verification failed. Payment not marked as verified.' });
    return;
  }

  const db = getDb();
  const inv = db
    .prepare('SELECT id, branch_id, customer_id FROM invoices WHERE id = ? AND business_id = ?')
    .get(d.invoiceId, bizId) as { id: number; branch_id: number; customer_id: number } | undefined;
  if (!inv) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }

  const result = applyPaymentToInvoiceAndLedger(db, {
    bizId,
    branchId: inv.branch_id,
    customerId: inv.customer_id,
    invoiceId: inv.id,
    amount: d.amount,
    paymentMethod: 'razorpay',
    verificationStatus: 'gateway_verified',
    isAdvance: false,
    gatewayProvider: 'razorpay',
    gatewayOrderId: d.razorpayOrderId,
    gatewayPaymentId: d.razorpayPaymentId,
    gatewaySignatureVerified: 1,
    idempotencyKey: `rzp:${d.razorpayPaymentId}`,
    transactionRef: d.razorpayPaymentId,
    recordedBy: req.user!.id,
    paidAt: nowIso(),
  });

  res.json(result);
});

billingRouter.post('/payments/:paymentId/reconcile', requireBusinessAccess('billing.record_payment'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const paymentId = Number(req.params.paymentId);
  const db = getDb();
  const info = db
    .prepare('UPDATE payments SET reconciled = 1, reconciled_at = ? WHERE id = ? AND business_id = ?')
    .run(nowIso(), paymentId, bizId);
  if (!info.changes) {
    res.status(404).json({ error: 'Payment not found' });
    return;
  }
  res.json({ ok: true });
});

billingRouter.post('/payments/:paymentId/refund', requireBusinessAccess('billing.refund'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const paymentId = Number(req.params.paymentId);
  const schema = z.object({
    amount: z.number().positive(),
    reason: z.string().min(3).max(400),
    refundMethod: z.enum(['cash', 'upi', 'bank_transfer', 'razorpay']).default('upi'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid refund payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const pay = db
    .prepare('SELECT * FROM payments WHERE id = ? AND business_id = ?')
    .get(paymentId, bizId) as
    | { id: number; branch_id: number; customer_id: number; invoice_id: number | null; amount: number; verification_status: string }
    | undefined;

  if (!pay || pay.verification_status === 'failed' || pay.verification_status === 'refunded') {
    res.status(400).json({ error: 'Eligible payment not found for refund' });
    return;
  }
  if (d.amount > pay.amount) {
    res.status(400).json({ error: 'Refund amount cannot exceed original payment amount' });
    return;
  }

  const now = nowIso();
  const refundAmt = roundMoney(d.amount);
  const refund = withTransaction(db, () => {
    const rInfo = db
      .prepare(`
        INSERT INTO refunds (business_id, branch_id, customer_id, payment_id, invoice_id, amount, reason, refund_method, status, approved_by, processed_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processed', ?, ?, ?)
      `)
      .run(bizId, pay.branch_id, pay.customer_id, pay.id, pay.invoice_id, refundAmt, d.reason.trim(), d.refundMethod, req.user!.id, now, now);
    const refundId = Number(rInfo.lastInsertRowid);

    if (refundAmt === roundMoney(pay.amount)) {
      db.prepare("UPDATE payments SET verification_status = 'refunded' WHERE id = ?").run(pay.id);
    }

    if (pay.invoice_id) {
      const inv = db.prepare('SELECT total_amount, paid_amount FROM invoices WHERE id = ?').get(pay.invoice_id) as {
        total_amount: number;
        paid_amount: number;
      };
      const newPaid = Math.max(0, subMoney(inv.paid_amount, refundAmt));
      const newBalance = subMoney(inv.total_amount, newPaid);
      db.prepare('UPDATE invoices SET paid_amount = ?, balance_due = ?, status = ?, updated_at = ? WHERE id = ?').run(
        newPaid,
        newBalance,
        newPaid === 0 ? 'refunded' : 'partial',
        now,
        pay.invoice_id
      );
    }

    db.prepare(`
      INSERT INTO accounting_entries (business_id, branch_id, entry_date, reference_type, reference_id, debit_account, credit_account, amount, description, created_by, created_at)
      VALUES (?, ?, ?, 'refund', ?, 'Refunds & Adjustments', 'Cash / Bank', ?, ?, ?, ?)
    `).run(bizId, pay.branch_id, todayIST(), refundId, refundAmt, `Refund for payment #${pay.id}: ${d.reason}`, req.user!.id, now);

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId: pay.branch_id,
      action: 'payment.refunded',
      entityType: 'refund',
      entityId: refundId,
      after: { paymentId: pay.id, amount: refundAmt, reason: d.reason },
      reason: d.reason,
      ipAddress: req.ip,
    });

    return db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId);
  });

  res.status(201).json({ refund });
});

billingRouter.get('/payments/:paymentId/receipt/pdf', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const paymentId = Number(req.params.paymentId);
  const db = getDb();
  const row = db
    .prepare(`
      SELECT p.*, c.full_name as customer_name, c.customer_code, c.phone as customer_phone,
             i.invoice_number, b.name as business_name, b.address as business_address, b.phone as business_phone
      FROM payments p
      JOIN customers c ON c.id = p.customer_id
      JOIN businesses b ON b.id = p.business_id
      LEFT JOIN invoices i ON i.id = p.invoice_id
      WHERE p.id = ? AND p.business_id = ?
    `)
    .get(paymentId, bizId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Payment not found' });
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

billingRouter.get('/collections/report', requireBusinessAccess('reports.financial', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const fromDate = String(req.query.from || todayIST().slice(0, 7) + '-01');
  const toDate = String(req.query.to || todayIST());

  const byDay = db
    .prepare(`
      SELECT substr(paid_at, 1, 10) as date,
             SUM(CASE WHEN verification_status IN ('recorded_manual','gateway_verified') THEN amount ELSE 0 END) as collected_amount,
             SUM(CASE WHEN verification_status = 'gateway_verified' THEN amount ELSE 0 END) as gateway_verified_amount,
             SUM(CASE WHEN verification_status = 'recorded_manual' THEN amount ELSE 0 END) as manual_recorded_amount,
             COUNT(*) as tx_count
      FROM payments
      WHERE business_id = ? AND substr(paid_at, 1, 10) BETWEEN ? AND ?
      GROUP BY substr(paid_at, 1, 10)
      ORDER BY date DESC
    `)
    .all(bizId, fromDate, toDate);

  const byMethod = db
    .prepare(`
      SELECT payment_method, verification_status, SUM(amount) as total, COUNT(*) as count
      FROM payments
      WHERE business_id = ? AND substr(paid_at, 1, 10) BETWEEN ? AND ? AND verification_status IN ('recorded_manual','gateway_verified')
      GROUP BY payment_method, verification_status
    `)
    .all(bizId, fromDate, toDate);

  if (req.query.format === 'csv') {
    const csv = toCsv(
      ['Date', 'Collected INR', 'Gateway Verified INR', 'Manual Recorded INR', 'Transactions'],
      (byDay as Array<Record<string, unknown>>).map((r) => [
        r.date,
        r.collected_amount,
        r.gateway_verified_amount,
        r.manual_recorded_amount,
        r.tx_count,
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="collections-${fromDate}-to-${toDate}.csv"`);
    res.send(csv);
    return;
  }

  res.json({ fromDate, toDate, byDay, byMethod });
});

// Public Verified Webhook Handler for Razorpay (mounted separately in index.ts with raw body support)
export function handleRazorpayWebhook(req: import('express').Request, res: import('express').Response): void {
  const sig = String(req.header('X-Razorpay-Signature') || '');
  const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const db = getDb();

  const signatureValid = verifyRazorpayWebhookSignature(rawBody, sig);
  const event = req.body as {
    event?: string;
    payload?: { payment?: { entity?: { id: string; order_id: string; amount: number; status: string; notes?: Record<string, string> } } };
  };
  const paymentEntity = event?.payload?.payment?.entity;
  const eventId = String(req.header('X-Razorpay-Event-Id') || paymentEntity?.id || `${event?.event}-${Date.now()}`);

  // Idempotency check on webhook_events
  const existingEvent = db.prepare('SELECT id, processed FROM webhook_events WHERE event_id = ?').get(eventId) as
    | { id: number; processed: number }
    | undefined;
  if (existingEvent) {
    res.json({ status: 'duplicate_ignored' });
    return;
  }

  db.prepare(
    'INSERT INTO webhook_events (provider, event_id, event_type, payload_json, signature_valid, processed, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
  ).run('razorpay', eventId, String(event?.event || 'unknown'), rawBody.toString('utf8'), signatureValid ? 1 : 0, nowIso());

  if (!signatureValid) {
    res.status(400).json({ error: 'Invalid webhook signature' });
    return;
  }

  if (event?.event === 'payment.captured' && paymentEntity) {
    const bizId = Number(paymentEntity.notes?.businessId || 0);
    const invoiceId = Number(paymentEntity.notes?.invoiceId || 0);
    const customerId = Number(paymentEntity.notes?.customerId || 0);
    if (bizId && invoiceId && customerId) {
      const inv = db
        .prepare('SELECT branch_id FROM invoices WHERE id = ? AND business_id = ?')
        .get(invoiceId, bizId) as { branch_id: number } | undefined;
      if (inv) {
        applyPaymentToInvoiceAndLedger(db, {
          bizId,
          branchId: inv.branch_id,
          customerId,
          invoiceId,
          amount: paymentEntity.amount / 100,
          paymentMethod: 'razorpay',
          verificationStatus: 'gateway_verified',
          isAdvance: false,
          gatewayProvider: 'razorpay',
          gatewayOrderId: paymentEntity.order_id,
          gatewayPaymentId: paymentEntity.id,
          gatewaySignatureVerified: 1,
          idempotencyKey: `rzp:${paymentEntity.id}`,
          transactionRef: paymentEntity.id,
          recordedBy: null,
          paidAt: nowIso(),
        });
      }
    }
  } else if (event?.event === 'payment.failed' && paymentEntity) {
    const bizId = Number(paymentEntity.notes?.businessId || 0);
    const invoiceId = Number(paymentEntity.notes?.invoiceId || 0);
    const customerId = Number(paymentEntity.notes?.customerId || 0);
    if (bizId && customerId) {
      const cust = db.prepare('SELECT branch_id FROM customers WHERE id = ? AND business_id = ?').get(customerId, bizId) as
        | { branch_id: number }
        | undefined;
      if (cust) {
        applyPaymentToInvoiceAndLedger(db, {
          bizId,
          branchId: cust.branch_id,
          customerId,
          invoiceId: invoiceId || null,
          amount: paymentEntity.amount / 100,
          paymentMethod: 'razorpay',
          verificationStatus: 'failed',
          isAdvance: false,
          gatewayProvider: 'razorpay',
          gatewayOrderId: paymentEntity.order_id,
          gatewayPaymentId: paymentEntity.id,
          idempotencyKey: `rzp-fail:${paymentEntity.id}`,
          transactionRef: paymentEntity.id,
          recordedBy: null,
          paidAt: nowIso(),
        });
      }
    }
  }

  db.prepare('UPDATE webhook_events SET processed = 1 WHERE event_id = ?').run(eventId);
  res.json({ status: 'ok' });
}
