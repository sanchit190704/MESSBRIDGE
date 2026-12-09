import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireBusinessAccess, resolveScopedBranchId } from '../middleware/auth.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { generateCode, generateRandomToken } from '../utils/crypto.js';
import { addMoney, roundMoney, subMoney } from '../utils/money.js';
import { logAudit } from '../services/audit.js';
import { dispatchNotification } from '../services/notifications.js';
import { acquisitionTerms, recordAcquisitionFee } from '../services/acquisition.js';
import { listingComplete } from '../services/marketplaceVisibility.js';
import { notifyListingReview, requestListingRereview } from '../services/listingReview.js';
import { createUploader } from '../utils/uploads.js';
import { toCsv } from '../utils/csv.js';
import { generateFinancialReportPdf } from '../services/pdf.js';
import { applyPaymentToInvoiceAndLedger } from './billing.js';

export const ownerOpsRouter = Router({ mergeParams: true });
const uploadPhoto = createUploader('public-media', false);

// --- OWNER DASHBOARD ---
ownerOpsRouter.get('/dashboard', requireBusinessAccess(undefined, { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const today = todayIST();
  const monthStart = today.slice(0, 7) + '-01';
  const fromDate = String(req.query.from || monthStart);
  const toDate = String(req.query.to || today);

  let scopedBranch: number | null;
  try {
    scopedBranch = resolveScopedBranchId(req, req.query.branchId as string | undefined);
  } catch (err: unknown) {
    res.status(403).json({ error: (err as Error).message });
    return;
  }

  const branchClause = scopedBranch ? 'AND branch_id = ?' : '';
  const bizParam = scopedBranch ? [bizId, scopedBranch] : [bizId];

  const todayPresent = db
    .prepare(`SELECT COUNT(*) as cnt FROM attendance_records WHERE business_id = ? ${branchClause} AND attendance_date = ? AND status = 'present'`)
    .get(...(scopedBranch ? [bizId, scopedBranch, today] : [bizId, today])) as { cnt: number };

  const mealHeadcount = db
    .prepare(`
      SELECT meal_slot, COUNT(*) as cnt
      FROM attendance_records
      WHERE business_id = ? ${branchClause} AND attendance_date = ? AND status = 'present'
      GROUP BY meal_slot
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch, today] : [bizId, today]));

  const todayCollections = db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM payments
      WHERE business_id = ? ${branchClause} AND substr(paid_at,1,10) = ? AND verification_status IN ('recorded_manual','gateway_verified')
    `)
    .get(...(scopedBranch ? [bizId, scopedBranch, today] : [bizId, today])) as { total: number };

  const periodCollections = db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) as total
      FROM payments
      WHERE business_id = ? ${branchClause} AND substr(paid_at,1,10) BETWEEN ? AND ? AND verification_status IN ('recorded_manual','gateway_verified')
    `)
    .get(...(scopedBranch ? [bizId, scopedBranch, fromDate, toDate] : [bizId, fromDate, toDate])) as { total: number };

  const pendingDues = db
    .prepare(`SELECT COALESCE(SUM(balance_due), 0) as total FROM invoices WHERE business_id = ? ${branchClause} AND status IN ('unpaid','partial','overdue')`)
    .get(...bizParam) as { total: number };

  const upcomingRenewals = db
    .prepare(`
      SELECT cs.id, cs.end_date, c.full_name, c.phone, mp.name as plan_name
      FROM customer_subscriptions cs
      JOIN customers c ON c.id = cs.customer_id
      JOIN meal_plans mp ON mp.id = cs.meal_plan_id
      WHERE cs.business_id = ? ${scopedBranch ? 'AND cs.branch_id = ?' : ''} AND cs.status = 'active' AND cs.end_date BETWEEN ? AND ?
      ORDER BY cs.end_date ASC LIMIT 10
    `)
    .all(...(scopedBranch ? [bizId, scopedBranch, today, addDaysISO(today, 7)] : [bizId, today, addDaysISO(today, 7)]));

  const custStats = db
    .prepare(`
      SELECT SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active_count,
             SUM(CASE WHEN joining_date BETWEEN ? AND ? THEN 1 ELSE 0 END) as new_count,
             SUM(CASE WHEN status IN ('discontinued','archived') THEN 1 ELSE 0 END) as discontinued_count
      FROM customers
      WHERE business_id = ? ${branchClause} AND deleted_at IS NULL
    `)
    .get(...(scopedBranch ? [fromDate, toDate, bizId, scopedBranch] : [fromDate, toDate, bizId])) as {
    active_count: number;
    new_count: number;
    discontinued_count: number;
  };

  const periodExpenses = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) as total, COALESCE(SUM(paid_amount), 0) as paid FROM expenses WHERE business_id = ? ${branchClause} AND expense_date BETWEEN ? AND ? AND approval_status = 'approved'`)
    .get(...(scopedBranch ? [bizId, scopedBranch, fromDate, toDate] : [bizId, fromDate, toDate])) as { total: number; paid: number };

  const lowStock = db
    .prepare(`SELECT id, name, current_stock, low_stock_threshold, unit FROM inventory_items WHERE business_id = ? ${branchClause} AND is_active = 1 AND current_stock <= low_stock_threshold`)
    .all(...bizParam);

  const supplierDues = db
    .prepare(`SELECT COALESCE(SUM(current_balance), 0) as total FROM suppliers WHERE business_id = ? ${branchClause}`)
    .get(...bizParam) as { total: number };

  const latestAnnouncements = db
    .prepare('SELECT id, title, category, effective_date, created_at FROM announcements WHERE business_id = ? ORDER BY id DESC LIMIT 5')
    .all(bizId);

  const enquiryStats = db
    .prepare(`
      SELECT COUNT(*) as total_enquiries,
             SUM(CASE WHEN status = 'new' OR status = 'trial_requested' THEN 1 ELSE 0 END) as open_enquiries,
             SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) as converted_count
      FROM enquiries WHERE business_id = ?
    `)
    .get(bizId) as { total_enquiries: number; open_enquiries: number; converted_count: number };

  const acqFeesPayable = db
    .prepare("SELECT COALESCE(SUM(final_amount), 0) as total FROM acquisition_fees WHERE business_id = ? AND verification_status = 'verified_payable' AND payment_status IN ('pending','invoiced')")
    .get(bizId) as { total: number };

  const saasSub = db
    .prepare(`
      SELECT bs.*, sp.name as plan_name, sp.code as plan_code
      FROM business_subscriptions bs
      JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE bs.business_id = ? ORDER BY bs.id DESC LIMIT 1
    `)
    .get(bizId);

  res.json({
    period: { fromDate, toDate },
    todayAttendance: todayPresent.cnt,
    mealHeadcount,
    todayCollections: roundMoney(todayCollections.total),
    periodCollections: roundMoney(periodCollections.total),
    pendingCustomerDues: roundMoney(pendingDues.total),
    upcomingRenewals,
    customers: {
      active: custStats.active_count || 0,
      newInPeriod: custStats.new_count || 0,
      discontinued: custStats.discontinued_count || 0,
    },
    periodExpenses: roundMoney(periodExpenses.total),
    estimatedProfitCash: subMoney(periodCollections.total, periodExpenses.paid),
    lowStockAlerts: lowStock,
    supplierDues: roundMoney(supplierDues.total),
    latestAnnouncements,
    marketplace: {
      totalEnquiries: enquiryStats.total_enquiries || 0,
      openEnquiries: enquiryStats.open_enquiries || 0,
      conversions: enquiryStats.converted_count || 0,
      acquisitionFeesPayable: roundMoney(acqFeesPayable.total),
    },
    saasSubscription: saasSub,
  });
});

// --- OWNER MARKETPLACE LISTING MANAGEMENT ---
ownerOpsRouter.get('/marketplace', requireBusinessAccess('marketplace.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const listing = db.prepare('SELECT * FROM marketplace_listings WHERE business_id = ?').get(bizId) as Record<string, unknown> | undefined;
  const biz = db.prepare('SELECT approval_status, rejection_reason, verified_badge, slug, accepted_acquisition_policy_at, address, locality, city, state, pin_code, latitude, longitude FROM businesses WHERE id = ?').get(bizId);
  const policyRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as { value_json: string } | undefined;
  res.json({
    business: biz,
    listing: listing
      ? {
          ...listing,
          highlights: JSON.parse(String(listing.highlights_json || '[]')),
          meal_types: JSON.parse(String(listing.meal_types_json || '[]')),
          dietary_tags: JSON.parse(String(listing.dietary_tags_json || '[]')),
          photos: JSON.parse(String(listing.photos_json || '[]')),
        }
      : null,
    acquisitionPolicy: policyRow ? JSON.parse(policyRow.value_json) : null,
  });
});

ownerOpsRouter.put('/marketplace', requireBusinessAccess('marketplace.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    isPublished: z.boolean().optional(),
    isAcceptingCustomers: z.boolean().optional(),
    headline: z.string().trim().min(3).max(180).optional(),
    highlights: z.array(z.string().max(80)).max(10).optional(),
    mealTypes: z.array(z.enum(['breakfast', 'lunch', 'snacks', 'dinner'])).optional(),
    dietaryTags: z.array(z.enum(['veg', 'non_veg', 'veg_nonveg', 'jain', 'egg'])).optional(),
    serviceTimings: z.string().max(160).optional(),
    trialAvailable: z.boolean().optional(),
    trialPrice: z.number().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid listing update' });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  const minPlan = db
    .prepare('SELECT MIN(price) as min_price FROM meal_plans WHERE business_id = ? AND is_active = 1 AND is_public = 1 AND is_trial = 0')
    .get(bizId) as { min_price: number | null };

  const now = nowIso();
  const review = withTransaction(db, () => {
    const previous = db.prepare('SELECT headline, highlights_json FROM marketplace_listings WHERE business_id = ?').get(bizId);
    const edited = (d.headline !== undefined && d.headline !== previous?.headline) ||
      (d.highlights !== undefined && JSON.stringify(d.highlights) !== previous?.highlights_json);
    const canPublish = d.isPublished && db.prepare(`SELECT 1 FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE b.id = ? AND b.approval_status = 'approved' AND ${listingComplete}`).get(bizId);
    db.prepare(`
    UPDATE marketplace_listings SET
      is_published = COALESCE(?, is_published),
      is_accepting_customers = COALESCE(?, is_accepting_customers),
      headline = COALESCE(?, headline),
      highlights_json = COALESCE(?, highlights_json),
      meal_types_json = COALESCE(?, meal_types_json),
      dietary_tags_json = COALESCE(?, dietary_tags_json),
      service_timings = COALESCE(?, service_timings),
      trial_available = COALESCE(?, trial_available),
      trial_price = COALESCE(?, trial_price),
      starting_price = COALESCE(?, starting_price),
      updated_at = ?
    WHERE business_id = ?
  `).run(
    d.isPublished === undefined ? null : Number(Boolean(canPublish)),
    d.isAcceptingCustomers !== undefined ? (d.isAcceptingCustomers ? 1 : 0) : null,
    d.headline ?? null,
    d.highlights ? JSON.stringify(d.highlights) : null,
    d.mealTypes ? JSON.stringify(d.mealTypes) : null,
    d.dietaryTags ? JSON.stringify(d.dietaryTags) : null,
    d.serviceTimings ?? null,
    d.trialAvailable !== undefined ? (d.trialAvailable ? 1 : 0) : null,
    d.trialPrice !== undefined ? roundMoney(d.trialPrice) : null,
    minPlan.min_price,
    now,
    bizId
    );
    return edited ? requestListingRereview(db, bizId, req.user!.id, now) : null;
  });
  if (review) await notifyListingReview(db, bizId, review, 'Mess listing details changed');
  res.json({ ok: true, reviewRequested: Boolean(review) });
});

ownerOpsRouter.post('/marketplace/photos', requireBusinessAccess('marketplace.manage'), uploadPhoto.single('photo'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Photo file is required' });
    return;
  }
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const row = db.prepare('SELECT photos_json FROM marketplace_listings WHERE business_id = ?').get(bizId) as { photos_json: string };
  const photos: string[] = JSON.parse(row.photos_json || '[]');
  const url = `/uploads/public-media/${path.basename(req.file.path)}`;
  photos.push(url);
  const now = nowIso();
  const review = withTransaction(db, () => {
    db.prepare('UPDATE marketplace_listings SET photos_json = ?, updated_at = ? WHERE business_id = ?').run(JSON.stringify(photos), now, bizId);
    return requestListingRereview(db, bizId, req.user!.id, now);
  });
  if (review) await notifyListingReview(db, bizId, review, 'Mess listing photographs changed');
  res.json({ photoUrl: url, photos, reviewRequested: Boolean(review) });
});

// --- OWNER ENQUIRIES & REFERRAL CONVERSION ---
ownerOpsRouter.get('/enquiries', requireBusinessAccess('marketplace.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT e.*, mp.name as meal_plan_name
      FROM enquiries e
      LEFT JOIN meal_plans mp ON mp.id = e.meal_plan_id
      WHERE e.business_id = ?
      ORDER BY e.id DESC
    `)
    .all(bizId);
  res.json({ enquiries: rows });
});

ownerOpsRouter.put('/enquiries/:enqId/status', requireBusinessAccess('marketplace.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const enqId = Number(req.params.enqId);
  const schema = z.object({
    status: z.enum(['new', 'contacted', 'trial_requested', 'trial_scheduled', 'trial_completed', 'not_converted', 'cancelled', 'disputed']),
    trialScheduledAt: z.string().optional().nullable(),
    ownerNotes: z.string().max(600).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status update' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const enq = db.prepare('SELECT * FROM enquiries WHERE id = ? AND business_id = ?').get(enqId, bizId) as
    | { id: number; customer_user_id: number | null; enquiry_code: string }
    | undefined;
  if (!enq) {
    res.status(404).json({ error: 'Enquiry not found' });
    return;
  }

  db.prepare('UPDATE enquiries SET status = ?, trial_scheduled_at = COALESCE(?, trial_scheduled_at), owner_notes = COALESCE(?, owner_notes), updated_at = ? WHERE id = ?').run(
    d.status,
    d.trialScheduledAt ?? null,
    d.ownerNotes ?? null,
    nowIso(),
    enqId
  );

  if (enq.customer_user_id) {
    await dispatchNotification(db, {
      userId: enq.customer_user_id,
      businessId: bizId,
      type: 'enquiry_updated',
      title: `Enquiry ${enq.enquiry_code} Updated`,
      body: `Status changed to ${d.status.replace('_', ' ').toUpperCase()}.`,
      linkUrl: '/portal',
    });
  }

  res.json({ ok: true });
});

// Convert Enquiry -> Customer + First Payment Verification + Acquisition Fee Attribution
ownerOpsRouter.post('/enquiries/:enqId/convert', requireBusinessAccess('marketplace.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const enqId = Number(req.params.enqId);
  const schema = z.object({
    mealPlanId: z.number().int().positive(),
    branchId: z.number().int().positive().optional(),
    joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(todayIST()),
    firstPaymentAmount: z.number().min(0).default(0),
    paymentMethod: z.enum(['cash', 'upi', 'bank_transfer']).default('upi'),
    transactionRef: z.string().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid conversion payload' });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  const enq = db.prepare('SELECT * FROM enquiries WHERE id = ? AND business_id = ?').get(enqId, bizId) as
    | {
        id: number;
        enquiry_code: string;
        customer_user_id: number | null;
        customer_name: string;
        customer_phone: string;
        customer_email: string | null;
        status: string;
        attribution_expires_at: string;
        is_duplicate: number;
        converted_customer_id: number | null;
        created_at: string;
      }
    | undefined;

  if (!enq) {
    res.status(404).json({ error: 'Enquiry not found' });
    return;
  }
  if (enq.status === 'converted' && enq.converted_customer_id) {
    res.status(409).json({ error: 'Enquiry has already been converted.' });
    return;
  }
  if (db.prepare(`SELECT 1 FROM bookings WHERE business_id = ? AND booking_status IN ('pending','accepted','payment_pending','confirmed','active')
    AND preferred_start_date >= ? AND customer_phone = replace(replace(replace(?, '+91', ''), '-', ''), ' ', '')`)
    .get(bizId, todayIST(), enq.customer_phone)) {
    res.status(409).json({ error: 'This enquiry has an open booking. Use Bookings to manage the conversion.' });
    return;
  }
  if (enq.status === 'cancelled') {
    res.status(400).json({ error: 'Cancelled enquiries cannot be converted.' });
    return;
  }

  const plan = db
    .prepare('SELECT * FROM meal_plans WHERE id = ? AND business_id = ? AND is_active = 1')
    .get(d.mealPlanId, bizId) as { id: number; name: string; duration_days: number; price: number; deposit_amount: number } | undefined;
  if (!plan) {
    res.status(404).json({ error: 'Meal plan not found' });
    return;
  }

  const policyRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as { value_json: string };
  const policy = JSON.parse(policyRow.value_json);
  const now = nowIso();
  const today = todayIST();

  // Check if customer already existed in this business BEFORE this enquiry!
  const existingCustomer = db
    .prepare(`SELECT id, branch_id, created_at FROM customers WHERE business_id = ? AND deleted_at IS NULL
      AND replace(replace(replace(phone, '+91', ''), '-', ''), ' ', '') = replace(replace(replace(?, '+91', ''), '-', ''), ' ', '')`)
    .get(bizId, enq.customer_phone) as { id: number; branch_id: number; created_at: string } | undefined;

  if (existingCustomer && db.prepare(`SELECT 1 FROM bookings bk JOIN customer_subscriptions s ON s.id = bk.subscription_id
      WHERE bk.customer_id = ? AND s.status IN ('active','paused','overdue') AND s.end_date > ? AND s.start_date < ?`)
      .get(existingCustomer.id, d.joiningDate, addDaysISO(d.joiningDate, plan.duration_days))) {
    res.status(409).json({ error: 'This customer already has a booking subscription for these dates' });
    return;
  }
  const isPreExistingCustomer = Boolean(existingCustomer && existingCustomer.created_at < enq.created_at);
  const withinWindow = d.joiningDate <= enq.attribution_expires_at;

  const branchId =
    d.branchId ||
    existingCustomer?.branch_id ||
    (db.prepare('SELECT id FROM branches WHERE business_id = ? ORDER BY is_main DESC, id ASC LIMIT 1').get(bizId) as { id: number }).id;

  const outcome = withTransaction(db, () => {
    let customerId = existingCustomer?.id;
    if (!customerId) {
      const cnt = db.prepare('SELECT COUNT(*) as cnt FROM customers WHERE business_id = ?').get(bizId) as { cnt: number };
      const code = `CUS-${String(cnt.cnt + 1).padStart(4, '0')}`;
      const cInfo = db
        .prepare(`
          INSERT INTO customers (business_id, branch_id, user_id, customer_code, full_name, phone, email, joining_date, status, qr_token, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
        `)
        .run(
          bizId,
          branchId,
          enq.customer_user_id,
          code,
          enq.customer_name,
          enq.customer_phone,
          enq.customer_email,
          d.joiningDate,
          `QR-${generateRandomToken(12)}`,
          now,
          now
        );
      customerId = Number(cInfo.lastInsertRowid);
    }

    const endDate = addDaysISO(d.joiningDate, plan.duration_days);
    const totalAmt = addMoney(plan.price, plan.deposit_amount);
    const subInfo = db
      .prepare(`
        INSERT INTO customer_subscriptions (business_id, branch_id, customer_id, meal_plan_id, status, start_date, end_date, base_price, prorated_amount, deposit_amount, final_amount, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(bizId, branchId, customerId, plan.id, d.joiningDate, endDate, plan.price, plan.price, plan.deposit_amount, totalAmt, req.user!.id, now, now);

    const invCnt = db.prepare('SELECT COUNT(*) as cnt FROM invoices WHERE business_id = ?').get(bizId) as { cnt: number };
    const invNum = `INV-${bizId}-${String(invCnt.cnt + 1).padStart(4, '0')}`;
    const invInfo = db
      .prepare(`
        INSERT INTO invoices (invoice_number, business_id, branch_id, customer_id, customer_subscription_id, billing_period_start, billing_period_end, subtotal, total_amount, paid_amount, balance_due, status, due_date, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'unpaid', ?, ?, ?, ?)
      `)
      .run(invNum, bizId, branchId, customerId, Number(subInfo.lastInsertRowid), d.joiningDate, endDate, totalAmt, totalAmt, totalAmt, addDaysISO(d.joiningDate, 5), req.user!.id, now, now);
    const invoiceId = Number(invInfo.lastInsertRowid);

    db.prepare('INSERT INTO invoice_items (invoice_id, item_type, description, quantity, unit_price, total_price) VALUES (?, ?, ?, 1, ?, ?)').run(
      invoiceId,
      'subscription',
      `${plan.name} (Marketplace Conversion)`,
      plan.price,
      plan.price
    );

    if (d.firstPaymentAmount > 0) {
      applyPaymentToInvoiceAndLedger(db, {
        bizId,
        branchId,
        customerId,
        invoiceId,
        amount: d.firstPaymentAmount,
        paymentMethod: d.paymentMethod,
        verificationStatus: 'recorded_manual',
        isAdvance: false,
        transactionRef: d.transactionRef || null,
        notes: `First payment on conversion of ${enq.enquiry_code}`,
        recordedBy: req.user!.id,
        paidAt: now,
      });
    }

    db.prepare("UPDATE enquiries SET status = 'converted', converted_customer_id = ?, converted_at = ?, updated_at = ? WHERE id = ?").run(
      customerId,
      now,
      now,
      enq.id
    );

    // Determine Acquisition Fee eligibility under active policy
    const terms = acquisitionTerms(policy, today);
    const baseFee = terms.amount;

    let verificationStatus: string = 'pending_verification';
    let finalFee = baseFee;
    if (isPreExistingCustomer) {
      verificationStatus = 'excluded_existing_customer';
      finalFee = 0;
    } else if (enq.is_duplicate) {
      verificationStatus = 'excluded_duplicate';
      finalFee = 0;
    } else if (!withinWindow) {
      verificationStatus = 'excluded_unpaid_cancelled';
      finalFee = 0;
    } else if (!policy.requireFirstPaymentVerification || d.firstPaymentAmount > 0) {
      verificationStatus = 'verified_payable';
    }

    const acquisitionFee = recordAcquisitionFee(db, {
      businessId: bizId, customerId, enquiryId: enq.id, terms, finalFee, verificationStatus, now,
    });

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId,
      action: 'enquiry.converted',
      entityType: 'enquiry',
      entityId: enq.id,
      after: { customerId, verificationStatus, finalFee },
      ipAddress: req.ip,
    });

    return { customerId, invoiceId, acquisitionFee };
  });

  if (enq.customer_user_id) {
    await dispatchNotification(db, {
      userId: enq.customer_user_id,
      businessId: bizId,
      type: 'marketplace_joined',
      title: `Welcome! Your mess membership is active`,
      body: `You have been enrolled in ${plan.name}. View your invoice and daily menu in your customer portal.`,
      linkUrl: '/portal',
    });
  }

  res.status(201).json(outcome);
});

// --- ACQUISITION FEE LEDGER (SEPARATE FROM SAAS SUBSCRIPTION) ---
ownerOpsRouter.get('/acquisition-fees', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const fees = db
    .prepare(`
      SELECT af.*, e.enquiry_code, e.referral_source, e.created_at as enquiry_created_at,
             c.full_name as customer_name, c.customer_code, c.phone as customer_phone
      FROM acquisition_fees af
      LEFT JOIN enquiries e ON e.id = af.enquiry_id
      JOIN customers c ON c.id = af.customer_id
      WHERE af.business_id = ?
      ORDER BY af.id DESC
    `)
    .all(bizId);

  const policyRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as { value_json: string };
  res.json({ fees, activePolicy: JSON.parse(policyRow.value_json) });
});

ownerOpsRouter.post('/acquisition-fees/:feeId/dispute', requireBusinessAccess('billing.view'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const feeId = Number(req.params.feeId);
  const schema = z.object({
    reason: z.string().min(5).max(500),
    evidence: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dispute reason (min 5 chars) is required' });
    return;
  }

  const db = getDb();
  const fee = db.prepare('SELECT * FROM acquisition_fees WHERE id = ? AND business_id = ?').get(feeId, bizId) as
    | { id: number; verification_status: string }
    | undefined;
  if (!fee) {
    res.status(404).json({ error: 'Acquisition fee record not found' });
    return;
  }

  const now = nowIso();
  db.prepare(`
    UPDATE acquisition_fees SET verification_status = 'disputed', dispute_reason = ?, dispute_evidence = ?, updated_at = ? WHERE id = ?
  `).run(parsed.data.reason.trim(), parsed.data.evidence?.trim() || null, now, feeId);

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    action: 'acquisition_fee.disputed',
    entityType: 'acquisition_fee',
    entityId: feeId,
    after: parsed.data,
    reason: parsed.data.reason,
    ipAddress: req.ip,
  });

  res.json({ ok: true, verificationStatus: 'disputed' });
});

ownerOpsRouter.get('/acquisition-fees/statement', requireBusinessAccess('billing.view', { allowWhenSubscriptionExpired: true }), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const format = String(req.query.format || 'csv');
  const db = getDb();
  const biz = db.prepare('SELECT name FROM businesses WHERE id = ?').get(bizId) as { name: string };
  const rows = db
    .prepare(`
      SELECT af.fee_number, af.policy_model, af.billing_month, af.base_amount, af.adjustment_amount, af.final_amount,
             af.verification_status, af.payment_status, c.full_name as customer_name, e.enquiry_code
      FROM acquisition_fees af
      JOIN customers c ON c.id = af.customer_id
      LEFT JOIN enquiries e ON e.id = af.enquiry_id
      WHERE af.business_id = ? ORDER BY af.id DESC
    `)
    .all(bizId) as Array<Record<string, unknown>>;

  if (format === 'pdf') {
    const pdf = await generateFinancialReportPdf({
      title: 'Marketplace Acquisition Fee Statement',
      businessName: biz.name,
      periodLabel: `Generated ${todayIST()}`,
      rows: rows.map((r) => [
        `${r.fee_number} (${r.customer_name} | ${r.enquiry_code || 'Direct'})`,
        `INR ${Number(r.final_amount).toFixed(2)} | ${r.verification_status} | Pay: ${r.payment_status}`,
      ]),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="acquisition-fees-biz-${bizId}.pdf"`);
    res.send(pdf);
    return;
  }

  const csv = toCsv(
    ['Fee Number', 'Enquiry', 'Customer', 'Model', 'Month', 'Base INR', 'Adjustment INR', 'Final INR', 'Verification', 'Payment Status'],
    rows.map((r) => [
      r.fee_number,
      r.enquiry_code,
      r.customer_name,
      r.policy_model,
      r.billing_month,
      r.base_amount,
      r.adjustment_amount,
      r.final_amount,
      r.verification_status,
      r.payment_status,
    ])
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="acquisition-fees-biz-${bizId}.csv"`);
  res.send(csv);
});

// --- SAAS SUBSCRIPTION MANAGEMENT & FULL DATA EXPORT ---
ownerOpsRouter.get('/saas-subscription', requireBusinessAccess(undefined, { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const current = db
    .prepare(`
      SELECT bs.*, sp.code, sp.name, sp.description, sp.monthly_price, sp.annual_price,
             sp.customer_limit, sp.staff_limit, sp.branch_limit, sp.features_json, sp.cancellation_policy
      FROM business_subscriptions bs
      JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE bs.business_id = ? ORDER BY bs.id DESC LIMIT 1
    `)
    .get(bizId);

  const plans = db.prepare('SELECT * FROM saas_plans WHERE is_active = 1 ORDER BY sort_order ASC').all();
  const saasInvoices = db
    .prepare('SELECT * FROM saas_invoices WHERE business_id = ? ORDER BY id DESC')
    .all(bizId);
  const saasPayments = db
    .prepare('SELECT * FROM saas_payments WHERE business_id = ? ORDER BY id DESC')
    .all(bizId);

  const customerCount = (db.prepare("SELECT COUNT(*) as cnt FROM customers WHERE business_id = ? AND deleted_at IS NULL AND status != 'archived'").get(bizId) as { cnt: number }).cnt;
  const staffCount = (db.prepare("SELECT COUNT(*) as cnt FROM business_memberships WHERE business_id = ? AND staff_role != 'owner' AND status = 'active'").get(bizId) as { cnt: number }).cnt;
  const branchCount = (db.prepare('SELECT COUNT(*) as cnt FROM branches WHERE business_id = ? AND is_active = 1').get(bizId) as { cnt: number }).cnt;

  res.json({
    currentSubscription: current,
    usage: { customers: customerCount, staff: staffCount, branches: branchCount },
    availablePlans: plans,
    invoices: saasInvoices,
    payments: saasPayments,
  });
});

ownerOpsRouter.post('/saas-subscription/change', requireBusinessAccess('settings.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    planCode: z.string().min(2),
    billingCycle: z.enum(['monthly', 'annual']).default('monthly'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid planCode and billingCycle are required' });
    return;
  }

  const db = getDb();
  const plan = db.prepare('SELECT * FROM saas_plans WHERE code = ? AND is_active = 1').get(parsed.data.planCode) as
    | { id: number; name: string; monthly_price: number; annual_price: number }
    | undefined;
  if (!plan) {
    res.status(404).json({ error: 'Selected SaaS plan not found' });
    return;
  }

  const price = parsed.data.billingCycle === 'annual' ? plan.annual_price : plan.monthly_price;
  const today = todayIST();
  const periodEnd = addDaysISO(today, parsed.data.billingCycle === 'annual' ? 365 : 30);
  const now = nowIso();

  const result = withTransaction(db, () => {
    db.prepare("UPDATE business_subscriptions SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE business_id = ? AND status IN ('trial','active','grace','overdue')").run(
      now,
      now,
      bizId
    );
    const subInfo = db
      .prepare(`
        INSERT INTO business_subscriptions (business_id, saas_plan_id, billing_cycle, status, price_amount, current_period_start, current_period_end, created_at, updated_at)
        VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)
      `)
      .run(bizId, plan.id, parsed.data.billingCycle, price, today, periodEnd, now, now);
    const subId = Number(subInfo.lastInsertRowid);

    const invNo = `SAAS-${today.replace(/-/g, '')}-${generateRandomToken(2).toUpperCase()}`;
    const invInfo = db
      .prepare(`
        INSERT INTO saas_invoices (invoice_number, business_id, business_subscription_id, invoice_type, period_start, period_end, subtotal, total_amount, paid_amount, status, due_date, notes, created_at, updated_at)
        VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, 0, 'unpaid', ?, ?, ?, ?)
      `)
      .run(invNo, bizId, subId, today, periodEnd, price, price, addDaysISO(today, 5), `${plan.name} (${parsed.data.billingCycle})`, now, now);

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      action: 'saas_subscription.changed',
      entityType: 'business_subscription',
      entityId: subId,
      after: { planCode: parsed.data.planCode, billingCycle: parsed.data.billingCycle, price },
      ipAddress: req.ip,
    });

    return {
      subscription: db.prepare('SELECT * FROM business_subscriptions WHERE id = ?').get(subId),
      invoice: db.prepare('SELECT * FROM saas_invoices WHERE id = ?').get(Number(invInfo.lastInsertRowid)),
    };
  });

  res.status(201).json(result);
});

ownerOpsRouter.post('/saas-subscription/cancel', requireBusinessAccess('settings.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const reason = String(req.body?.reason || 'Requested cancellation');
  const db = getDb();
  const now = nowIso();
  db.prepare(`
    UPDATE business_subscriptions SET cancel_requested_at = ?, cancellation_reason = ?, auto_renew = 0, updated_at = ?
    WHERE business_id = ? AND id = (SELECT id FROM business_subscriptions WHERE business_id = ? ORDER BY id DESC LIMIT 1)
  `).run(now, reason, now, bizId, bizId);

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    action: 'saas_subscription.cancel_requested',
    entityType: 'business_subscription',
    entityId: bizId,
    reason,
    ipAddress: req.ip,
  });
  res.json({ ok: true, message: 'Cancellation request recorded. Financial records and data exports remain accessible.' });
});

// Complete business data export (always accessible even when subscription is expired)
ownerOpsRouter.get('/export-all', requireBusinessAccess('settings.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bizId);
  const branches = db.prepare('SELECT * FROM branches WHERE business_id = ?').all(bizId);
  const customers = db.prepare('SELECT * FROM customers WHERE business_id = ?').all(bizId);
  const mealPlans = db.prepare('SELECT * FROM meal_plans WHERE business_id = ?').all(bizId);
  const invoices = db.prepare('SELECT * FROM invoices WHERE business_id = ?').all(bizId);
  const payments = db.prepare('SELECT * FROM payments WHERE business_id = ?').all(bizId);
  const expenses = db.prepare('SELECT * FROM expenses WHERE business_id = ?').all(bizId);
  const suppliers = db.prepare('SELECT * FROM suppliers WHERE business_id = ?').all(bizId);
  const inventory = db.prepare('SELECT * FROM inventory_items WHERE business_id = ?').all(bizId);
  const enquiries = db.prepare('SELECT * FROM enquiries WHERE business_id = ?').all(bizId);
  const acquisitionFees = db.prepare('SELECT * FROM acquisition_fees WHERE business_id = ?').all(bizId);

  res.setHeader('Content-Disposition', `attachment; filename="business-${bizId}-full-export.json"`);
  res.json({
    exportedAt: nowIso(),
    business,
    branches,
    customers,
    mealPlans,
    invoices,
    payments,
    expenses,
    suppliers,
    inventory,
    enquiries,
    acquisitionFees,
  });
});

// Owner respond to / report reviews
ownerOpsRouter.post('/reviews/:reviewId/respond', requireBusinessAccess('marketplace.manage'), (req, res) => {
  const bizId = Number(req.params.bizId);
  const reviewId = Number(req.params.reviewId);
  const response = String(req.body?.response || '').trim();
  if (response.length < 2) {
    res.status(400).json({ error: 'Response text is required' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE reviews SET owner_response = ?, owner_responded_at = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
    response,
    nowIso(),
    nowIso(),
    reviewId,
    bizId
  );
  res.json({ ok: true });
});

ownerOpsRouter.post('/saas-invoices/:invoiceId/upi', requireBusinessAccess('settings.manage', { allowWhenSubscriptionExpired: true }), (req, res) => {
  const reference = z.string().trim().regex(/^\d{12}$/).safeParse(req.body?.reference);
  if (!reference.success) {
    res.status(400).json({ error: 'Enter the 12-digit UPI transaction reference.' });
    return;
  }
  const db = getDb();
  const error = withTransaction(db, () => {
    const invoice = db.prepare(`SELECT id, business_id, ROUND(total_amount-paid_amount,2) AS balance FROM saas_invoices
      WHERE id=? AND business_id=? AND invoice_type='subscription' AND status IN ('unpaid','overdue','partial')`)
      .get(Number(req.params.invoiceId), Number(req.params.bizId));
    if (!invoice || Number(invoice.balance) <= 0) return 'This invoice has no payable balance.';
    if (db.prepare("SELECT 1 FROM saas_payments WHERE saas_invoice_id=? AND status='pending'").get(invoice.id))
      return 'A reference is already pending for this invoice.';
    if (db.prepare("SELECT 1 FROM saas_payments WHERE reference_no=? AND status IN ('pending','succeeded')").get(reference.data))
      return 'That reference has already been submitted.';
    const now = nowIso();
    db.prepare(`INSERT INTO saas_payments (saas_invoice_id,business_id,amount,payment_method,verification_type,status,
      reference_no,recorded_by,paid_at,created_at) VALUES (?,?,?,'upi','manual_recorded','pending',?,?,?,?)`)
      .run(invoice.id, invoice.business_id, invoice.balance, reference.data, req.user!.id, now, now);
    return null;
  });
  if (error) res.status(409).json({ error });
  else res.status(201).json({ status: 'pending' });
});
