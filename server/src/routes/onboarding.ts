import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import {
  requireAuth,
  requireBusinessAccess,
  requireRole,
} from '../middleware/auth.js';
import { ROLE_PERMISSION_PRESETS } from '../db/seed.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { listingComplete } from '../services/marketplaceVisibility.js';
import { notifyListingReview, requestListingRereview } from '../services/listingReview.js';
import { logAudit } from '../services/audit.js';
import { createUploader } from '../utils/uploads.js';

export const onboardingRouter = Router();
const uploadPrivateDoc = createUploader('private-docs', true);
const uploadLogo = createUploader('public-media', false);

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

const registerBusinessSchema = z.object({
  name: z.string().min(3).max(120),
  category: z.enum(['mess', 'hostel_mess', 'pg_mess', 'tiffin', 'canteen']),
  description: z.string().max(1500).default(''),
  phone: z.string().min(10).max(15),
  email: z.string().email(),
  address: z.string().min(5).max(300),
  locality: z.string().min(2).max(100),
  city: z.string().min(2).max(80).default('Nagpur'),
  state: z.string().min(2).max(80).default('Maharashtra'),
  pinCode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code'),
  serviceArea: z.string().max(300).default(''),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  operatingHours: z.record(z.string()).default({ lunch: '12:00-14:30', dinner: '19:30-22:00' }),
  planCode: z.string().default('business'),
  acceptTerms: z.literal(true),
  acceptAcquisitionPolicy: z.literal(true),
});

onboardingRouter.post('/register', requireAuth, requireRole('owner', 'super_admin'), (req, res) => {
  const parsed = registerBusinessSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid business registration data' });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  // Prevent duplicate business registration by same name+locality or phone+name
  const dup = db
    .prepare(
      `SELECT id FROM businesses WHERE deleted_at IS NULL AND (
        (LOWER(name) = LOWER(?) AND LOWER(locality) = LOWER(?) AND LOWER(city) = LOWER(?))
        OR (phone = ? AND LOWER(name) = LOWER(?))
      )`
    )
    .get(d.name.trim(), d.locality.trim(), d.city.trim(), d.phone.trim(), d.name.trim()) as { id: number } | undefined;

  if (dup) {
    res.status(409).json({ error: 'A business with this name and locality/phone is already registered.' });
    return;
  }

  const plan = db
    .prepare('SELECT id, monthly_price, trial_days FROM saas_plans WHERE code = ? AND is_active = 1')
    .get(d.planCode) as { id: number; monthly_price: number; trial_days: number } | undefined;

  if (!plan) {
    res.status(400).json({ error: 'Selected SaaS subscription plan is invalid or inactive' });
    return;
  }

  const now = nowIso();
  const today = todayIST();
  const trialEnd = addDaysISO(today, plan.trial_days || 14);
  const baseSlug = slugify(`${d.name}-${d.locality}`);
  let slug = baseSlug || `mess-${Date.now()}`;
  const slugExists = db.prepare('SELECT id FROM businesses WHERE slug = ?').get(slug);
  if (slugExists) {
    slug = `${baseSlug}-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  const result = withTransaction(db, () => {
    const bizInfo = db
      .prepare(`
        INSERT INTO businesses (
          owner_user_id, name, slug, category, description, phone, email, address, locality, city, state, pin_code,
          latitude, longitude, service_area, operating_hours_json, approval_status, verified_badge,
          accepted_acquisition_policy_at, onboarding_completed, onboarding_step, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, 0, 2, ?, ?)
      `)
      .run(
        req.user!.id,
        d.name.trim(),
        slug,
        d.category,
        d.description.trim(),
        d.phone.trim(),
        d.email.trim().toLowerCase(),
        d.address.trim(),
        d.locality.trim(),
        d.city.trim(),
        d.state.trim(),
        d.pinCode.trim(),
        d.latitude ?? null,
        d.longitude ?? null,
        d.serviceArea.trim() || d.locality.trim(),
        JSON.stringify(d.operatingHours),
        now,
        now,
        now
      );
    const bizId = Number(bizInfo.lastInsertRowid);

    // Main Branch
    const branchCode = `${d.locality.slice(0, 4).toUpperCase().replace(/[^A-Z]/g, 'M')}-01`;
    const branchInfo = db
      .prepare(`
        INSERT INTO branches (business_id, name, code, phone, address, locality, city, pin_code, is_main, is_active, created_at, updated_at)
        VALUES (?, 'Main Branch', ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
      `)
      .run(bizId, branchCode, d.phone.trim(), d.address.trim(), d.locality.trim(), d.city.trim(), d.pinCode.trim(), now, now);
    const branchId = Number(branchInfo.lastInsertRowid);

    // Owner membership
    db.prepare(`
      INSERT INTO business_memberships (business_id, branch_id, user_id, staff_role, permissions_json, status, created_at, updated_at)
      VALUES (?, NULL, ?, 'owner', ?, 'active', ?, ?)
    `).run(bizId, req.user!.id, JSON.stringify(ROLE_PERMISSION_PRESETS.owner), now, now);

    // Trial SaaS subscription
    db.prepare(`
      INSERT INTO business_subscriptions (business_id, saas_plan_id, billing_cycle, status, price_amount, trial_ends_at, current_period_start, current_period_end, created_at, updated_at)
      VALUES (?, ?, 'monthly', 'trial', ?, ?, ?, ?, ?, ?)
    `).run(bizId, plan.id, plan.monthly_price, trialEnd, today, trialEnd, now, now);

    // Draft marketplace listing
    db.prepare(`
      INSERT INTO marketplace_listings (business_id, is_published, is_accepting_customers, headline, meal_types_json, dietary_tags_json, updated_at)
      VALUES (?, 0, 1, ?, ?, ?, ?)
    `).run(bizId, `${d.name.trim()} - ${d.locality.trim()}`, JSON.stringify(['lunch', 'dinner']), JSON.stringify(['veg']), now);

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      branchId,
      action: 'business.registered',
      entityType: 'business',
      entityId: bizId,
      after: { name: d.name, category: d.category, locality: d.locality, approval_status: 'pending' },
      ipAddress: req.ip,
    });

    return { bizId, branchId, slug };
  });

  res.status(201).json({
    id: result.bizId,
    branchId: result.branchId,
    slug: result.slug,
    approvalStatus: 'pending',
    message: 'Business registered. Complete guided setup to submit your listing for review.',
  });
});

onboardingRouter.post('/:bizId/marketplace/submit', requireBusinessAccess('marketplace.manage'), async (req, res) => {
  const db = getDb();
  const id = Number(req.params.bizId);
  const now = nowIso();
  const submission = withTransaction(db, () => {
    const listing = db.prepare(`SELECT b.name, b.approval_status, ml.submitted_at FROM businesses b
      JOIN marketplace_listings ml ON ml.business_id = b.id WHERE b.id = ? AND ${listingComplete}`).get(id);
    if (!listing || !['pending', 'rejected'].includes(String(listing.approval_status))) return null;
    if (listing.approval_status === 'pending' && listing.submitted_at) return { approval_status: listing.approval_status, name: listing.name, notify: false };
    db.prepare("UPDATE businesses SET approval_status = 'pending', rejection_reason = NULL, updated_at = ? WHERE id = ?").run(now, id);
    db.prepare('UPDATE marketplace_listings SET is_published = 0, submitted_at = ?, updated_at = ? WHERE business_id = ?').run(now, now, id);
    logAudit(db, { actorUserId: req.user!.id, businessId: id, entityType: 'business', entityId: id,
      action: 'business.listing_submitted', before: { approval_status: listing.approval_status }, after: { approval_status: 'pending' } });
    return { approval_status: listing.approval_status, name: listing.name, notify: true };
  });
  if (!submission) {
    res.status(409).json({ error: 'Complete onboarding and the listing before submitting a pending or rejected mess' });
    return;
  }
  if (submission.notify) {
    await notifyListingReview(db, id, String(submission.name),
      submission.approval_status === 'rejected' ? 'Mess listing resubmitted' : 'New mess listing submitted');
  }
  res.json({ ok: true });
});

onboardingRouter.get('/:bizId/profile', requireBusinessAccess(undefined, { allowWhenSubscriptionExpired: true }), (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  const biz = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bizId) as Record<string, unknown> | undefined;
  const branches = db.prepare('SELECT * FROM branches WHERE business_id = ? ORDER BY is_main DESC, id ASC').all(bizId);
  const docs = db
    .prepare('SELECT id, doc_type, file_name, mime_type, status, created_at FROM business_documents WHERE business_id = ? ORDER BY id DESC')
    .all(bizId);
  res.json({ business: biz, branches, documents: docs });
});

onboardingRouter.put('/:bizId/settings', requireBusinessAccess('settings.manage'), async (req, res) => {
  const bizId = Number(req.params.bizId);
  const schema = z.object({
    name: z.string().min(3).max(120).optional(),
    description: z.string().max(1500).optional(),
    phone: z.string().min(10).max(15).optional(),
    email: z.string().email().optional(),
    address: z.string().trim().min(5).max(300).optional(),
    locality: z.string().trim().min(2).max(100).optional(),
    city: z.string().trim().min(2).max(80).optional(),
    state: z.string().trim().min(2).max(80).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    pinCode: z.string().regex(/^\d{6}$/).optional(),
    serviceArea: z.string().max(300).optional(),
    operatingHours: z.record(z.string()).optional(),
    billingCycleDay: z.number().int().min(1).max(28).optional(),
    defaultDueDays: z.number().int().min(1).max(30).optional(),
    prorationEnabled: z.boolean().optional(),
    attendanceRules: z
      .object({
        allowSelfCheckIn: z.boolean(),
        allowLateMinutes: z.number().int().min(0).max(240),
        cancellationCutoffMinutes: z.number().int().min(0).max(1440),
      })
      .optional(),
    cancellationPolicy: z.string().max(1000).optional(),
    onboardingStep: z.number().int().min(1).max(7).optional(),
    onboardingCompleted: z.boolean().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
    return;
  }

  const db = getDb();
  const d = parsed.data;
  const before = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bizId) as Record<string, unknown>;
  const now = nowIso();

  const changedIdentity = Object.entries({
    name: d.name, address: d.address, locality: d.locality, city: d.city, state: d.state, pin_code: d.pinCode,
    latitude: d.latitude, longitude: d.longitude,
  }).some(([key, value]) => value !== undefined && value !== before[key]);

  const review = withTransaction(db, () => {
    db.prepare(`
    UPDATE businesses SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      address = COALESCE(?, address),
      locality = COALESCE(?, locality),
      city = COALESCE(?, city),
      state = COALESCE(?, state),
      latitude = CASE WHEN ? THEN ? ELSE latitude END,
      longitude = CASE WHEN ? THEN ? ELSE longitude END,
      pin_code = COALESCE(?, pin_code),
      service_area = COALESCE(?, service_area),
      operating_hours_json = COALESCE(?, operating_hours_json),
      billing_cycle_day = COALESCE(?, billing_cycle_day),
      default_due_days = COALESCE(?, default_due_days),
      proration_enabled = COALESCE(?, proration_enabled),
      attendance_rules_json = COALESCE(?, attendance_rules_json),
      cancellation_policy = COALESCE(?, cancellation_policy),
      onboarding_step = COALESCE(?, onboarding_step),
      onboarding_completed = COALESCE(?, onboarding_completed),
      updated_at = ?
    WHERE id = ?
  `).run(
    d.name ?? null,
    d.description ?? null,
    d.phone ?? null,
    d.email ?? null,
    d.address ?? null,
    d.locality ?? null,
    d.city ?? null,
    d.state ?? null,
    Number(d.latitude !== undefined), d.latitude ?? null,
    Number(d.longitude !== undefined), d.longitude ?? null,
    d.pinCode ?? null,
    d.serviceArea ?? null,
    d.operatingHours ? JSON.stringify(d.operatingHours) : null,
    d.billingCycleDay ?? null,
    d.defaultDueDays ?? null,
    d.prorationEnabled !== undefined ? (d.prorationEnabled ? 1 : 0) : null,
    d.attendanceRules ? JSON.stringify(d.attendanceRules) : null,
    d.cancellationPolicy ?? null,
    d.onboardingStep ?? null,
    d.onboardingCompleted !== undefined ? (d.onboardingCompleted ? 1 : 0) : null,
    now,
    bizId
  );

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: bizId,
    action: 'business.settings_updated',
    entityType: 'business',
    entityId: bizId,
    before,
    after: d,
    ipAddress: req.ip,
  });

    if (!changedIdentity) return null;
    db.prepare(`UPDATE branches SET address = ?, locality = ?, city = ?, pin_code = ?, updated_at = ?
      WHERE business_id = ? AND is_main = 1`).run(d.address ?? String(before.address), d.locality ?? String(before.locality),
        d.city ?? String(before.city), d.pinCode ?? String(before.pin_code), now, bizId);
    return requestListingRereview(db, bizId, req.user!.id, now);
  });
  if (review) await notifyListingReview(db, bizId, review, 'Mess location or name changed');
  const updated = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bizId);
  res.json({ business: updated });
});

onboardingRouter.post(
  '/:bizId/logo',
  requireBusinessAccess('settings.manage'),
  uploadLogo.single('logo'),
  (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Logo image file is required' });
      return;
    }
    const bizId = Number(req.params.bizId);
    const publicUrl = `/uploads/public-media/${path.basename(req.file.path)}`;
    const db = getDb();
    db.prepare('UPDATE businesses SET logo_url = ?, updated_at = ? WHERE id = ?').run(publicUrl, nowIso(), bizId);
    res.json({ logoUrl: publicUrl });
  }
);

onboardingRouter.post(
  '/:bizId/documents',
  requireBusinessAccess('settings.manage'),
  uploadPrivateDoc.single('document'),
  (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Verification document file (JPG/PNG/WEBP/PDF) is required' });
      return;
    }
    const docType = String(req.body?.docType || 'fssai_or_registration').slice(0, 60);
    const bizId = Number(req.params.bizId);
    const db = getDb();
    const info = db
      .prepare(`
        INSERT INTO business_documents (business_id, doc_type, file_name, storage_path, mime_type, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'pending', ?)
      `)
      .run(bizId, docType, req.file.originalname, req.file.path, req.file.mimetype, nowIso());

    logAudit(db, {
      actorUserId: req.user!.id,
      businessId: bizId,
      action: 'business.document_uploaded',
      entityType: 'business_document',
      entityId: Number(info.lastInsertRowid),
      after: { docType, fileName: req.file.originalname },
      ipAddress: req.ip,
    });

    res.status(201).json({ id: Number(info.lastInsertRowid), docType, fileName: req.file.originalname, status: 'pending' });
  }
);

// Protected download route for verification documents (never exposed publicly)
onboardingRouter.get(
  '/:bizId/documents/:docId/download',
  requireBusinessAccess('settings.manage', { allowWhenSubscriptionExpired: true }),
  (req, res) => {
    const bizId = Number(req.params.bizId);
    const docId = Number(req.params.docId);
    const db = getDb();
    const doc = db
      .prepare('SELECT * FROM business_documents WHERE id = ? AND business_id = ?')
      .get(docId, bizId) as { file_name: string; storage_path: string; mime_type: string } | undefined;

    if (!doc || !fs.existsSync(doc.storage_path)) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    const safeName = path.basename(doc.file_name).replace(/["\r\n\\]/g, '_');
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    fs.createReadStream(doc.storage_path).pipe(res);
  }
);
