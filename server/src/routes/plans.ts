import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { addDaysISO, diffDaysISO, nowIso, todayIST } from '../utils/date.js';
import { addMoney, mulMoney, roundMoney, subMoney } from '../utils/money.js';
import { logAudit } from '../services/audit.js';
import { dispatchNotification } from '../services/notifications.js';

export const plansRouter = Router({ mergeParams: true });

export function nextInvoiceNumber(db: import('node:sqlite').DatabaseSync, bizId: number): string {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM invoices WHERE business_id = ?').get(bizId) as { cnt: number };
  return `INV-${bizId}-${String(row.cnt + 1).padStart(4, '0')}`;
}

plansRouter.get('/meal-plans', requireBusinessAccess('plans.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM meal_plans WHERE business_id = ? ORDER BY is_active DESC, price ASC')
    .all(bizId);
  res.json({ mealPlans: rows });
});

// Also allow anyone in business with customers.view to list active meal plans for selection
plansRouter.get('/meal-plans/list', requireBusinessAccess('customers.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM meal_plans WHERE business_id = ? AND is_active = 1 ORDER BY price ASC')
    .all(bizId);
  res.json({ mealPlans: rows });
});

const mealPlanSchema = z.object({
  branchId: z.number().int().positive().optional().nullable(),
  name: z.string().min(2).max(120),
  description: z.string().max(600).default(''),
  planType: z.enum(['daily', 'weekly', 'monthly', 'custom', 'trial']),
  durationDays: z.number().int().min(1).max(365),
  mealsIncluded: z.array(z.enum(['breakfast', 'lunch', 'snacks', 'dinner'])).min(1),
  dietaryType: z.enum(['veg', 'non_veg', 'veg_nonveg', 'jain', 'egg']).default('veg'),
  price: z.number().min(0),
  depositAmount: z.number().min(0).default(0),
  extraMealPrice: z.number().min(0).default(0),
  mealLimit: z.number().int().positive().optional().nullable(),
  allowProration: z.boolean().default(true),
  isTrial: z.boolean().default(false),
  isPublic: z.boolean().default(true),
});

plansRouter.post('/meal-plans', requireBusinessAccess('plans.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const parsed = mealPlanSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid meal plan payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const now = nowIso();

  const info = db
    .prepare(`
      INSERT INTO meal_plans (
        business_id, branch_id, name, description, plan_type, duration_days, meals_included_json,
        dietary_type, price, deposit_amount, extra_meal_price, meal_limit, allow_proration, is_trial, is_public, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `)
    .run(
      bizId,
      d.branchId ?? null,
      d.name.trim(),
      d.description.trim(),
      d.planType,
      d.durationDays,
      JSON.stringify(d.mealsIncluded),
      d.dietaryType,
      roundMoney(d.price),
      roundMoney(d.depositAmount),
      roundMoney(d.extraMealPrice),
      d.mealLimit ?? null,
      d.allowProration ? 1 : 0,
      d.isTrial ? 1 : 0,
      d.isPublic ? 1 : 0,
      now,
      now
    );

  // Sync marketplace starting price if published
  const minPlan = db
    .prepare('SELECT MIN(price) as min_price FROM meal_plans WHERE business_id = ? AND is_active = 1 AND is_public = 1 AND is_trial = 0')
    .get(bizId) as { min_price: number | null };
  if (minPlan.min_price !== null) {
    db.prepare('UPDATE marketplace_listings SET starting_price = ?, updated_at = ? WHERE business_id = ?').run(
      minPlan.min_price,
      now,
      bizId
    );
  }

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    action: 'meal_plan.created',
    entityType: 'meal_plan',
    entityId: Number(info.lastInsertRowid),
    after: d,
    ipAddress: req.ip,
  });

  res.status(201).json({ mealPlan: db.prepare('SELECT * FROM meal_plans WHERE id = ?').get(Number(info.lastInsertRowid)) });
});

plansRouter.put('/meal-plans/:planId', requireBusinessAccess('plans.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const planId = Number(req.params.planId);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM meal_plans WHERE id = ? AND business_id = ?').get(planId, bizId);
  if (!existing) {
    res.status(404).json({ error: 'Meal plan not found' });
    return;
  }

  const schema = mealPlanSchema.partial().extend({ isActive: z.boolean().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE meal_plans SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      price = COALESCE(?, price),
      deposit_amount = COALESCE(?, deposit_amount),
      extra_meal_price = COALESCE(?, extra_meal_price),
      meals_included_json = COALESCE(?, meals_included_json),
      dietary_type = COALESCE(?, dietary_type),
      is_public = COALESCE(?, is_public),
      is_active = COALESCE(?, is_active),
      updated_at = ?
    WHERE id = ? AND business_id = ?
  `).run(
    d.name ?? null,
    d.description ?? null,
    d.price !== undefined ? roundMoney(d.price) : null,
    d.depositAmount !== undefined ? roundMoney(d.depositAmount) : null,
    d.extraMealPrice !== undefined ? roundMoney(d.extraMealPrice) : null,
    d.mealsIncluded ? JSON.stringify(d.mealsIncluded) : null,
    d.dietaryType ?? null,
    d.isPublic !== undefined ? (d.isPublic ? 1 : 0) : null,
    d.isActive !== undefined ? (d.isActive ? 1 : 0) : null,
    nowIso(),
    planId,
    bizId
  );

  res.json({ mealPlan: db.prepare('SELECT * FROM meal_plans WHERE id = ?').get(planId) });
});

// Subscribe / Assign Customer to a Meal Plan + Generate Invoice
const subscribeSchema = z.object({
  customerId: z.number().int().positive(),
  mealPlanId: z.number().int().positive(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  prorate: z.boolean().default(false),
  discountAmount: z.number().min(0).default(0),
  includeDeposit: z.boolean().default(true),
  autoRenew: z.boolean().default(false),
  generateInvoice: z.boolean().default(true),
  notes: z.string().max(500).optional(),
});

plansRouter.post('/subscriptions', requireBusinessAccess('customers.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const parsed = subscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid subscription payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  const cust = db
    .prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND deleted_at IS NULL')
    .get(d.customerId, bizId) as { id: number; branch_id: number; user_id: number | null; full_name: string } | undefined;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  if (req.membership?.branch_id && cust.branch_id !== req.membership.branch_id) {
    res.status(403).json({ error: 'Forbidden: branch access denied' });
    return;
  }

  const plan = db
    .prepare('SELECT * FROM meal_plans WHERE id = ? AND business_id = ? AND is_active = 1')
    .get(d.mealPlanId, bizId) as
    | {
        id: number;
        name: string;
        duration_days: number;
        price: number;
        deposit_amount: number;
        meal_limit: number | null;
        allow_proration: number;
      }
    | undefined;
  if (!plan) {
    res.status(404).json({ error: 'Active meal plan not found' });
    return;
  }

  const biz = db.prepare('SELECT default_due_days FROM businesses WHERE id = ?').get(bizId) as { default_due_days: number };
  const startDate = d.startDate || todayIST();
  const endDate = d.endDate || addDaysISO(startDate, plan.duration_days);
  const actualDays = Math.max(1, diffDaysISO(startDate, endDate));

  let proratedPrice = roundMoney(plan.price);
  if (d.prorate && plan.allow_proration && actualDays < plan.duration_days) {
    proratedPrice = roundMoney((plan.price * actualDays) / plan.duration_days);
  }
  const discount = roundMoney(Math.min(d.discountAmount, proratedPrice));
  const deposit = d.includeDeposit ? roundMoney(plan.deposit_amount) : 0;
  const finalAmount = addMoney(subMoney(proratedPrice, discount), deposit);
  const now = nowIso();

  const result = withTransaction(db, () => {
    // Expire previous active subscription if replacing
    const prevActive = db
      .prepare("SELECT id, meal_plan_id FROM customer_subscriptions WHERE customer_id = ? AND business_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1")
      .get(cust.id, bizId) as { id: number; meal_plan_id: number } | undefined;
    if (prevActive) {
      db.prepare("UPDATE customer_subscriptions SET status = 'expired', updated_at = ? WHERE id = ?").run(now, prevActive.id);
    }

    const subInfo = db
      .prepare(`
        INSERT INTO customer_subscriptions (
          business_id, branch_id, customer_id, meal_plan_id, status, start_date, end_date,
          base_price, prorated_amount, discount_amount, deposit_amount, final_amount,
          meals_remaining, auto_renew, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        bizId,
        cust.branch_id,
        cust.id,
        plan.id,
        startDate,
        endDate,
        roundMoney(plan.price),
        proratedPrice,
        discount,
        deposit,
        finalAmount,
        plan.meal_limit ?? null,
        d.autoRenew ? 1 : 0,
        req.user!.id,
        now,
        now
      );
    const subscriptionId = Number(subInfo.lastInsertRowid);

    db.prepare(`
      INSERT INTO customer_subscription_history (business_id, customer_id, customer_subscription_id, action, from_plan_id, to_plan_id, details_json, actor_user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      bizId,
      cust.id,
      subscriptionId,
      prevActive ? 'upgraded' : 'created',
      prevActive?.meal_plan_id ?? null,
      plan.id,
      JSON.stringify({ startDate, endDate, proratedPrice, discount, deposit, finalAmount }),
      req.user!.id,
      now
    );

    db.prepare("UPDATE customers SET status = 'active', updated_at = ? WHERE id = ?").run(now, cust.id);

    let invoice = null;
    if (d.generateInvoice && finalAmount > 0) {
      const invNum = nextInvoiceNumber(db, bizId);
      const dueDate = addDaysISO(startDate, biz.default_due_days || 5);
      const subtotal = addMoney(proratedPrice, deposit);
      const invInfo = db
        .prepare(`
          INSERT INTO invoices (
            invoice_number, business_id, branch_id, customer_id, customer_subscription_id,
            billing_period_start, billing_period_end, subtotal, discount_amount, total_amount,
            paid_amount, balance_due, status, due_date, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'unpaid', ?, ?, ?, ?, ?)
        `)
        .run(
          invNum,
          bizId,
          cust.branch_id,
          cust.id,
          subscriptionId,
          startDate,
          endDate,
          subtotal,
          discount,
          finalAmount,
          finalAmount,
          dueDate,
          d.notes ?? null,
          req.user!.id,
          now,
          now
        );
      const invoiceId = Number(invInfo.lastInsertRowid);

      db.prepare(
        'INSERT INTO invoice_items (invoice_id, item_type, description, quantity, unit_price, total_price) VALUES (?, ?, ?, 1, ?, ?)'
      ).run(invoiceId, 'subscription', `${plan.name} (${startDate} to ${endDate})`, proratedPrice, proratedPrice);

      if (deposit > 0) {
        db.prepare(
          'INSERT INTO invoice_items (invoice_id, item_type, description, quantity, unit_price, total_price) VALUES (?, ?, ?, 1, ?, ?)'
        ).run(invoiceId, 'deposit', 'Refundable Security Deposit', deposit, deposit);
      }
      if (discount > 0) {
        db.prepare(
          'INSERT INTO invoice_items (invoice_id, item_type, description, quantity, unit_price, total_price) VALUES (?, ?, ?, 1, ?, ?)'
        ).run(invoiceId, 'discount', 'Approved Plan Discount', -discount, -discount);
      }

      invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
    }

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId: cust.branch_id,
      action: 'customer_subscription.created',
      entityType: 'customer_subscription',
      entityId: subscriptionId,
      after: { customerId: cust.id, planId: plan.id, finalAmount },
      ipAddress: req.ip,
    });

    return {
      subscription: db.prepare('SELECT * FROM customer_subscriptions WHERE id = ?').get(subscriptionId),
      invoice,
    };
  });

  if (cust.user_id && result.invoice) {
    await dispatchNotification(db, {
      userId: cust.user_id,
      businessId: bizId,
      type: 'invoice_created',
      title: `New Meal Plan Invoice (${(result.invoice as { invoice_number: string }).invoice_number})`,
      body: `Your subscription to ${plan.name} is active. Invoice amount: ₹${finalAmount.toFixed(2)}.`,
      linkUrl: '/portal',
    });
  }

  res.status(201).json(result);
});

plansRouter.post('/subscriptions/:subId/pause', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const subId = Number(req.params.subId);
  const db = getDb();
  const sub = db
    .prepare('SELECT * FROM customer_subscriptions WHERE id = ? AND business_id = ?')
    .get(subId, bizId) as { id: number; customer_id: number; status: string } | undefined;
  if (!sub) {
    res.status(404).json({ error: 'Subscription not found' });
    return;
  }

  const now = nowIso();
  const pausedFrom = String(req.body?.pausedFrom || todayIST());
  const pausedUntil = req.body?.pausedUntil ? String(req.body.pausedUntil) : null;

  withTransaction(db, () => {
    db.prepare("UPDATE customer_subscriptions SET status = 'paused', paused_from = ?, paused_until = ?, updated_at = ? WHERE id = ?").run(
      pausedFrom,
      pausedUntil,
      now,
      subId
    );
    db.prepare("UPDATE customers SET status = 'paused', updated_at = ? WHERE id = ?").run(now, sub.customer_id);
    db.prepare(
      "INSERT INTO customer_subscription_history (business_id, customer_id, customer_subscription_id, action, details_json, actor_user_id, created_at) VALUES (?, ?, ?, 'paused', ?, ?, ?)"
    ).run(bizId, sub.customer_id, subId, JSON.stringify({ pausedFrom, pausedUntil }), req.user!.id, now);
  });

  res.json({ ok: true, status: 'paused' });
});

plansRouter.post('/subscriptions/:subId/resume', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const subId = Number(req.params.subId);
  const db = getDb();
  const sub = db
    .prepare('SELECT * FROM customer_subscriptions WHERE id = ? AND business_id = ?')
    .get(subId, bizId) as { id: number; customer_id: number; end_date: string } | undefined;
  if (!sub) {
    res.status(404).json({ error: 'Subscription not found' });
    return;
  }

  const extendDays = Math.max(0, Number(req.body?.extendDays || 0));
  const newEndDate = extendDays > 0 ? addDaysISO(sub.end_date, extendDays) : sub.end_date;
  const now = nowIso();

  withTransaction(db, () => {
    db.prepare(
      "UPDATE customer_subscriptions SET status = 'active', end_date = ?, paused_from = NULL, paused_until = NULL, updated_at = ? WHERE id = ?"
    ).run(newEndDate, now, subId);
    db.prepare("UPDATE customers SET status = 'active', updated_at = ? WHERE id = ?").run(now, sub.customer_id);
    db.prepare(
      "INSERT INTO customer_subscription_history (business_id, customer_id, customer_subscription_id, action, details_json, actor_user_id, created_at) VALUES (?, ?, ?, 'resumed', ?, ?, ?)"
    ).run(bizId, sub.customer_id, subId, JSON.stringify({ extendDays, newEndDate }), req.user!.id, now);
  });

  res.json({ ok: true, status: 'active', endDate: newEndDate });
});

plansRouter.post('/subscriptions/:subId/cancel', requireBusinessAccess('customers.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const subId = Number(req.params.subId);
  const reason = String(req.body?.reason || 'Cancelled by owner');
  const db = getDb();
  const sub = db.prepare('SELECT * FROM customer_subscriptions WHERE id = ? AND business_id = ?').get(subId, bizId) as
    | { id: number; customer_id: number }
    | undefined;
  if (!sub) {
    res.status(404).json({ error: 'Subscription not found' });
    return;
  }

  const now = nowIso();
  withTransaction(db, () => {
    db.prepare("UPDATE customer_subscriptions SET status = 'cancelled', cancellation_reason = ?, updated_at = ? WHERE id = ?").run(
      reason,
      now,
      subId
    );
    db.prepare("UPDATE customers SET status = 'discontinued', updated_at = ? WHERE id = ?").run(now, sub.customer_id);
    db.prepare(
      "INSERT INTO customer_subscription_history (business_id, customer_id, customer_subscription_id, action, details_json, actor_user_id, created_at) VALUES (?, ?, ?, 'cancelled', ?, ?, ?)"
    ).run(bizId, sub.customer_id, subId, JSON.stringify({ reason }), req.user!.id, now);
  });

  res.json({ ok: true, status: 'cancelled' });
});
