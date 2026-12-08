import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requireBusinessAccess, requireRole, rateLimit } from '../middleware/auth.js';
import { acquisitionTerms, recordAcquisitionFee } from '../services/acquisition.js';
import { publicListing } from '../services/marketplaceVisibility.js';
import { dispatchNotification } from '../services/notifications.js';
import { logAudit } from '../services/audit.js';
import { generateCode, generateRandomToken } from '../utils/crypto.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { addMoney } from '../utils/money.js';
import { checkCustomerPlanLimit } from './customers.js';
import { applyPaymentToInvoiceAndLedger } from './billing.js';

export const customerBookingsRouter = Router();
export const ownerBookingsRouter = Router({ mergeParams: true });
for (const router of [customerBookingsRouter, ownerBookingsRouter]) {
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
}
customerBookingsRouter.use(requireAuth, requireRole('customer'));
ownerBookingsRouter.use(requireAuth, requireRole('owner'), (req, res, next) => {
  const owned = getDb().prepare('SELECT 1 FROM businesses WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL')
    .get(Number(req.params.bizId), req.user!.id);
  if (!owned) { res.status(403).json({ error: 'This business belongs to another owner' }); return; }
  next();
});
const readBookings = requireBusinessAccess('marketplace.manage', { allowWhenSubscriptionExpired: true });
const manageBookings = requireBusinessAccess('marketplace.manage');
const paymentMethods = z.enum(['cash', 'upi', 'bank_transfer']);

interface Booking {
  id: number;
  booking_code: string;
  business_id: number;
  customer_user_id: number;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  meal_plan_id: number;
  plan_name: string;
  duration_days: number;
  plan_price: number;
  deposit_amount: number;
  preferred_start_date: string;
  created_at: string;
  booking_status: string;
  subscription_id: number | null;
  customer_id: number | null;
  payment_id: number | null;
}

const listSql = `SELECT bk.*, b.name AS mess_name, b.phone AS mess_phone, b.address AS mess_address,
  CASE WHEN bk.plan_price + bk.deposit_amount = 0 THEN 'not_required'
       WHEN p.verification_status IN ('recorded_manual','gateway_verified') THEN 'paid'
       WHEN p.verification_status = 'refunded' THEN 'refunded' ELSE 'unpaid' END AS payment_status
  FROM bookings bk JOIN businesses b ON b.id = bk.business_id LEFT JOIN payments p ON p.id = bk.payment_id`;

const bookingInput = z.object({
  businessId: z.number().int().positive(),
  mealPlanId: z.number().int().positive(),
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z.string().trim().regex(/^(?:\+91)?[0-9]{10}$/).transform((v) => v.slice(-10)),
  customerEmail: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
  preferredStartDate: z.string().date().refine((date) => date >= todayIST(), 'Choose today or a future date'),
  expectedPrice: z.number().nonnegative(),
  expectedDeposit: z.number().nonnegative(),
  paymentMethod: paymentMethods,
  notes: z.string().trim().max(1000).optional(),
  acceptTerms: z.literal(true),
}).strict();

class BookingConflict extends Error {}

function expireBookings(db: DatabaseSync, scope: 'business_id' | 'customer_user_id', id: number) {
  const now = nowIso();
  const today = todayIST();
  db.prepare(`UPDATE bookings SET booking_status = 'expired', updated_at = ?
    WHERE ${scope} = ? AND booking_status IN ('pending','accepted','payment_pending') AND preferred_start_date < ?`).run(now, id, today);
  db.prepare(`UPDATE bookings SET booking_status = CASE WHEN booking_status = 'active' THEN 'completed' ELSE 'expired' END, updated_at = ?
    WHERE ${scope} = ? AND booking_status IN ('active','confirmed') AND EXISTS (
      SELECT 1 FROM customer_subscriptions s WHERE s.id = bookings.subscription_id AND s.end_date <= ?
    )`).run(now, id, today);
}

customerBookingsRouter.post('/', rateLimit(60_000, 15, 'booking-create'), async (req, res) => {
  const result = bookingInput.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const d = result.data;
  const db = getDb();
  const userId = req.user!.id;
  try {
    const booking = withTransaction(db, () => {
      expireBookings(db, 'business_id', d.businessId);
      const plan = db.prepare(`SELECT p.*, b.owner_user_id FROM meal_plans p
        JOIN businesses b ON b.id = p.business_id JOIN marketplace_listings ml ON ml.business_id = b.id
        WHERE p.id = ? AND b.id = ? AND p.is_active = 1 AND p.is_public = 1 AND ml.is_accepting_customers = 1 AND ${publicListing}`)
        .get(d.mealPlanId, d.businessId);
      if (!plan) throw new BookingConflict('This mess or meal plan is unavailable');
      if (Number(plan.price) !== d.expectedPrice || Number(plan.deposit_amount) !== d.expectedDeposit) {
        throw new BookingConflict('The plan price has changed. Refresh the listing before booking.');
      }
      if (db.prepare(`SELECT 1 FROM bookings WHERE business_id = ? AND (customer_user_id = ? OR customer_phone = ?)
          AND booking_status IN ('pending','accepted','payment_pending','confirmed','active')`).get(d.businessId, userId, d.customerPhone)) {
        throw new BookingConflict('An open booking already exists for this mess');
      }
      const now = nowIso();
      const code = generateCode('BKG');
      const { lastInsertRowid } = db.prepare(`INSERT INTO bookings
        (booking_code, business_id, customer_user_id, meal_plan_id, customer_name, customer_phone, customer_email,
         preferred_start_date, duration_days, plan_price, deposit_amount, plan_name, payment_method, customer_notes,
         terms_accepted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(code, d.businessId, userId, d.mealPlanId, d.customerName, d.customerPhone, d.customerEmail || null,
          d.preferredStartDate, plan.duration_days, plan.price, plan.deposit_amount, plan.name, d.paymentMethod, d.notes || null, now, now, now);
      const id = Number(lastInsertRowid);
      logAudit(db, { action: 'booking.submitted', entityType: 'booking', entityId: id, businessId: d.businessId,
        actorUserId: userId, after: { status: 'pending' } });
      return { id, code, ownerId: Number(plan.owner_user_id) };
    });
    await Promise.all([
      notify(db, booking.ownerId, d.businessId, 'New booking received', booking.code, '/app/marketplace?tab=bookings'),
      notify(db, userId, d.businessId, 'Booking submitted', booking.code, '/portal'),
    ]);
    res.status(201).json({ id: booking.id, bookingCode: booking.code, status: 'pending' });
  } catch (error) {
    if (!(error instanceof BookingConflict)) throw error;
    res.status(409).json({ error: error.message });
  }
});

customerBookingsRouter.get('/', (req, res) => {
  const db = getDb();
  expireBookings(db, 'customer_user_id', req.user!.id);
  res.json({ bookings: db.prepare(`${listSql} WHERE bk.customer_user_id = ? ORDER BY bk.id DESC`).all(req.user!.id) });
});

ownerBookingsRouter.get('/', readBookings, (req, res) => {
  const db = getDb();
  const businessId = Number(req.params.bizId);
  expireBookings(db, 'business_id', businessId);
  const query = String(req.query.q || '').trim().slice(0, 120);
  const status = String(req.query.status || '');
  const date = String(req.query.date || '');
  const search = `%${query}%`;
  const bookings = db.prepare(`${listSql} WHERE bk.business_id = ? AND (? = '' OR bk.booking_status = ?)
    AND (? = '' OR bk.preferred_start_date = ?) AND
    (bk.customer_name LIKE ? OR bk.customer_phone LIKE ? OR bk.booking_code LIKE ?) ORDER BY bk.id DESC`)
    .all(businessId, status, status, date, date, search, search, search);
  const totals = db.prepare('SELECT booking_status, COUNT(*) AS count FROM bookings WHERE business_id = ? GROUP BY booking_status').all(businessId);
  res.json({ bookings, totals });
});

ownerBookingsRouter.get('/:id/history', readBookings, (req, res) => {
  const db = getDb();
  const businessId = Number(req.params.bizId);
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM bookings WHERE id = ? AND business_id = ?').get(id, businessId)) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  const history = db.prepare(`SELECT a.action, a.reason, a.after_json, a.created_at, u.full_name AS actor
    FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE a.business_id = ? AND a.entity_type = 'booking' AND a.entity_id = ?
    ORDER BY a.id DESC`).all(businessId, String(id));
  res.json({ history });
});

function notify(db: DatabaseSync, userId: number, businessId: number, title: string, code: string, linkUrl: string, detail?: string) {
  return dispatchNotification(db, { userId, businessId, type: 'marketplace_booking', title,
    body: detail ? `${code} · ${detail}` : code, linkUrl, channels: ['in_app'] });
}

customerBookingsRouter.post('/:id/cancel', async (req, res) => {
  const db = getDb();
  expireBookings(db, 'customer_user_id', req.user!.id);
  const booking = db.prepare(`SELECT bk.id, bk.booking_code, bk.business_id, b.owner_user_id
    FROM bookings bk JOIN businesses b ON b.id = bk.business_id WHERE bk.id = ? AND bk.customer_user_id = ?`)
    .get(Number(req.params.id), req.user!.id);
  if (!booking) {
    res.status(404).json({ error: 'Booking not found' });
    return;
  }
  const now = nowIso();
  const changed = withTransaction(db, () => {
    const result = db.prepare(`UPDATE bookings SET booking_status = 'cancelled', updated_at = ?, cancelled_at = ?
      WHERE id = ? AND booking_status IN ('pending','accepted','payment_pending') AND payment_id IS NULL`)
      .run(now, now, booking.id);
    if (result.changes) logAudit(db, { action: 'booking.cancelled', entityType: 'booking', entityId: Number(booking.id),
      businessId: Number(booking.business_id), actorUserId: req.user!.id, after: { status: 'cancelled' } });
    return result.changes;
  });
  if (!changed) {
    res.status(409).json({ error: 'This booking cannot be cancelled online' });
    return;
  }
  await Promise.all([
    notify(db, Number(booking.owner_user_id), Number(booking.business_id), 'Booking cancelled', String(booking.booking_code), '/app/marketplace?tab=bookings'),
    notify(db, req.user!.id, Number(booking.business_id), 'Booking cancelled', String(booking.booking_code), '/portal'),
  ]);
  res.json({ ok: true });
});

const ownerAction = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['accept','request_payment','join','confirm_free']) }),
  z.object({ action: z.literal('reject'), reason: z.string().trim().min(3).max(400) }),
  z.object({ action: z.literal('record_payment'), method: paymentMethods, reference: z.string().trim().min(3).max(120), verifiedReceipt: z.literal(true) }),
]);

ownerBookingsRouter.post('/:id/actions', manageBookings, async (req, res) => {
  const parsed = ownerAction.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid booking action and any required reason or payment reference' });
    return;
  }
  const action = parsed.data;
  const db = getDb();
  const bizId = Number(req.params.bizId);
  const actorUserId = req.user!.id;
  expireBookings(db, 'business_id', bizId);
  try {
    const update = withTransaction(db, () => {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ? AND business_id = ?')
        .get(Number(req.params.id), bizId) as unknown as Booking | undefined;
      if (!booking) return null;
      const now = nowIso();
      let status: string;
      const total = addMoney(booking.plan_price, booking.deposit_amount);
      if (['accept', 'request_payment', 'record_payment', 'confirm_free'].includes(action.action) &&
          !db.prepare(`SELECT 1 FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id
            WHERE b.id = ? AND ${publicListing}`).get(bizId)) {
        throw new BookingConflict('Restore the public listing before accepting or settling this booking');
      }
      switch (action.action) {
        case 'accept':
          if (booking.booking_status !== 'pending') throw new BookingConflict('Only pending bookings can be accepted');
          status = 'accepted';
          db.prepare('UPDATE bookings SET accepted_at = ? WHERE id = ?').run(now, booking.id);
          break;
        case 'reject':
          if (!['pending','accepted','payment_pending'].includes(booking.booking_status)) throw new BookingConflict('This booking cannot be rejected');
          status = 'rejected';
          db.prepare('UPDATE bookings SET rejection_reason = ? WHERE id = ?').run(action.reason, booking.id);
          break;
        case 'request_payment':
          if (booking.booking_status !== 'accepted' || total <= 0) throw new BookingConflict('Accept a payable booking before requesting payment');
          status = 'payment_pending';
          break;
        case 'record_payment':
          if (!['accepted','payment_pending'].includes(booking.booking_status) || total <= 0) throw new BookingConflict('This booking is awaiting acceptance, free, or already settled');
          convertBooking(db, booking, actorUserId, action.method, action.reference, now);
          status = 'confirmed';
          break;
        case 'confirm_free':
          if (booking.booking_status !== 'accepted' || total !== 0) throw new BookingConflict('Only accepted bookings with no charge can be confirmed here');
          convertBooking(db, booking, actorUserId, null, null, now);
          status = 'confirmed';
          break;
        case 'join':
          if (booking.booking_status !== 'confirmed' || !booking.subscription_id || !booking.customer_id ||
              (total > 0 && !db.prepare("SELECT 1 FROM payments WHERE id = ? AND verification_status IN ('recorded_manual','gateway_verified')").get(booking.payment_id))) {
            throw new BookingConflict('Confirm the booking and settle any payment before confirming joining');
          }
          if (booking.preferred_start_date > todayIST()) throw new BookingConflict('Confirm joining on or after the joining date');
          activateBookingSubscription(db, booking, actorUserId, now);
          status = 'active';
          break;
      }
      db.prepare('UPDATE bookings SET booking_status = ?, updated_at = ? WHERE id = ?').run(status, now, booking.id);
      logAudit(db, { action: `booking.${action.action}`, entityType: 'booking', entityId: booking.id, businessId: bizId,
        actorUserId, before: { status: booking.booking_status }, after: { status },
        reason: action.action === 'reject' ? action.reason : null, ipAddress: req.ip });
      return { booking, status };
    });
    if (!update) {
      res.status(404).json({ error: 'Booking not found' });
      return;
    }
    const titles: Record<string, string> = { accepted: 'Booking accepted', rejected: 'Booking rejected',
      payment_pending: 'Payment pending', confirmed: action.action === 'confirm_free' ? 'Booking confirmed' : 'Payment confirmed', active: 'Subscription activated' };
    await notify(db, update.booking.customer_user_id, bizId, titles[update.status], update.booking.booking_code, '/portal',
      action.action === 'reject' ? action.reason : undefined);
    if (action.action === 'record_payment') {
      await notify(db, actorUserId, bizId, 'Payment received', update.booking.booking_code, '/app/marketplace?tab=bookings');
    }
    res.json({ status: update.status });
  } catch (error) {
    if (!(error instanceof BookingConflict)) throw error;
    res.status(409).json({ error: error.message });
  }
});

function convertBooking(db: DatabaseSync, booking: Booking, actor: number, method: z.infer<typeof paymentMethods> | null, reference: string | null, now: string) {
  const bizId = booking.business_id;
  const phoneMatches = "replace(replace(replace(phone, '+91', ''), '-', ''), ' ', '') = ?";
  const matches = db.prepare(`SELECT id, branch_id, user_id FROM customers WHERE business_id = ?
    AND deleted_at IS NULL AND (user_id = ? OR ${phoneMatches})`).all(bizId, booking.customer_user_id, booking.customer_phone);
  if (matches.length > 1 || (matches[0]?.user_id && matches[0].user_id !== booking.customer_user_id)) {
    throw new BookingConflict('Resolve the conflicting customer records before recording payment');
  }
  const existing = matches[0];
  const limit = existing ? null : checkCustomerPlanLimit(db, bizId);
  if (limit) throw new BookingConflict(limit);
  if (existing && !existing.user_id) {
    const account = db.prepare('SELECT phone FROM users WHERE id = ?').get(booking.customer_user_id);
    if (String(account?.phone || '').replace(/^\+91/, '').replace(/[- ]/g, '') !== booking.customer_phone) {
      throw new BookingConflict('Use the registered account phone before linking this customer record');
    }
  }
  const branch = db.prepare(`SELECT br.id, p.meal_limit FROM branches br JOIN meal_plans p ON p.id = ?
    WHERE br.business_id = ? AND br.is_active = 1
    AND (p.branch_id IS NULL OR p.branch_id = br.id) ORDER BY (br.id = ?) DESC, br.is_main DESC, br.id LIMIT 1`)
    .get(booking.meal_plan_id, bizId, existing?.branch_id ?? null);
  if (!branch) throw new BookingConflict('No active branch serves this meal plan');
  const branchId = Number(branch.id);
  const start = booking.preferred_start_date;
  const end = addDaysISO(start, booking.duration_days);
  if (existing && db.prepare(`SELECT 1 FROM customer_subscriptions WHERE customer_id = ?
    AND status IN ('active','paused','overdue') AND start_date < ? AND end_date > ?`).get(existing.id, end, start)) {
    throw new BookingConflict('This customer already has a subscription for these dates');
  }
  const total = addMoney(booking.plan_price, booking.deposit_amount);
  if (reference && db.prepare(`SELECT 1 FROM payments WHERE business_id = ? AND transaction_ref = ?
      AND verification_status IN ('recorded_manual','gateway_verified')`).get(bizId, reference)) {
    throw new BookingConflict('This payment reference is already recorded');
  }
  const customerId = existing ? Number(existing.id) : Number(db.prepare(`INSERT INTO customers
    (business_id, branch_id, user_id, customer_code, full_name, phone, email, joining_date, qr_token, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(bizId, branchId, booking.customer_user_id, generateCode('CUS'),
      booking.customer_name, booking.customer_phone, booking.customer_email, start, generateRandomToken(16), now, now).lastInsertRowid);
  if (existing && !existing.user_id) db.prepare('UPDATE customers SET user_id = ?, updated_at = ? WHERE id = ?').run(booking.customer_user_id, now, customerId);

  const subscriptionId = Number(db.prepare(`INSERT INTO customer_subscriptions
    (business_id, branch_id, customer_id, meal_plan_id, status, start_date, end_date, base_price, prorated_amount,
     deposit_amount, final_amount, meals_remaining, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'paused', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(bizId, branchId, customerId, booking.meal_plan_id,
      start, end, booking.plan_price, booking.plan_price, booking.deposit_amount, total, branch.meal_limit, actor, now, now).lastInsertRowid);
  db.prepare(`INSERT INTO customer_subscription_history (business_id, customer_id, customer_subscription_id, action, to_plan_id,
    actor_user_id, created_at) VALUES (?, ?, ?, 'booking_confirmed', ?, ?, ?)`).run(bizId, customerId, subscriptionId, booking.meal_plan_id, actor, now);
  if (!method) {
    db.prepare('UPDATE bookings SET customer_id = ?, subscription_id = ?, confirmed_at = ? WHERE id = ?')
      .run(customerId, subscriptionId, now, booking.id);
    return;
  }
  const invoiceId = Number(db.prepare(`INSERT INTO invoices
    (invoice_number, business_id, branch_id, customer_id, customer_subscription_id, billing_period_start,
      billing_period_end, subtotal, total_amount, balance_due, due_date, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(generateCode('INV'), bizId, branchId, customerId,
      subscriptionId, start, end, total, total, total, start, actor, now, now).lastInsertRowid);
  const insertItem = db.prepare(`INSERT INTO invoice_items (invoice_id, item_type, description, quantity, unit_price, total_price) VALUES (?, ?, ?, 1, ?, ?)`);
  insertItem.run(invoiceId, 'subscription', booking.plan_name, booking.plan_price, booking.plan_price);
  if (booking.deposit_amount > 0) insertItem.run(invoiceId, 'deposit', 'Plan deposit', booking.deposit_amount, booking.deposit_amount);

  applyPaymentToInvoiceAndLedger(db, { bizId, branchId, customerId, invoiceId, amount: total, paymentMethod: method,
    verificationStatus: 'recorded_manual', isAdvance: false, transactionRef: reference, notes: booking.booking_code,
    recordedBy: actor, paidAt: now });
  const payment = db.prepare('SELECT id FROM payments WHERE invoice_id = ?').get(invoiceId)!;
  const enquiryId = attributePaidBooking(db, booking, customerId, Boolean(existing), now);
  db.prepare(`UPDATE bookings SET customer_id = ?, subscription_id = ?, payment_id = ?, enquiry_id = ?, confirmed_at = ?
    WHERE id = ?`).run(customerId, subscriptionId, payment.id, enquiryId, now, booking.id);
}

function activateBookingSubscription(db: DatabaseSync, booking: Booking, actor: number, now: string) {
  const overlapping = db.prepare(`SELECT 1 FROM customer_subscriptions existing JOIN customer_subscriptions selected ON selected.id = ?
    WHERE existing.customer_id = selected.customer_id AND existing.id <> selected.id AND existing.status IN ('active','paused','overdue')
      AND existing.start_date < selected.end_date AND existing.end_date > selected.start_date`).get(booking.subscription_id);
  if (overlapping) throw new BookingConflict('Resolve the overlapping subscription before confirming joining');
  const result = db.prepare("UPDATE customer_subscriptions SET status = 'active', updated_at = ? WHERE id = ? AND status = 'paused'").run(now, booking.subscription_id);
  if (!result.changes) throw new BookingConflict('The linked subscription is no longer awaiting activation');
  db.prepare("UPDATE customers SET status = 'active', updated_at = ? WHERE id = ?").run(now, booking.customer_id);
  db.prepare(`INSERT INTO customer_subscription_history (business_id, customer_id, customer_subscription_id, action, to_plan_id,
    actor_user_id, created_at) VALUES (?, ?, ?, 'booking_activated', ?, ?, ?)`).run(booking.business_id, booking.customer_id,
      booking.subscription_id, booking.meal_plan_id, actor, now);
}

function attributePaidBooking(db: DatabaseSync, booking: Booking, customerId: number, existing: boolean, now: string): number | null {
  const bizId = booking.business_id;
  if (existing || !db.prepare('SELECT 1 FROM businesses WHERE id = ? AND accepted_acquisition_policy_at IS NOT NULL').get(bizId)) return null;
  if (db.prepare('SELECT 1 FROM acquisition_fees WHERE business_id = ? AND customer_id = ?').get(bizId, customerId)) return null;

  const setting = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get();
  if (!setting) return null;
  const policy = JSON.parse(String(setting.value_json));
  const today = todayIST();
  const bookingDate = new Date(Date.parse(booking.created_at) + 330 * 60_000).toISOString().slice(0, 10);
  const expiry = addDaysISO(bookingDate, Number(policy.attributionWindowDays ?? 30));
  const prior = db.prepare(`SELECT id, attribution_expires_at FROM enquiries WHERE business_id = ?
    AND (customer_user_id = ? OR replace(replace(replace(customer_phone, '+91', ''), '-', ''), ' ', '') = ?) AND is_duplicate = 0
    AND status NOT IN ('cancelled','not_converted','converted') AND attribution_expires_at >= ?
    ORDER BY id LIMIT 1`).get(bizId, booking.customer_user_id, booking.customer_phone, today);
  const effectiveExpiry = String(prior?.attribution_expires_at ?? expiry);
  if (today > effectiveExpiry || booking.preferred_start_date > effectiveExpiry) return null;
  const enquiryId = prior ? Number(prior.id) : Number(db.prepare(`INSERT INTO enquiries
    (enquiry_code, business_id, customer_user_id, customer_name, customer_phone, customer_email, meal_plan_id,
     enquiry_type, preferred_start_date, referral_source, status, attribution_expires_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'join_request', ?, 'marketplace_profile', 'new', ?, ?, ?)`)
    .run(generateCode('ENQ'), bizId, booking.customer_user_id, booking.customer_name, booking.customer_phone, booking.customer_email,
      booking.meal_plan_id, booking.preferred_start_date, expiry, booking.created_at, now).lastInsertRowid);
  db.prepare("UPDATE enquiries SET status = 'converted', converted_customer_id = ?, converted_at = ?, updated_at = ? WHERE id = ?")
    .run(customerId, now, now, enquiryId);
  const terms = acquisitionTerms(policy, today);
  if (terms.amount > 0) recordAcquisitionFee(db, {
    businessId: bizId, customerId, enquiryId, terms, finalFee: terms.amount, verificationStatus: 'verified_payable', now,
  });
  return enquiryId;
}
