import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { nowIso, todayIST } from '../utils/date.js';
import { addMoney, mulMoney, roundMoney, subMoney } from '../utils/money.js';
import { logAudit } from '../services/audit.js';
import { createUploader } from '../utils/uploads.js';
import { toCsv } from '../utils/csv.js';
import { generateFinancialReportPdf } from '../services/pdf.js';

export const accountingRouter = Router({ mergeParams: true });
const uploadBill = createUploader('bills', true);

// --- EXPENSE CATEGORIES & EXPENSES ---
accountingRouter.get('/expense-categories', requireBusinessAccess('expenses.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const categories = db
    .prepare('SELECT * FROM expense_categories WHERE business_id IS NULL OR business_id = ? ORDER BY is_ingredient DESC, name ASC')
    .all(bizId);
  res.json({ categories });
});

accountingRouter.get('/expenses', requireBusinessAccess('expenses.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const fromDate = String(req.query.from || todayIST().slice(0, 7) + '-01');
  const toDate = String(req.query.to || todayIST());

  const rows = db
    .prepare(`
      SELECT e.*, ec.name as category_name, ec.is_ingredient, s.name as supplier_name, br.name as branch_name
      FROM expenses e
      JOIN expense_categories ec ON ec.id = e.category_id
      JOIN branches br ON br.id = e.branch_id
      LEFT JOIN suppliers s ON s.id = e.supplier_id
      WHERE e.business_id = ? ${scopedBranch ? 'AND e.branch_id = ?' : ''} AND e.expense_date BETWEEN ? AND ?
      ORDER BY e.expense_date DESC, e.id DESC
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch, fromDate, toDate] : [bizId, fromDate, toDate]));

  res.json({ expenses: rows, fromDate, toDate });
});

accountingRouter.post('/expenses/bill', requireBusinessAccess('expenses.manage'), uploadBill.single('bill'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Bill attachment is required' });
    return;
  }
  res.json({ billPath: req.file.path, fileName: path.basename(req.file.path) });
});

accountingRouter.post('/expenses', requireBusinessAccess('expenses.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    branchId: z.number().int().positive().optional(),
    categoryId: z.number().int().positive(),
    supplierId: z.number().int().positive().optional().nullable(),
    expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
    amount: z.number().positive(),
    paymentMethod: z.enum(['cash', 'upi', 'bank_transfer', 'credit']),
    paidAmount: z.number().min(0).optional(),
    description: z.string().min(2).max(500),
    billAttachmentPath: z.string().max(400).optional().nullable(),
    isRecurring: z.boolean().default(false),
    recurringInterval: z.enum(['weekly', 'monthly', 'yearly']).optional().nullable(),
    requiresApproval: z.boolean().default(false),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid expense payload' });
    return;
  }
  const d = parsed.data;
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

  const amt = roundMoney(d.amount);
  const rawPaid = d.paymentMethod === 'credit' ? roundMoney(d.paidAmount ?? 0) : roundMoney(d.paidAmount ?? amt);
  const paidAmt = Math.min(amt, Math.max(0, rawPaid));
  const paidStatus = paidAmt >= amt ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid';
  const approvalStatus = d.requiresApproval ? 'pending' : 'approved';
  const now = nowIso();

  const expense = withTransaction(db, () => {
    const info = db
      .prepare(`
        INSERT INTO expenses (
          business_id, branch_id, category_id, supplier_id, expense_date, amount, payment_method,
          paid_status, paid_amount, description, bill_attachment_path, is_recurring, recurring_interval,
          approval_status, approved_by, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        bizId,
        branchId,
        d.categoryId,
        d.supplierId ?? null,
        d.expenseDate,
        amt,
        d.paymentMethod,
        paidStatus,
        paidAmt,
        d.description.trim(),
        d.billAttachmentPath ?? null,
        d.isRecurring ? 1 : 0,
        d.recurringInterval ?? null,
        approvalStatus,
        approvalStatus === 'approved' ? req.user!.id : null,
        req.user!.id,
        now,
        now
      );
    const expenseId = Number(info.lastInsertRowid);

    const unpaid = subMoney(amt, paidAmt);
    if (d.supplierId && unpaid > 0) {
      db.prepare('UPDATE suppliers SET current_balance = current_balance + ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
        unpaid,
        now,
        d.supplierId,
        bizId
      );
    }

    if (approvalStatus === 'approved') {
      const creditAcc = d.paymentMethod === 'cash' ? 'Cash in Hand' : paidAmt > 0 ? 'Bank / UPI Account' : 'Supplier Payables';
      db.prepare(`
        INSERT INTO accounting_entries (business_id, branch_id, entry_date, reference_type, reference_id, debit_account, credit_account, amount, description, created_by, created_at)
        VALUES (?, ?, ?, 'expense', ?, 'Operating / Ingredient Expense', ?, ?, ?, ?, ?)
      `).run(bizId, branchId, d.expenseDate, expenseId, creditAcc, amt, d.description.trim(), req.user!.id, now);
    }

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId,
      action: 'expense.created',
      entityType: 'expense',
      entityId: expenseId,
      after: { amount: amt, paidAmt, paymentMethod: d.paymentMethod, approvalStatus },
      ipAddress: req.ip,
    });

    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId);
  });

  res.status(201).json({ expense });
});

accountingRouter.post('/expenses/:expId/approve', requireBusinessAccess('expenses.approve'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const expId = Number(req.params.expId);
  const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
  const db = getDb();
  const exp = db.prepare('SELECT * FROM expenses WHERE id = ? AND business_id = ?').get(expId, bizId) as
    | { id: number; branch_id: number; expense_date: string; amount: number; description: string; approval_status: string }
    | undefined;
  if (!exp || exp.approval_status !== 'pending') {
    res.status(404).json({ error: 'Pending expense not found' });
    return;
  }

  const now = nowIso();
  withTransaction(db, () => {
    db.prepare('UPDATE expenses SET approval_status = ?, approved_by = ?, updated_at = ? WHERE id = ?').run(
      decision,
      req.user!.id,
      now,
      expId
    );
    if (decision === 'approved') {
      db.prepare(`
        INSERT INTO accounting_entries (business_id, branch_id, entry_date, reference_type, reference_id, debit_account, credit_account, amount, description, created_by, created_at)
        VALUES (?, ?, ?, 'expense', ?, 'Operating / Ingredient Expense', 'Cash / Bank / Payables', ?, ?, ?, ?)
      `).run(bizId, exp.branch_id, exp.expense_date, exp.id, exp.amount, exp.description, req.user!.id, now);
    }
  });

  res.json({ ok: true, approvalStatus: decision });
});

// --- SUPPLIERS ---
accountingRouter.get('/suppliers', requireBusinessAccess('suppliers.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const suppliers = db.prepare('SELECT * FROM suppliers WHERE business_id = ? ORDER BY name ASC').all(bizId);
  res.json({ suppliers });
});

accountingRouter.post('/suppliers', requireBusinessAccess('suppliers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    branchId: z.number().int().positive().optional().nullable(),
    name: z.string().min(2).max(120),
    contactPerson: z.string().max(100).optional(),
    phone: z.string().min(10).max(15),
    email: z.string().email().optional().or(z.literal('')),
    address: z.string().max(300).optional(),
    gstin: z.string().max(20).optional(),
    openingBalance: z.number().min(0).default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid supplier payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const now = nowIso();
  const bal = roundMoney(d.openingBalance);
  const info = db
    .prepare(`
      INSERT INTO suppliers (business_id, branch_id, name, contact_person, phone, email, address, gstin, opening_balance, current_balance, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)
    .run(
      bizId,
      d.branchId ?? null,
      d.name.trim(),
      d.contactPerson?.trim() || null,
      d.phone.trim(),
      d.email?.trim() || null,
      d.address?.trim() || null,
      d.gstin?.trim() || null,
      bal,
      bal,
      now,
      now
    );
  res.status(201).json({ supplier: db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(info.lastInsertRowid)) });
});

accountingRouter.post('/suppliers/:supId/pay', requireBusinessAccess('suppliers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const supId = Number(req.params.supId);
  const amount = roundMoney(Number(req.body?.amount || 0));
  if (amount <= 0) {
    res.status(400).json({ error: 'Positive payment amount is required' });
    return;
  }
  const db = getDb();
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ? AND business_id = ?').get(supId, bizId) as
    | { id: number; branch_id: number | null; name: string; current_balance: number }
    | undefined;
  if (!sup) {
    res.status(404).json({ error: 'Supplier not found' });
    return;
  }

  const nextBal = Math.max(0, subMoney(sup.current_balance, amount));
  const now = nowIso();
  const branchId = sup.branch_id || (db.prepare('SELECT id FROM branches WHERE business_id = ? LIMIT 1').get(bizId) as { id: number }).id;

  withTransaction(db, () => {
    db.prepare('UPDATE suppliers SET current_balance = ?, updated_at = ? WHERE id = ?').run(nextBal, now, supId);
    db.prepare(`
      INSERT INTO accounting_entries (business_id, branch_id, entry_date, reference_type, reference_id, debit_account, credit_account, amount, description, created_by, created_at)
      VALUES (?, ?, ?, 'supplier_payment', ?, 'Supplier Payables', 'Bank / Cash Account', ?, ?, ?, ?)
    `).run(bizId, branchId, todayIST(), supId, amount, `Paid supplier ${sup.name}`, req.user!.id, now);
  });

  res.json({ ok: true, currentBalance: nextBal });
});

// --- INVENTORY & STOCK MOVEMENTS ---
accountingRouter.get('/inventory', requireBusinessAccess('inventory.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const items = db
    .prepare(`
      SELECT i.*, br.name as branch_name,
             ROUND(i.current_stock * i.avg_unit_cost, 2) as stock_value,
             CASE WHEN i.current_stock <= i.low_stock_threshold THEN 1 ELSE 0 END as is_low_stock
      FROM inventory_items i
      JOIN branches br ON br.id = i.branch_id
      WHERE i.business_id = ? ${scopedBranch ? 'AND i.branch_id = ?' : ''} AND i.is_active = 1
      ORDER BY is_low_stock DESC, i.name ASC
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch] : [bizId])) as Array<{ stock_value: number; is_low_stock: number }>;

  const movements = db
    .prepare(`
      SELECT sm.*, ii.name as item_name, ii.unit, u.full_name as created_by_name
      FROM stock_movements sm
      JOIN inventory_items ii ON ii.id = sm.inventory_item_id
      LEFT JOIN users u ON u.id = sm.created_by
      WHERE sm.business_id = ? ${scopedBranch ? 'AND sm.branch_id = ?' : ''}
      ORDER BY sm.id DESC LIMIT 100
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch] : [bizId]));

  const totalValuation = items.reduce((s, it) => addMoney(s, it.stock_value), 0);
  const lowStockCount = items.filter((it) => it.is_low_stock === 1).length;

  res.json({ items, movements, summary: { totalValuation, lowStockCount } });
});

accountingRouter.post('/inventory', requireBusinessAccess('inventory.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    branchId: z.number().int().positive().optional(),
    name: z.string().min(2).max(120),
    sku: z.string().max(40).optional(),
    category: z.string().max(60).default('Ingredients'),
    unit: z.enum(['kg', 'g', 'litre', 'ml', 'piece', 'packet', 'bag']),
    openingStock: z.number().min(0).default(0),
    lowStockThreshold: z.number().min(0).default(5),
    avgUnitCost: z.number().min(0).default(0),
    allowNegative: z.boolean().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid inventory item' });
    return;
  }
  const d = parsed.data;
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
  const item = withTransaction(db, () => {
    const info = db
      .prepare(`
        INSERT INTO inventory_items (business_id, branch_id, name, sku, category, unit, current_stock, low_stock_threshold, avg_unit_cost, allow_negative, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(
        bizId,
        branchId,
        d.name.trim(),
        d.sku?.trim() || null,
        d.category.trim(),
        d.unit,
        d.openingStock,
        d.lowStockThreshold,
        roundMoney(d.avgUnitCost),
        d.allowNegative ? 1 : 0,
        now,
        now
      );
    const itemId = Number(info.lastInsertRowid);

    if (d.openingStock > 0) {
      db.prepare(`
        INSERT INTO stock_movements (business_id, branch_id, inventory_item_id, movement_type, quantity_delta, unit_cost, stock_after, reason, approval_status, approved_by, created_by, created_at)
        VALUES (?, ?, ?, 'opening', ?, ?, ?, 'Opening stock', 'approved', ?, ?, ?)
      `).run(bizId, branchId, itemId, d.openingStock, roundMoney(d.avgUnitCost), d.openingStock, req.user!.id, req.user!.id, now);
    }

    return db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(itemId);
  });

  res.status(201).json({ item });
});

accountingRouter.post('/inventory/:itemId/movement', requireBusinessAccess('inventory.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const itemId = Number(req.params.itemId);
  const schema = z.object({
    movementType: z.enum(['purchase', 'consumption', 'wastage', 'adjustment']),
    quantity: z.number(), // positive for addition, or magnitude for consumption/wastage, signed for adjustment
    unitCost: z.number().min(0).optional(),
    reason: z.string().min(2).max(300),
    requireApproval: z.boolean().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid stock movement' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const item = db
    .prepare('SELECT * FROM inventory_items WHERE id = ? AND business_id = ?')
    .get(itemId, bizId) as
    | { id: number; branch_id: number; name: string; current_stock: number; avg_unit_cost: number; allow_negative: number }
    | undefined;
  if (!item) {
    res.status(404).json({ error: 'Inventory item not found' });
    return;
  }
  if (req.membership?.branch_id && item.branch_id !== req.membership.branch_id) {
    res.status(403).json({ error: 'Forbidden: branch access denied' });
    return;
  }

  let delta = d.quantity;
  if (d.movementType === 'consumption' || d.movementType === 'wastage') {
    delta = -Math.abs(d.quantity);
  } else if (d.movementType === 'purchase') {
    delta = Math.abs(d.quantity);
  }
  if (delta === 0) {
    res.status(400).json({ error: 'Quantity delta cannot be zero' });
    return;
  }

  const nextStock = Number((item.current_stock + delta).toFixed(3));
  if (nextStock < 0 && !item.allow_negative) {
    res.status(400).json({
      error: `Insufficient stock for ${item.name} (available: ${item.current_stock}, requested change: ${delta}). Negative stock is blocked.`,
    });
    return;
  }

  const unitCost = roundMoney(d.unitCost ?? item.avg_unit_cost);
  const now = nowIso();
  const approvalStatus = d.requireApproval ? 'pending' : 'approved';

  const result = withTransaction(db, () => {
    const mInfo = db
      .prepare(`
        INSERT INTO stock_movements (business_id, branch_id, inventory_item_id, movement_type, quantity_delta, unit_cost, stock_after, reason, approval_status, approved_by, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        bizId,
        item.branch_id,
        item.id,
        d.movementType,
        delta,
        unitCost,
        approvalStatus === 'approved' ? nextStock : item.current_stock,
        d.reason.trim(),
        approvalStatus,
        approvalStatus === 'approved' ? req.user!.id : null,
        req.user!.id,
        now
      );

    if (approvalStatus === 'approved') {
      let newAvgCost = item.avg_unit_cost;
      if (d.movementType === 'purchase' && delta > 0 && d.unitCost !== undefined) {
        const prevVal = mulMoney(item.avg_unit_cost, Math.max(0, item.current_stock));
        const addVal = mulMoney(unitCost, delta);
        newAvgCost = roundMoney((prevVal + addVal) / (Math.max(0, item.current_stock) + delta));
      }
      db.prepare('UPDATE inventory_items SET current_stock = ?, avg_unit_cost = ?, updated_at = ? WHERE id = ?').run(
        nextStock,
        newAvgCost,
        now,
        item.id
      );
    }

    return { movementId: Number(mInfo.lastInsertRowid), stockAfter: approvalStatus === 'approved' ? nextStock : item.current_stock };
  });

  res.status(201).json(result);
});

// --- PURCHASE ORDERS ---
accountingRouter.get('/purchase-orders', requireBusinessAccess('inventory.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const orders = db
    .prepare(`
      SELECT po.*, s.name as supplier_name
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      WHERE po.business_id = ?
      ORDER BY po.id DESC LIMIT 100
    `)
    .all(bizId);
  res.json({ purchaseOrders: orders });
});

accountingRouter.post('/purchase-orders', requireBusinessAccess('inventory.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    branchId: z.number().int().positive().optional(),
    supplierId: z.number().int().positive(),
    orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
    billNumber: z.string().max(60).optional(),
    paidAmount: z.number().min(0).default(0),
    paymentMethod: z.enum(['cash', 'upi', 'bank_transfer']).optional(),
    markReceived: z.boolean().default(true),
    notes: z.string().max(400).optional(),
    items: z
      .array(
        z.object({
          inventoryItemId: z.number().int().positive(),
          quantity: z.number().positive(),
          unitPrice: z.number().min(0),
        })
      )
      .min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid purchase order' });
    return;
  }
  const d = parsed.data;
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

  const totalAmount = d.items.reduce((sum, it) => addMoney(sum, mulMoney(it.unitPrice, it.quantity)), 0);
  const paidAmt = roundMoney(Math.min(d.paidAmount, totalAmount));
  const now = nowIso();

  const po = withTransaction(db, () => {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM purchase_orders WHERE business_id = ?').get(bizId) as { cnt: number };
    const poNumber = `PO-${bizId}-${String(countRow.cnt + 1).padStart(4, '0')}`;
    const info = db
      .prepare(`
        INSERT INTO purchase_orders (business_id, branch_id, supplier_id, po_number, order_date, status, total_amount, paid_amount, bill_number, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        bizId,
        branchId,
        d.supplierId,
        poNumber,
        d.orderDate,
        d.markReceived ? 'received' : 'ordered',
        totalAmount,
        paidAmt,
        d.billNumber ?? null,
        d.notes ?? null,
        req.user!.id,
        now,
        now
      );
    const poId = Number(info.lastInsertRowid);

    for (const it of d.items) {
      const lineTotal = mulMoney(it.unitPrice, it.quantity);
      db.prepare(
        'INSERT INTO purchase_order_items (purchase_order_id, inventory_item_id, quantity, unit_price, total_price) VALUES (?, ?, ?, ?, ?)'
      ).run(poId, it.inventoryItemId, it.quantity, roundMoney(it.unitPrice), lineTotal);

      if (d.markReceived) {
        const inv = db
          .prepare('SELECT current_stock, avg_unit_cost FROM inventory_items WHERE id = ? AND business_id = ?')
          .get(it.inventoryItemId, bizId) as { current_stock: number; avg_unit_cost: number } | undefined;
        if (inv) {
          const stockAfter = Number((inv.current_stock + it.quantity).toFixed(3));
          const prevVal = mulMoney(inv.avg_unit_cost, Math.max(0, inv.current_stock));
          const nextAvg = roundMoney((prevVal + lineTotal) / (Math.max(0, inv.current_stock) + it.quantity));
          db.prepare('UPDATE inventory_items SET current_stock = ?, avg_unit_cost = ?, updated_at = ? WHERE id = ?').run(
            stockAfter,
            nextAvg,
            now,
            it.inventoryItemId
          );
          db.prepare(`
            INSERT INTO stock_movements (business_id, branch_id, inventory_item_id, movement_type, quantity_delta, unit_cost, stock_after, reference_type, reference_id, reason, approval_status, approved_by, created_by, created_at)
            VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'purchase_order', ?, ?, 'approved', ?, ?, ?)
          `).run(bizId, branchId, it.inventoryItemId, it.quantity, roundMoney(it.unitPrice), stockAfter, poId, `PO ${poNumber} received`, req.user!.id, req.user!.id, now);
        }
      }
    }

    if (d.markReceived) {
      const unpaid = subMoney(totalAmount, paidAmt);
      if (unpaid > 0) {
        db.prepare('UPDATE suppliers SET current_balance = current_balance + ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          unpaid,
          now,
          d.supplierId,
          bizId
        );
      }
      const ingCat = db.prepare("SELECT id FROM expense_categories WHERE code = 'RICE_FLOUR_PULSES' LIMIT 1").get() as { id: number } | undefined;
      if (ingCat) {
        db.prepare(`
          INSERT INTO expenses (business_id, branch_id, category_id, supplier_id, expense_date, amount, payment_method, paid_status, paid_amount, description, approval_status, approved_by, created_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?)
        `).run(
          bizId,
          branchId,
          ingCat.id,
          d.supplierId,
          d.orderDate,
          totalAmount,
          d.paymentMethod ?? (paidAmt > 0 ? 'bank_transfer' : 'credit'),
          paidAmt >= totalAmount ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid',
          paidAmt,
          `Purchase Order ${poNumber} (Bill ${d.billNumber || '-'})`,
          req.user!.id,
          req.user!.id,
          now,
          now
        );
      }
    }

    return db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
  });

  res.status(201).json({ purchaseOrder: po });
});

// --- ACCOUNTING SUMMARY, P&L, CASH FLOW & EXPORTS ---
accountingRouter.get('/accounting/summary', requireBusinessAccess('reports.financial', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const fromDate = String(req.query.from || todayIST().slice(0, 7) + '-01');
  const toDate = String(req.query.to || todayIST());
  const db = getDb();

  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const branchClause = scopedBranch ? 'AND branch_id = ?' : '';
  const baseParams = scopedBranch ? [bizId, fromDate, toDate, scopedBranch] : [bizId, fromDate, toDate];

  const invAgg = db
    .prepare(`
      SELECT COALESCE(SUM(total_amount), 0) as total_invoiced,
             COALESCE(SUM(balance_due), 0) as total_receivables
      FROM invoices
      WHERE business_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ? ${branchClause} AND status != 'cancelled'
    `)
    .get(...baseParams) as { total_invoiced: number; total_receivables: number };

  const payAgg = db
    .prepare(`
      SELECT COALESCE(SUM(CASE WHEN verification_status IN ('recorded_manual','gateway_verified') THEN amount ELSE 0 END), 0) as collected_payments,
             COALESCE(SUM(CASE WHEN payment_method = 'cash' AND verification_status IN ('recorded_manual','gateway_verified') THEN amount ELSE 0 END), 0) as cash_collected,
             COALESCE(SUM(CASE WHEN payment_method != 'cash' AND verification_status IN ('recorded_manual','gateway_verified') THEN amount ELSE 0 END), 0) as bank_upi_collected
      FROM payments
      WHERE business_id = ? AND substr(paid_at, 1, 10) BETWEEN ? AND ? ${branchClause}
    `)
    .get(...baseParams) as { collected_payments: number; cash_collected: number; bank_upi_collected: number };

  const extraAgg = db
    .prepare(`
      SELECT COALESCE(SUM(CASE WHEN payment_status != 'billed' THEN total_price ELSE 0 END), 0) as direct_extra_cash_sales,
             COALESCE(SUM(total_price), 0) as total_extra_sales
      FROM extra_meal_logs
      WHERE business_id = ? AND meal_date BETWEEN ? AND ? ${branchClause}
    `)
    .get(...baseParams) as { direct_extra_cash_sales: number; total_extra_sales: number };

  const refundAgg = db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) as total_refunds
      FROM refunds
      WHERE business_id = ? AND substr(processed_at, 1, 10) BETWEEN ? AND ? ${branchClause} AND status = 'processed'
    `)
    .get(...baseParams) as { total_refunds: number };

  const expAgg = db
    .prepare(`
      SELECT COALESCE(SUM(e.amount), 0) as total_expenses,
             COALESCE(SUM(e.paid_amount), 0) as paid_expenses,
             COALESCE(SUM(CASE WHEN ec.is_ingredient = 1 THEN e.amount ELSE 0 END), 0) as ingredient_expenses
      FROM expenses e
      JOIN expense_categories ec ON ec.id = e.category_id
      WHERE e.business_id = ? AND e.expense_date BETWEEN ? AND ? ${scopedBranch ? 'AND e.branch_id = ?' : ''} AND e.approval_status = 'approved'
    `)
    .get(...baseParams) as { total_expenses: number; paid_expenses: number; ingredient_expenses: number };

  const supplierPayables = db
    .prepare(`SELECT COALESCE(SUM(current_balance), 0) as total FROM suppliers WHERE business_id = ? ${scopedBranch ? 'AND branch_id = ?' : ''}`)
    .get(...(scopedBranch ? [bizId, scopedBranch] : [bizId])) as { total: number };

  const mealsServedRow = db
    .prepare(`
      SELECT COUNT(*) as cnt FROM attendance_records
      WHERE business_id = ? AND attendance_date BETWEEN ? AND ? ${branchClause} AND status = 'present'
    `)
    .get(...baseParams) as { cnt: number };

  const totalCollectedCash = addMoney(payAgg.collected_payments, extraAgg.direct_extra_cash_sales);
  const netCollectedAfterRefunds = subMoney(totalCollectedCash, refundAgg.total_refunds);
  const estimatedCashProfit = subMoney(netCollectedAfterRefunds, expAgg.paid_expenses);
  const estimatedAccrualProfit = subMoney(
    subMoney(addMoney(invAgg.total_invoiced, extraAgg.direct_extra_cash_sales), refundAgg.total_refunds),
    expAgg.total_expenses
  );
  const costPerMeal = mealsServedRow.cnt > 0 ? roundMoney(expAgg.ingredient_expenses / mealsServedRow.cnt) : 0;

  const entries = db
    .prepare(`
      SELECT * FROM accounting_entries
      WHERE business_id = ? AND entry_date BETWEEN ? AND ? ${branchClause}
      ORDER BY id DESC LIMIT 100
    `)
    .all(...baseParams);

  const branchBreakdown = db
    .prepare(`
      SELECT br.id as branch_id, br.name as branch_name,
             COALESCE((SELECT SUM(amount) FROM payments p WHERE p.branch_id = br.id AND substr(p.paid_at,1,10) BETWEEN ? AND ? AND p.verification_status IN ('recorded_manual','gateway_verified')), 0) as collected,
             COALESCE((SELECT SUM(amount) FROM expenses e WHERE e.branch_id = br.id AND e.expense_date BETWEEN ? AND ? AND e.approval_status = 'approved'), 0) as expenses
      FROM branches br
      WHERE br.business_id = ?
    `)
    .all(fromDate, toDate, fromDate, toDate, bizId);

  res.json({
    period: { fromDate, toDate },
    summary: {
      invoicedRevenue: roundMoney(invAgg.total_invoiced),
      collectedPayments: roundMoney(payAgg.collected_payments),
      directExtraCashSales: roundMoney(extraAgg.direct_extra_cash_sales),
      totalCollectedCash,
      refundsProcessed: roundMoney(refundAgg.total_refunds),
      netCollectedCash: netCollectedAfterRefunds,
      outstandingReceivables: roundMoney(invAgg.total_receivables),
      totalApprovedExpenses: roundMoney(expAgg.total_expenses),
      paidExpenses: roundMoney(expAgg.paid_expenses),
      ingredientExpenses: roundMoney(expAgg.ingredient_expenses),
      supplierPayables: roundMoney(supplierPayables.total),
      cashCollected: roundMoney(payAgg.cash_collected),
      bankUpiCollected: roundMoney(payAgg.bank_upi_collected),
      estimatedCashProfit,
      estimatedAccrualProfit,
      mealsServed: mealsServedRow.cnt,
      costPerMeal,
    },
    branchBreakdown,
    entries,
  });
});

accountingRouter.get('/accounting/export', requireBusinessAccess('reports.financial', { allowWhenSubscriptionExpired: true }), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const format = String(req.query.format || 'csv');
  const fromDate = String(req.query.from || todayIST().slice(0, 7) + '-01');
  const toDate = String(req.query.to || todayIST());
  const db = getDb();
  const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(bizId) as { name: string };
  const entries = db
    .prepare('SELECT entry_date, reference_type, debit_account, credit_account, amount, description FROM accounting_entries WHERE business_id = ? AND entry_date BETWEEN ? AND ? ORDER BY id ASC')
    .all(bizId, fromDate, toDate) as Array<Record<string, unknown>>;

  if (format === 'pdf') {
    const rows: Array<[string, string]> = entries.map((e) => [
      `${e.entry_date} | ${e.debit_account} -> ${e.credit_account}`,
      `INR ${Number(e.amount).toFixed(2)} (${e.description})`,
    ]);
    const pdf = await generateFinancialReportPdf({
      title: 'Accounting Ledger Export',
      businessName: biz.name,
      periodLabel: `${fromDate} to ${toDate}`,
      rows: rows.length ? rows : [['Status', 'No accounting entries in selected period']],
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ledger-${fromDate}-to-${toDate}.pdf"`);
    res.send(pdf);
    return;
  }

  const csv = toCsv(
    ['Date', 'Ref Type', 'Debit Account', 'Credit Account', 'Amount INR', 'Description'],
    entries.map((e) => [e.entry_date, e.reference_type, e.debit_account, e.credit_account, e.amount, e.description])
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ledger-${fromDate}-to-${toDate}.csv"`);
  res.send(csv);
});
