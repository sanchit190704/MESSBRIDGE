import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { nowIso, todayIST } from '../utils/date.js';
import { addMoney, mulMoney, roundMoney } from '../utils/money.js';
import { logAudit } from '../services/audit.js';
import { dispatchNotification } from '../services/notifications.js';
import { toCsv } from '../utils/csv.js';
import { config } from '../config.js';

import { listingComplete, publicListing } from '../services/marketplaceVisibility.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('super_admin'));

// --- SUPER ADMIN FINANCIAL & OPERATIONS DASHBOARD ---
adminRouter.get('/dashboard', (_req, res) => {
  const db = getDb();

  // 1. Software Subscriptions (Strictly Separate from Marketplace Acquisition)
  const bizStats = db
    .prepare(`
      SELECT COUNT(*) as total_businesses,
             SUM(CASE WHEN approval_status = 'approved' THEN 1 ELSE 0 END) as approved_businesses,
             SUM(CASE WHEN approval_status = 'pending' AND EXISTS (SELECT 1 FROM marketplace_listings ml WHERE ml.business_id = businesses.id AND ml.submitted_at IS NOT NULL) THEN 1 ELSE 0 END) as pending_verification,
             SUM(CASE WHEN approval_status = 'rejected' THEN 1 ELSE 0 END) as rejected_businesses,
             (SELECT COUNT(*) FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id WHERE ${publicListing}) as published_listings,
             (SELECT COUNT(*) FROM bookings) as total_bookings,
             SUM(CASE WHEN approval_status = 'suspended' THEN 1 ELSE 0 END) as suspended_accounts
      FROM businesses WHERE deleted_at IS NULL
    `)
    .get() as Record<string, number>;

  const subMetrics = db
    .prepare(`
      SELECT SUM(CASE WHEN bs.status = 'active' THEN 1 ELSE 0 END) as active_paid,
             SUM(CASE WHEN bs.status = 'trial' THEN 1 ELSE 0 END) as trial_count,
             SUM(CASE WHEN bs.status = 'cancelled' THEN 1 ELSE 0 END) as cancelled_count,
             COALESCE(SUM(CASE WHEN bs.status = 'active' AND bs.billing_cycle = 'monthly' THEN bs.price_amount
                               WHEN bs.status = 'active' AND bs.billing_cycle = 'annual' THEN bs.price_amount / 12.0 ELSE 0 END), 0) as mrr
      FROM business_subscriptions bs
      WHERE bs.id IN (SELECT MAX(id) FROM business_subscriptions GROUP BY business_id)
    `)
    .get() as { active_paid: number; trial_count: number; cancelled_count: number; mrr: number };

  const saasSubInvoiceStats = db
    .prepare(`
      SELECT COALESCE(SUM(total_amount), 0) as invoiced_total,
             COALESCE(SUM(paid_amount), 0) as collected_total
      FROM saas_invoices WHERE invoice_type = 'subscription' AND status != 'void'
    `)
    .get() as { invoiced_total: number; collected_total: number };

  const saasPayStats = db
    .prepare(`
      SELECT COALESCE(SUM(CASE WHEN sp.status = 'succeeded' THEN sp.amount ELSE 0 END), 0) as succeeded,
             COALESCE(SUM(CASE WHEN sp.status = 'failed' THEN sp.amount ELSE 0 END), 0) as failed,
             COALESCE(SUM(CASE WHEN sp.status = 'refunded' THEN sp.amount ELSE 0 END), 0) as refunded
      FROM saas_payments sp
      JOIN saas_invoices si ON si.id = sp.saas_invoice_id
      WHERE si.invoice_type = 'subscription'
    `)
    .get() as { succeeded: number; failed: number; refunded: number };

  const revenueByPlan = db
    .prepare(`
      SELECT sp.name as plan_name, sp.code,
             COUNT(bs.id) as subscriber_count,
             COALESCE(SUM(CASE WHEN bs.status = 'active' THEN bs.price_amount ELSE 0 END), 0) as active_billing_value
      FROM saas_plans sp
      LEFT JOIN business_subscriptions bs ON bs.saas_plan_id = sp.id AND bs.id IN (SELECT MAX(id) FROM business_subscriptions GROUP BY business_id)
      GROUP BY sp.id
    `)
    .all();

  // 2. Marketplace Acquisition (Strictly Separate)
  const mktEnquiries = db
    .prepare(`
      SELECT COUNT(*) as total_enquiries,
             SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) as converted_count
      FROM enquiries
    `)
    .get() as { total_enquiries: number; converted_count: number };

  const acqFeeStats = db
    .prepare(`
      SELECT SUM(CASE WHEN verification_status = 'verified_payable' THEN 1 ELSE 0 END) as verified_acquisitions,
             COALESCE(SUM(CASE WHEN verification_status = 'verified_payable' THEN final_amount ELSE 0 END), 0) as fees_accrued,
             COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN final_amount ELSE 0 END), 0) as fees_collected,
             COALESCE(SUM(CASE WHEN verification_status = 'verified_payable' AND payment_status IN ('pending','invoiced') THEN final_amount ELSE 0 END), 0) as fees_pending,
             COALESCE(SUM(CASE WHEN verification_status = 'disputed' THEN final_amount ELSE 0 END), 0) as fees_disputed,
             COALESCE(SUM(CASE WHEN verification_status IN ('reversed','waived') THEN base_amount ELSE 0 END), 0) as fees_reversed
      FROM acquisition_fees
    `)
    .get() as Record<string, number>;

  const performanceByLocality = db
    .prepare(`
      SELECT b.locality, b.city,
             COUNT(DISTINCT e.id) as enquiries,
             SUM(CASE WHEN e.status = 'converted' THEN 1 ELSE 0 END) as conversions
      FROM businesses b
      LEFT JOIN enquiries e ON e.business_id = b.id
      GROUP BY b.locality, b.city
      ORDER BY enquiries DESC LIMIT 10
    `)
    .all();

  // 3. Platform Operations
  const openTickets = (db.prepare("SELECT COUNT(*) as cnt FROM support_tickets WHERE status IN ('open','in_progress')").get() as { cnt: number }).cnt;
  const openComplaints = (db.prepare("SELECT COUNT(*) as cnt FROM complaints WHERE status IN ('open','investigating')").get() as { cnt: number }).cnt;
  const pendingReviews = (db.prepare("SELECT COUNT(*) as cnt FROM reviews WHERE moderation_status IN ('pending','flagged')").get() as { cnt: number }).cnt;

  const mrr = roundMoney(subMetrics.mrr || 0);
  const arr = mulMoney(mrr, 12);
  const convRate = mktEnquiries.total_enquiries > 0 ? Number(((mktEnquiries.converted_count / mktEnquiries.total_enquiries) * 100).toFixed(1)) : 0;

  res.json({
    softwareSubscriptions: {
      totalBusinesses: bizStats.total_businesses || 0,
      activePaidSubscriptions: subMetrics.active_paid || 0,
      trialSubscriptions: subMetrics.trial_count || 0,
      cancelledSubscriptions: subMetrics.cancelled_count || 0,
      mrr,
      arr,
      invoicedTotal: roundMoney(saasSubInvoiceStats.invoiced_total),
      collectedTotal: roundMoney(saasSubInvoiceStats.collected_total),
      failedPayments: roundMoney(saasPayStats.failed),
      refunds: roundMoney(saasPayStats.refunded),
      revenueByPlan,
    },
    marketplaceAcquisition: {
      totalEnquiries: mktEnquiries.total_enquiries || 0,
      verifiedAcquisitions: acqFeeStats.verified_acquisitions || 0,
      conversionRatePercent: convRate,
      feesAccrued: roundMoney(acqFeeStats.fees_accrued || 0),
      feesCollected: roundMoney(acqFeeStats.fees_collected || 0),
      feesPending: roundMoney(acqFeeStats.fees_pending || 0),
      feesDisputed: roundMoney(acqFeeStats.fees_disputed || 0),
      feesReversed: roundMoney(acqFeeStats.fees_reversed || 0),
      performanceByLocality,
    },
    platformOperations: {
      approvedBusinesses: bizStats.approved_businesses || 0,
      rejectedBusinesses: bizStats.rejected_businesses || 0,
      publishedListings: bizStats.published_listings || 0,
      totalBookings: bizStats.total_bookings || 0,
      totalCustomers: Number(db.prepare('SELECT COUNT(*) AS count FROM customers WHERE deleted_at IS NULL').get()?.count || 0),
      platformRevenue: addMoney(saasSubInvoiceStats.collected_total, acqFeeStats.fees_collected),
      pendingVerification: bizStats.pending_verification || 0,
      suspendedAccounts: bizStats.suspended_accounts || 0,
      openSupportTickets: openTickets,
      openComplaints,
      reviewsAwaitingModeration: pendingReviews,
    },
  });
});

// --- BUSINESSES APPROVAL & MANAGEMENT ---
adminRouter.get('/businesses', (_req, res) => {
  const db = getDb();
  const businesses = db
    .prepare(`
      SELECT b.*, u.full_name as owner_name, u.phone as owner_phone, u.email as owner_email,
             bs.status as subscription_status, sp.name as plan_name,
             ml.is_published, ml.submitted_at, ml.featured_rank, ml.views_count,
             (SELECT COUNT(*) FROM customers c WHERE c.business_id = b.id AND c.deleted_at IS NULL) as customer_count
      FROM businesses b
      JOIN users u ON u.id = b.owner_user_id
      LEFT JOIN business_subscriptions bs ON bs.id = (SELECT id FROM business_subscriptions WHERE business_id = b.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      LEFT JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE b.deleted_at IS NULL
      ORDER BY CASE b.approval_status WHEN 'pending' THEN 0 ELSE 1 END, b.id DESC
    `)
    .all();

  const docs = db.prepare('SELECT id, business_id, doc_type, file_name, status, created_at FROM business_documents').all();
  res.json({ businesses, documents: docs });
});

adminRouter.post('/businesses/:bizId/status', async (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    approvalStatus: z.enum(['approved', 'rejected', 'suspended', 'deactivated', 'pending']),
    verifiedBadge: z.boolean().optional(),
    featuredRank: z.number().int().min(0).max(100).optional(),
    reason: z.string().trim().max(400).optional(),
    requestChanges: z.literal(true).optional(),
  }).refine((data) => !data.requestChanges || data.approvalStatus === 'rejected');
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status change' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const biz = db.prepare('SELECT * FROM businesses WHERE id = ? AND deleted_at IS NULL').get(bizId) as
    | { id: number; owner_user_id: number; name: string; approval_status: string }
    | undefined;
  if (!biz) {
    res.status(404).json({ error: 'Business not found' });
    return;
  }

  if ((['rejected', 'suspended'].includes(d.approvalStatus) || d.requestChanges) && !d.reason) {
    res.status(400).json({ error: 'A reason is required' });
    return;
  }
  const publish = d.approvalStatus === 'approved' && biz.approval_status !== 'approved';
  if (publish && !db.prepare(`SELECT 1 FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE b.id = ? AND ${listingComplete} AND (b.approval_status = 'pending' AND ml.submitted_at IS NOT NULL OR b.approval_status IN ('suspended','deactivated'))`).get(bizId)) {
    res.status(409).json({ error: 'The owner must complete and submit the listing before approval' });
    return;
  }
  const now = nowIso();
  withTransaction(db, () => {
    db.prepare(`
      UPDATE businesses SET
        approval_status = ?,
        verified_badge = COALESCE(?, verified_badge),
        rejection_reason = ?,
        updated_at = ?
      WHERE id = ?
    `).run(d.approvalStatus, d.verifiedBadge !== undefined ? (d.verifiedBadge ? 1 : 0) : null, d.reason ?? null, now, bizId);

    if (publish || d.approvalStatus !== 'approved') {
      db.prepare('UPDATE marketplace_listings SET is_published = ?, updated_at = ? WHERE business_id = ?').run(Number(publish), now, bizId);
    }
    if (d.featuredRank !== undefined) {
      db.prepare('UPDATE marketplace_listings SET featured_rank = ?, updated_at = ? WHERE business_id = ?').run(
        d.featuredRank,
        now,
        bizId
      );
    }

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      action: d.requestChanges ? 'admin.business_changes_requested' : `admin.business_${d.approvalStatus}`,
      entityType: 'business',
      entityId: bizId,
      before: { approval_status: biz.approval_status },
      after: d,
      reason: d.reason ?? null,
      ipAddress: req.ip,
    });
  });

  await dispatchNotification(db, {
    userId: biz.owner_user_id,
    businessId: bizId,
    type: 'business_status_changed',
    title: d.requestChanges ? 'Listing changes requested' : `${biz.name} Status: ${d.approvalStatus.toUpperCase()}`,
    body: d.reason ? `Reason: ${d.reason}` : `Your business verification status is now ${d.approvalStatus}.`,
    linkUrl: '/app',
  });

  res.json({ ok: true, approvalStatus: d.approvalStatus });
});

adminRouter.get('/businesses/:bizId/details', (req, res) => {
  const db = getDb();
  const id = Number(req.params.bizId);
  const business = db.prepare(`SELECT b.*, u.full_name AS owner_name, u.email AS owner_email, u.phone AS owner_phone,
    ml.submitted_at, ml.is_published, ml.headline, ml.photos_json, ml.highlights_json, ml.service_timings
    FROM businesses b JOIN users u ON u.id = b.owner_user_id
    LEFT JOIN marketplace_listings ml ON ml.business_id = b.id WHERE b.id = ? AND b.deleted_at IS NULL`).get(id);
  if (!business) {
    res.status(404).json({ error: 'Business not found' });
    return;
  }
  res.json({
    business,
    plans: db.prepare('SELECT * FROM meal_plans WHERE business_id = ? ORDER BY id').all(id),
    documents: db.prepare('SELECT id, doc_type, file_name, status, created_at FROM business_documents WHERE business_id = ?').all(id),
    decisions: db.prepare(`SELECT a.action, a.before_json, a.after_json, a.reason, a.created_at, u.full_name AS admin_name
      FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
      WHERE a.business_id = ? AND a.action LIKE 'admin.business_%' ORDER BY a.id DESC`).all(id),
  });
});

adminRouter.get('/documents/:docId/download', (req, res) => {
  const db = getDb();
  const doc = db
    .prepare('SELECT file_name, storage_path, mime_type FROM business_documents WHERE id = ?')
    .get(Number(req.params.docId)) as { file_name: string; storage_path: string; mime_type: string } | undefined;
  if (!doc || !fs.existsSync(doc.storage_path)) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  const safeName = path.basename(doc.file_name).replace(/["\r\n\\]/g, '_');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  fs.createReadStream(doc.storage_path).pipe(res);
});

// --- SAAS PLANS CONFIGURATOR ---
adminRouter.get('/plans', (_req, res) => {
  const db = getDb();
  const plans = db.prepare('SELECT * FROM saas_plans ORDER BY sort_order ASC, id ASC').all();
  res.json({ plans });
});

adminRouter.post('/plans', (req, res) => {
  const schema = z.object({
    code: z.string().min(2).max(40),
    name: z.string().min(2).max(80),
    description: z.string().min(3).max(400),
    monthlyPrice: z.number().min(0),
    annualPrice: z.number().min(0),
    customerLimit: z.number().int().min(1),
    staffLimit: z.number().int().min(1),
    branchLimit: z.number().int().min(1),
    trialDays: z.number().int().min(0).default(14),
    gracePeriodDays: z.number().int().min(0).default(7),
    features: z.array(z.string()).default([]),
    cancellationPolicy: z.string().default('Cancel anytime before next billing cycle.'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid plan data' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const now = nowIso();
  try {
    const info = db
      .prepare(`
        INSERT INTO saas_plans (code, name, description, monthly_price, annual_price, customer_limit, staff_limit, branch_limit, trial_days, grace_period_days, features_json, cancellation_policy, is_active, sort_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 10, ?, ?)
      `)
      .run(
        d.code.trim().toLowerCase(),
        d.name.trim(),
        d.description.trim(),
        roundMoney(d.monthlyPrice),
        roundMoney(d.annualPrice),
        d.customerLimit,
        d.staffLimit,
        d.branchLimit,
        d.trialDays,
        d.gracePeriodDays,
        JSON.stringify(d.features),
        d.cancellationPolicy,
        now,
        now
      );
    res.status(201).json({ plan: db.prepare('SELECT * FROM saas_plans WHERE id = ?').get(Number(info.lastInsertRowid)) });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

adminRouter.put('/plans/:planId', (req, res) => {
  const planId = Number(req.params.planId);
  const db = getDb();
  const existing = db.prepare('SELECT * FROM saas_plans WHERE id = ?').get(planId);
  if (!existing) {
    res.status(404).json({ error: 'Plan not found' });
    return;
  }
  const b = req.body || {};
  db.prepare(`
    UPDATE saas_plans SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      monthly_price = COALESCE(?, monthly_price),
      annual_price = COALESCE(?, annual_price),
      customer_limit = COALESCE(?, customer_limit),
      staff_limit = COALESCE(?, staff_limit),
      branch_limit = COALESCE(?, branch_limit),
      trial_days = COALESCE(?, trial_days),
      grace_period_days = COALESCE(?, grace_period_days),
      is_active = COALESCE(?, is_active),
      updated_at = ?
    WHERE id = ?
  `).run(
    b.name ?? null,
    b.description ?? null,
    b.monthlyPrice !== undefined ? roundMoney(Number(b.monthlyPrice)) : null,
    b.annualPrice !== undefined ? roundMoney(Number(b.annualPrice)) : null,
    b.customerLimit !== undefined ? Number(b.customerLimit) : null,
    b.staffLimit !== undefined ? Number(b.staffLimit) : null,
    b.branchLimit !== undefined ? Number(b.branchLimit) : null,
    b.trialDays !== undefined ? Number(b.trialDays) : null,
    b.gracePeriodDays !== undefined ? Number(b.gracePeriodDays) : null,
    b.isActive !== undefined ? (b.isActive ? 1 : 0) : null,
    nowIso(),
    planId
  );
  logAudit(db, {
    actorUserId: req.user!.id,
    action: 'admin.saas_plan_updated',
    entityType: 'saas_plan',
    entityId: planId,
    before: existing,
    after: b,
    ipAddress: req.ip,
  });
  res.json({ plan: db.prepare('SELECT * FROM saas_plans WHERE id = ?').get(planId) });
});

// --- ACQUISITION FEE POLICY & LEDGER ---
adminRouter.get('/acquisition-policy', (_req, res) => {
  const db = getDb();
  const row = db.prepare("SELECT value_json, updated_at FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as {
    value_json: string;
    updated_at: string;
  };
  res.json({ policy: JSON.parse(row.value_json), updatedAt: row.updated_at });
});

adminRouter.put('/acquisition-policy', (req, res) => {
  const schema = z.object({
    activeModel: z.enum(['one_time_100', 'monthly_active_20']),
    oneTimeFeeInr: z.number().min(0),
    monthlyActivePerCustomerInr: z.number().min(0),
    attributionWindowDays: z.number().int().min(1).max(90),
    requireFirstPaymentVerification: z.boolean(),
    disputeWindowDays: z.number().int().min(1).max(60),
    disclosureText: z.string().min(10).max(1000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid policy settings' });
    return;
  }
  const db = getDb();
  const prev = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as { value_json: string };
  db.prepare("UPDATE platform_settings SET value_json = ?, updated_by = ?, updated_at = ? WHERE key = 'acquisition_fee_policy'").run(
    JSON.stringify(parsed.data),
    req.user!.id,
    nowIso()
  );
  logAudit(db, {
    actorUserId: req.user!.id,
    action: 'admin.acquisition_policy_updated',
    entityType: 'platform_setting',
    entityId: 'acquisition_fee_policy',
    before: JSON.parse(prev.value_json),
    after: parsed.data,
    ipAddress: req.ip,
  });
  res.json({ policy: parsed.data });
});

adminRouter.get('/acquisition-fees', (_req, res) => {
  const db = getDb();
  const fees = db
    .prepare(`
      SELECT af.*, b.name as business_name, c.full_name as customer_name, c.phone as customer_phone, e.enquiry_code
      FROM acquisition_fees af
      JOIN businesses b ON b.id = af.business_id
      JOIN customers c ON c.id = af.customer_id
      LEFT JOIN enquiries e ON e.id = af.enquiry_id
      ORDER BY CASE af.verification_status WHEN 'disputed' THEN 0 ELSE 1 END, af.id DESC
    `)
    .all();
  res.json({ fees });
});

adminRouter.post('/acquisition-fees/:feeId/resolve', (req, res) => {
  const feeId = Number(req.params.feeId);
  const schema = z.object({
    verificationStatus: z.enum(['verified_payable', 'reversed', 'waived', 'excluded_existing_customer', 'excluded_duplicate']),
    adjustmentAmount: z.number().default(0),
    reason: z.string().min(5).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid verificationStatus and mandatory reason (min 5 chars) are required' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const fee = db.prepare('SELECT * FROM acquisition_fees WHERE id = ?').get(feeId) as
    | { id: number; business_id: number; base_amount: number; verification_status: string }
    | undefined;
  if (!fee) {
    res.status(404).json({ error: 'Acquisition fee not found' });
    return;
  }

  const finalAmount =
    d.verificationStatus === 'verified_payable' ? Math.max(0, addMoney(fee.base_amount, d.adjustmentAmount)) : 0;
  const paymentStatus = d.verificationStatus === 'reversed' || d.verificationStatus === 'waived' ? 'reversed' : 'pending';
  const now = nowIso();

  db.prepare(`
    UPDATE acquisition_fees SET
      verification_status = ?, adjustment_amount = ?, final_amount = ?, payment_status = ?,
      admin_resolution_notes = ?, resolved_by = ?, resolved_at = ?, updated_at = ?
    WHERE id = ?
  `).run(d.verificationStatus, roundMoney(d.adjustmentAmount), finalAmount, paymentStatus, d.reason.trim(), req.user!.id, now, now, feeId);

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: fee.business_id,
    action: 'admin.acquisition_fee_resolved',
    entityType: 'acquisition_fee',
    entityId: feeId,
    before: fee,
    after: { ...d, finalAmount },
    reason: d.reason.trim(),
    ipAddress: req.ip,
  });

  res.json({ ok: true, finalAmount });
});

// --- MODERATION, COMPLAINTS, USERS, ANNOUNCEMENTS, LOGS, PRIVACY, BACKUP ---
adminRouter.get('/moderation', (_req, res) => {
  const db = getDb();
  const reviews = db
    .prepare(`
      SELECT r.*, b.name as business_name, u.full_name as reviewer_name
      FROM reviews r
      JOIN businesses b ON b.id = r.business_id
      JOIN users u ON u.id = r.user_id
      ORDER BY CASE r.moderation_status WHEN 'flagged' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, r.id DESC
    `)
    .all();

  const complaints = db
    .prepare(`
      SELECT c.*, b.name as business_name, u.full_name as reporter_name
      FROM complaints c
      JOIN businesses b ON b.id = c.business_id
      LEFT JOIN users u ON u.id = c.user_id
      ORDER BY CASE c.status WHEN 'open' THEN 0 ELSE 1 END, c.id DESC
    `)
    .all();

  res.json({ reviews, complaints });
});

adminRouter.post('/reviews/:reviewId/moderate', (req, res) => {
  const status = ['approved', 'rejected', 'flagged'].includes(String(req.body?.status)) ? String(req.body.status) : 'approved';
  const db = getDb();
  db.prepare('UPDATE reviews SET moderation_status = ?, moderated_by = ?, moderated_at = ?, updated_at = ? WHERE id = ?').run(
    status,
    req.user!.id,
    nowIso(),
    nowIso(),
    Number(req.params.reviewId)
  );
  res.json({ ok: true });
});

adminRouter.post('/complaints/:complaintId/resolve', (req, res) => {
  const status = ['investigating', 'resolved', 'dismissed'].includes(String(req.body?.status)) ? String(req.body.status) : 'resolved';
  const notes = String(req.body?.resolutionNotes || '');
  const db = getDb();
  db.prepare('UPDATE complaints SET status = ?, resolution_notes = ?, resolved_by = ?, resolved_at = ?, updated_at = ? WHERE id = ?').run(
    status,
    notes || null,
    req.user!.id,
    nowIso(),
    nowIso(),
    Number(req.params.complaintId)
  );
  res.json({ ok: true });
});

adminRouter.get('/users', (_req, res) => {
  const db = getDb();
  const users = db
    .prepare('SELECT id, full_name, email, phone, role, status, last_login_at, created_at FROM users WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 200')
    .all();
  res.json({ users });
});

adminRouter.post('/users/:userId/status', (req, res) => {
  const status = ['active', 'suspended'].includes(String(req.body?.status)) ? String(req.body.status) : 'active';
  const uid = Number(req.params.userId);
  if (uid === req.user!.id) {
    res.status(400).json({ error: 'Cannot suspend yourself' });
    return;
  }
  const db = getDb();
  db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), uid);
  logAudit(db, {
    actorUserId: req.user!.id,
    action: `admin.user_${status}`,
    entityType: 'user',
    entityId: uid,
    ipAddress: req.ip,
  });
  res.json({ ok: true });
});

adminRouter.get('/announcements', (_req, res) => {
  const db = getDb();
  res.json({ announcements: db.prepare('SELECT * FROM system_announcements ORDER BY id DESC').all() });
});

adminRouter.post('/announcements', (req, res) => {
  const schema = z.object({
    title: z.string().min(3).max(160),
    message: z.string().min(3).max(1000),
    targetRole: z.enum(['all', 'owner', 'staff', 'customer']).default('all'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid announcement' });
    return;
  }
  const db = getDb();
  const info = db
    .prepare('INSERT INTO system_announcements (title, message, target_role, is_active, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)')
    .run(parsed.data.title.trim(), parsed.data.message.trim(), parsed.data.targetRole, req.user!.id, nowIso());
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

adminRouter.get('/audit-logs', (_req, res) => {
  const db = getDb();
  const auditLogs = db
    .prepare(`
      SELECT a.*, u.full_name as actor_name
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.actor_user_id
      ORDER BY a.id DESC LIMIT 150
    `)
    .all();
  const securityEvents = db.prepare('SELECT * FROM security_events ORDER BY id DESC LIMIT 100').all();
  const privacyRequests = db
    .prepare(`
      SELECT pr.*, u.full_name as user_name, u.email, u.phone
      FROM privacy_requests pr
      JOIN users u ON u.id = pr.user_id
      ORDER BY pr.id DESC
    `)
    .all();
  res.json({ auditLogs, securityEvents, privacyRequests });
});

adminRouter.post('/privacy-requests/:reqId/handle', (req, res) => {
  const status = ['processing', 'completed', 'rejected'].includes(String(req.body?.status)) ? String(req.body.status) : 'completed';
  const db = getDb();
  db.prepare('UPDATE privacy_requests SET status = ?, handled_by = ?, handled_at = ? WHERE id = ?').run(
    status,
    req.user!.id,
    nowIso(),
    Number(req.params.reqId)
  );
  res.json({ ok: true });
});

adminRouter.get('/reports/export', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT b.id, b.name, b.locality, b.city, b.approval_status, sp.name as saas_plan, bs.status as sub_status,
             COALESCE((SELECT SUM(final_amount) FROM acquisition_fees af WHERE af.business_id = b.id AND af.verification_status = 'verified_payable'), 0) as acq_fees_payable
      FROM businesses b
      LEFT JOIN business_subscriptions bs ON bs.id = (SELECT id FROM business_subscriptions WHERE business_id = b.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE b.deleted_at IS NULL
      ORDER BY b.id ASC
    `)
    .all() as Array<Record<string, unknown>>;

  const csv = toCsv(
    ['Business ID', 'Name', 'Locality', 'City', 'Approval', 'SaaS Plan', 'Sub Status', 'Acquisition Fees INR'],
    rows.map((r) => [r.id, r.name, r.locality, r.city, r.approval_status, r.saas_plan, r.sub_status, r.acq_fees_payable])
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="platform-report-${todayIST()}.csv"`);
  res.send(csv);
});

adminRouter.post('/backup', (_req, res) => {
  const db = getDb();
  fs.mkdirSync(config.backupDir, { recursive: true });
  const fileName = `messbridge-backup-${Date.now()}.sqlite`;
  const destPath = path.join(config.backupDir, fileName);
  db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`);
  res.json({ ok: true, fileName, createdAt: nowIso() });
});

adminRouter.get('/subscription-payments/pending', (_req, res) => {
  const payments = getDb().prepare(`SELECT p.id,p.reference_no,p.amount,b.name AS business,i.invoice_number
    FROM saas_payments p JOIN businesses b ON b.id=p.business_id JOIN saas_invoices i ON i.id=p.saas_invoice_id
    WHERE p.status='pending' AND p.payment_method='upi' AND i.invoice_type='subscription' ORDER BY p.id`).all();
  res.json({ payments });
});

adminRouter.post('/subscription-payments/:id/review', (req, res) => {
  const decision = z.enum(['confirm','reject']).safeParse(req.body?.decision);
  if (!decision.success) { res.status(400).json({ error: 'Choose a review decision.' }); return; }
  const db = getDb();
  const error = withTransaction(db, () => {
    const payment = db.prepare(`SELECT p.* FROM saas_payments p JOIN saas_invoices i ON i.id=p.saas_invoice_id
      AND i.business_id=p.business_id WHERE p.id=? AND p.status='pending' AND p.payment_method='upi' AND i.invoice_type='subscription'`).get(Number(req.params.id));
    if (!payment) return 'This payment is no longer awaiting review.';
    const confirmed = decision.data === 'confirm';
    if (confirmed) {
      const result = db.prepare(`UPDATE saas_invoices SET paid_amount=total_amount,status='paid',updated_at=?
        WHERE id=? AND status IN ('unpaid','overdue','partial') AND ROUND(total_amount-paid_amount,2)=?`)
        .run(nowIso(), payment.saas_invoice_id, payment.amount);
      if (!result.changes) return 'Invoice balance changed. Reconcile the transfer before confirming.';
    }
    db.prepare('UPDATE saas_payments SET status=? WHERE id=?').run(confirmed ? 'succeeded' : 'failed', payment.id);
    logAudit(db, { actorUserId:req.user!.id, businessId:Number(payment.business_id), action:'subscription_payment.' + decision.data,
      entityType:'saas_payment', entityId:Number(payment.id), after:{ amount:Number(payment.amount) }, ipAddress:req.ip });
    return null;
  });
  if (error) res.status(409).json({ error });
  else res.json({ ok:true });
});
