import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/connection.js';
import { requireAuth, rateLimit } from '../middleware/auth.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';
import { generateCode } from '../utils/crypto.js';
import { dispatchNotification } from '../services/notifications.js';
import { createUploader } from '../utils/uploads.js';

import { publicListing } from '../services/marketplaceVisibility.js';

export const marketplaceRouter = Router();
marketplaceRouter.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const uploadComplaintImg = createUploader('complaints', false);

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

marketplaceRouter.get('/plans-public', (_req, res) => {
  const db = getDb();
  const plans = db.prepare('SELECT * FROM saas_plans WHERE is_active = 1 ORDER BY sort_order ASC').all();
  const policyRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as
    | { value_json: string }
    | undefined;
  res.json({
    plans: (plans as Array<Record<string, unknown>>).map((p) => ({
      ...p,
      features: JSON.parse(String(p.features_json || '[]')),
    })),
    acquisitionPolicy: policyRow ? JSON.parse(policyRow.value_json) : null,
  });
});

marketplaceRouter.get('/listings', (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const city = String(req.query.city || '').trim().toLowerCase();
  const locality = String(req.query.locality || '').trim().toLowerCase();
  const pinCode = String(req.query.pinCode || '').trim();
  const category = String(req.query.category || '').trim();
  const mealType = String(req.query.mealType || '').trim().toLowerCase();
  const dietary = String(req.query.dietary || '').trim().toLowerCase();
  const minPrice = req.query.minPrice ? Number(req.query.minPrice) : null;
  const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : null;
  const trialOnly = req.query.trialOnly === 'true';
  const verifiedOnly = req.query.verifiedOnly === 'true';
  const acceptingOnly = req.query.acceptingOnly === 'true';
  const sort = String(req.query.sort || 'relevance');
  const userLat = req.query.lat ? Number(req.query.lat) : null;
  const userLng = req.query.lng ? Number(req.query.lng) : null;

  const where = [publicListing];
  const params: Array<string | number> = [];

  if (city) {
    where.push('LOWER(b.city) LIKE ?');
    params.push(`%${city}%`);
  }
  if (locality) {
    where.push('(LOWER(b.locality) LIKE ? OR LOWER(b.service_area) LIKE ?)');
    params.push(`%${locality}%`, `%${locality}%`);
  }
  if (pinCode) {
    where.push('b.pin_code = ?');
    params.push(pinCode);
  }
  if (category && category !== 'all') {
    where.push('b.category = ?');
    params.push(category);
  }
  if (q) {
    where.push('(LOWER(b.name) LIKE ? OR LOWER(b.locality) LIKE ? OR LOWER(b.description) LIKE ? OR b.pin_code LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (minPrice !== null && Number.isFinite(minPrice)) {
    where.push('ml.starting_price >= ?');
    params.push(minPrice);
  }
  if (maxPrice !== null && Number.isFinite(maxPrice)) {
    where.push('ml.starting_price <= ?');
    params.push(maxPrice);
  }
  if (trialOnly) where.push('ml.trial_available = 1');
  if (verifiedOnly) where.push('b.verified_badge = 1');
  if (acceptingOnly) where.push('ml.is_accepting_customers = 1');

  const rows = db
    .prepare(`
      SELECT b.id, b.name, b.slug, b.category, b.description, b.address, b.locality, b.city, b.state, b.pin_code,
             b.latitude, b.longitude, b.service_area, b.operating_hours_json, b.logo_url, b.verified_badge,
             ml.is_accepting_customers, ml.featured_rank, ml.headline, ml.highlights_json, ml.starting_price,
             ml.meal_types_json, ml.dietary_tags_json, ml.service_timings, ml.trial_available, ml.trial_price, ml.photos_json,
             COALESCE((SELECT AVG(r.rating) FROM reviews r WHERE r.business_id = b.id AND r.moderation_status = 'approved'), 0) as avg_rating,
             (SELECT COUNT(*) FROM reviews r WHERE r.business_id = b.id AND r.moderation_status = 'approved') as review_count
      FROM businesses b
      JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE ${where.join(' AND ')}
    `)
    .all(...params) as Array<Record<string, unknown>>;

  let results = rows.map((r) => {
    const mealTypes: string[] = JSON.parse(String(r.meal_types_json || '[]'));
    const dietaryTags: string[] = JSON.parse(String(r.dietary_tags_json || '[]'));
    const distanceKm =
      userLat !== null && userLng !== null && Number.isFinite(userLat) && Number.isFinite(userLng) && r.latitude != null && r.longitude != null
        ? haversineKm(userLat, userLng, Number(r.latitude), Number(r.longitude))
        : null;

    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      category: r.category,
      description: r.description,
      address: r.address,
      locality: r.locality,
      city: r.city,
      state: r.state,
      pin_code: r.pin_code,
      latitude: r.latitude,
      longitude: r.longitude,
      service_area: r.service_area,
      operating_hours: JSON.parse(String(r.operating_hours_json || '{}')),
      logo_url: r.logo_url,
      verified_badge: Boolean(r.verified_badge),
      is_accepting_customers: Boolean(r.is_accepting_customers),
      featured_rank: Number(r.featured_rank || 0),
      headline: r.headline,
      highlights: JSON.parse(String(r.highlights_json || '[]')),
      starting_price: Number(r.starting_price),
      meal_types: mealTypes,
      dietary_tags: dietaryTags,
      service_timings: r.service_timings,
      trial_available: Boolean(r.trial_available),
      trial_price: Number(r.trial_price),
      photos: JSON.parse(String(r.photos_json || '[]')),
      avg_rating: Number(Number(r.avg_rating || 0).toFixed(1)),
      review_count: Number(r.review_count || 0),
      distance_km: distanceKm,
    };
  });

  if (mealType && mealType !== 'all') {
    results = results.filter((r) => r.meal_types.includes(mealType));
  }
  if (dietary && dietary !== 'all') {
    results = results.filter((r) => r.dietary_tags.includes(dietary));
  }

  if (sort === 'price_asc') {
    results.sort((a, b) => a.starting_price - b.starting_price);
  } else if (sort === 'price_desc') {
    results.sort((a, b) => b.starting_price - a.starting_price);
  } else if (sort === 'distance' && userLat !== null && userLng !== null) {
    results.sort((a, b) => (a.distance_km ?? 9999) - (b.distance_km ?? 9999));
  } else if (sort === 'rating') {
    results.sort((a, b) => b.avg_rating - a.avg_rating);
  } else {
    results.sort((a, b) => b.featured_rank - a.featured_rank || Number(b.verified_badge) - Number(a.verified_badge) || b.avg_rating - a.avg_rating);
  }

  res.json({ listings: results });
});

marketplaceRouter.get('/listings/:slug', (req, res) => {
  const slug = req.params.slug;
  const db = getDb();
  const row = db
    .prepare(`
      SELECT b.id, b.name, b.slug, b.category, b.description, b.phone, b.email, b.address, b.locality, b.city, b.state, b.pin_code,
             b.latitude, b.longitude, b.service_area, b.operating_hours_json, b.logo_url, b.verified_badge, b.cancellation_policy,
             ml.is_published, ml.is_accepting_customers, ml.featured_rank, ml.headline, ml.highlights_json, ml.starting_price,
             ml.meal_types_json, ml.dietary_tags_json, ml.service_timings, ml.trial_available, ml.trial_price, ml.photos_json
      FROM businesses b
      JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE b.slug = ? AND ${publicListing}
    `)
    .get(slug) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Mess listing not found' });
    return;
  }

  const bizId = Number(row.id);
  // Increment view count (listing views NEVER generate acquisition fees)
  db.prepare('UPDATE marketplace_listings SET views_count = views_count + 1 WHERE business_id = ?').run(bizId);

  const mealPlans = db
    .prepare('SELECT id, name, description, plan_type, duration_days, meals_included_json, dietary_type, price, deposit_amount, extra_meal_price, is_trial FROM meal_plans WHERE business_id = ? AND is_active = 1 AND is_public = 1 ORDER BY is_trial ASC, price ASC')
    .all(bizId);

  const today = todayIST();
  const menus = db
    .prepare('SELECT id, menu_date, meal_slot, items_json, photo_url FROM menus WHERE business_id = ? AND is_template = 0 AND is_published = 1 AND public_visible = 1 AND menu_date >= ? ORDER BY menu_date ASC LIMIT 20')
    .all(bizId, today);

  const reviews = db
    .prepare(`
      SELECT r.id, r.rating, r.title, r.comment, r.owner_response, r.owner_responded_at, r.created_at, u.full_name as reviewer_name
      FROM reviews r
      JOIN users u ON u.id = r.user_id
      WHERE r.business_id = ? AND r.moderation_status = 'approved'
      ORDER BY r.id DESC
    `)
    .all(bizId);

  const isFav = req.user
    ? Boolean(db.prepare('SELECT 1 FROM marketplace_favourites WHERE user_id = ? AND business_id = ?').get(req.user.id, bizId))
    : false;

  res.json({
    listing: {
      ...row,
      verified_badge: Boolean(row.verified_badge),
      is_accepting_customers: Boolean(row.is_accepting_customers),
      operating_hours: JSON.parse(String(row.operating_hours_json || '{}')),
      highlights: JSON.parse(String(row.highlights_json || '[]')),
      meal_types: JSON.parse(String(row.meal_types_json || '[]')),
      dietary_tags: JSON.parse(String(row.dietary_tags_json || '[]')),
      photos: JSON.parse(String(row.photos_json || '[]')),
      is_favourite: isFav,
    },
    mealPlans: (mealPlans as Array<Record<string, unknown>>).map((p) => ({
      ...p,
      meals_included: JSON.parse(String(p.meals_included_json || '[]')),
    })),
    menus: (menus as Array<Record<string, unknown>>).map((m) => ({
      ...m,
      items: JSON.parse(String(m.items_json || '[]')),
    })),
    reviews,
  });
});

marketplaceRouter.post('/compare', (req, res) => {
  const ids = Array.isArray(req.body?.businessIds)
    ? req.body.businessIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 3)
    : [];
  if (ids.length === 0) {
    res.json({ comparison: [] });
    return;
  }
  const db = getDb();
  const placeholders = ids.map(() => '?').join(',');
  const businesses = db
    .prepare(`
      SELECT b.id, b.name, b.slug, b.category, b.locality, b.city, b.pin_code, b.verified_badge,
             ml.starting_price, ml.meal_types_json, ml.dietary_tags_json, ml.service_timings, ml.trial_available, ml.trial_price, ml.is_accepting_customers,
             COALESCE((SELECT AVG(r.rating) FROM reviews r WHERE r.business_id = b.id AND r.moderation_status = 'approved'), 0) as avg_rating
      FROM businesses b
      JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE b.id IN (${placeholders}) AND ${publicListing}
    `)
    .all(...ids);

  const withPlans = (businesses as Array<Record<string, unknown>>).map((b) => ({
    ...b,
    meal_types: JSON.parse(String(b.meal_types_json || '[]')),
    dietary_tags: JSON.parse(String(b.dietary_tags_json || '[]')),
    plans: db
      .prepare('SELECT id, name, plan_type, duration_days, price, deposit_amount FROM meal_plans WHERE business_id = ? AND is_active = 1 AND is_public = 1')
      .all(Number(b.id)),
  }));
  res.json({ comparison: withPlans });
});

// Favourites
marketplaceRouter.get('/favourites', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT b.id, b.name, b.slug, b.locality, b.city, b.verified_badge, ml.starting_price, ml.headline
      FROM marketplace_favourites f
      JOIN businesses b ON b.id = f.business_id
      JOIN marketplace_listings ml ON ml.business_id = b.id
      WHERE f.user_id = ? AND ${publicListing}
      ORDER BY f.id DESC
    `)
    .all(req.user!.id);
  res.json({ favourites: rows });
});

marketplaceRouter.post('/favourites/:bizId', requireAuth, (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  if (!db.prepare(`SELECT 1 FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id WHERE b.id = ? AND ${publicListing}`).get(bizId)) {
    res.status(404).json({ error: 'Mess listing not found' });
    return;
  }
  db.prepare('INSERT OR IGNORE INTO marketplace_favourites (user_id, business_id, created_at) VALUES (?, ?, ?)').run(
    req.user!.id,
    bizId,
    nowIso()
  );
  res.json({ ok: true });
});

marketplaceRouter.delete('/favourites/:bizId', requireAuth, (req, res) => {
  const bizId = Number(req.params.bizId);
  const db = getDb();
  db.prepare('DELETE FROM marketplace_favourites WHERE user_id = ? AND business_id = ?').run(req.user!.id, bizId);
  res.json({ ok: true });
});

// Submit Enquiry / Trial Request
marketplaceRouter.post('/enquiries', rateLimit(60_000, 15, 'mkt-enq'), async (req, res) => {
  const schema = z.object({
    businessId: z.number().int().positive(),
    mealPlanId: z.number().int().positive().optional().nullable(),
    customerName: z.string().min(2).max(120),
    customerPhone: z.string().min(10).max(15),
    customerEmail: z.string().email().optional().or(z.literal('')),
    enquiryType: z.enum(['enquiry', 'trial_request', 'join_request']).default('enquiry'),
    preferredStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    message: z.string().max(1000).optional(),
    referralSource: z.enum(['marketplace_search', 'marketplace_profile', 'featured', 'compare']).default('marketplace_profile'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enquiry data' });
    return;
  }

  const d = parsed.data;
  const db = getDb();
  const biz = db
    .prepare(`SELECT b.id, b.owner_user_id, b.name FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id WHERE b.id = ? AND ${publicListing} AND ml.is_accepting_customers = 1`)
    .get(d.businessId) as { id: number; owner_user_id: number; name: string } | undefined;
  if (!biz) {
    res.status(404).json({ error: 'Approved business not found' });
    return;
  }

  const policyRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'acquisition_fee_policy'").get() as
    | { value_json: string }
    | undefined;
  const policy = policyRow ? JSON.parse(policyRow.value_json) : { attributionWindowDays: 30 };
  const windowDays = Number(policy.attributionWindowDays || 30);
  const today = todayIST();
  const attributionExpires = addDaysISO(today, windowDays);
  if (d.mealPlanId && !db.prepare('SELECT 1 FROM meal_plans WHERE id = ? AND business_id = ? AND is_active = 1 AND is_public = 1').get(d.mealPlanId, biz.id)) {
    res.status(400).json({ error: 'Meal plan is unavailable' });
    return;
  }
  const cleanPhone = d.customerPhone.trim();
  const now = nowIso();

  // Duplicate detection within active attribution window
  const existingEnq = db
    .prepare(
      `SELECT id FROM enquiries WHERE business_id = ? AND customer_phone = ? AND attribution_expires_at >= ? AND status NOT IN ('cancelled','not_converted') ORDER BY id ASC LIMIT 1`
    )
    .get(biz.id, cleanPhone, today) as { id: number } | undefined;

  const isDuplicate = existingEnq ? 1 : 0;
  const enquiryCode = generateCode('ENQ');
  const initialStatus = d.enquiryType === 'trial_request' ? 'trial_requested' : 'new';

  const info = db
    .prepare(`
      INSERT INTO enquiries (
        enquiry_code, business_id, customer_user_id, customer_name, customer_phone, customer_email,
        meal_plan_id, enquiry_type, preferred_start_date, message, referral_source, status,
        attribution_expires_at, is_duplicate, duplicate_of_enquiry_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      enquiryCode,
      biz.id,
      req.user?.id ?? null,
      d.customerName.trim(),
      cleanPhone,
      d.customerEmail?.trim() || null,
      d.mealPlanId ?? null,
      d.enquiryType,
      d.preferredStartDate ?? null,
      d.message?.trim() || null,
      d.referralSource,
      initialStatus,
      attributionExpires,
      isDuplicate,
      existingEnq?.id ?? null,
      now,
      now
    );

  await dispatchNotification(db, {
    userId: biz.owner_user_id,
    businessId: biz.id,
    type: 'marketplace_enquiry',
    title: `New ${d.enquiryType === 'trial_request' ? 'Trial Request' : 'Enquiry'} (${enquiryCode})`,
    body: `${d.customerName.trim()} (${cleanPhone}) enquired via marketplace.`,
    linkUrl: '/app/marketplace',
  });

  res.status(201).json({
    enquiry: db.prepare('SELECT * FROM enquiries WHERE id = ?').get(Number(info.lastInsertRowid)),
    isDuplicate: Boolean(isDuplicate),
  });
});

// Reviews (Eligible customers only, moderated)
marketplaceRouter.post('/reviews', requireAuth, (req, res) => {
  const schema = z.object({
    businessId: z.number().int().positive(),
    rating: z.number().int().min(1).max(5),
    title: z.string().min(3).max(120),
    comment: z.string().min(5).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review' });
    return;
  }
  const d = parsed.data;
  const db = getDb();

  if (!db.prepare(`SELECT 1 FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id WHERE b.id = ? AND ${publicListing}`).get(d.businessId)) {
    res.status(404).json({ error: 'Mess listing not found' });
    return;
  }
  // Check eligibility: must be a linked customer or have an enquiry/trial with this business
  const cust = db
    .prepare('SELECT id FROM customers WHERE business_id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(d.businessId, req.user!.id) as { id: number } | undefined;
  const enq = db
    .prepare("SELECT id FROM enquiries WHERE business_id = ? AND customer_user_id = ? AND status IN ('trial_completed','converted')")
    .get(d.businessId, req.user!.id) as { id: number } | undefined;

  if (!cust && !enq) {
    res.status(403).json({
      error: 'Only verified customers or completed trial visitors of this business can submit a review.',
    });
    return;
  }

  const now = nowIso();
  try {
    const info = db
      .prepare(`
        INSERT INTO reviews (business_id, user_id, customer_id, rating, title, comment, moderation_status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `)
      .run(d.businessId, req.user!.id, cust?.id ?? null, d.rating, d.title.trim(), d.comment.trim(), now, now);
    res.status(201).json({ id: Number(info.lastInsertRowid), moderationStatus: 'pending' });
  } catch {
    res.status(409).json({ error: 'You have already submitted a review for this business.' });
  }
});

marketplaceRouter.post('/reviews/:reviewId/report', requireAuth, (req, res) => {
  const reviewId = Number(req.params.reviewId);
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 3) {
    res.status(400).json({ error: 'Report reason is required' });
    return;
  }
  const db = getDb();
  db.prepare("UPDATE reviews SET moderation_status = 'flagged', reported_reason = ?, updated_at = ? WHERE id = ?").run(
    reason,
    nowIso(),
    reviewId
  );
  res.json({ ok: true });
});

// Complaints & Report Listing
marketplaceRouter.post('/complaints', uploadComplaintImg.single('attachment'), (req, res) => {
  const schema = z.object({
    businessId: z.number().int().positive(),
    category: z.enum(['hygiene', 'food_quality', 'billing', 'behavior', 'listing_mismatch', 'other']),
    title: z.string().min(3).max(150),
    description: z.string().min(5).max(2000),
  });
  const parsed = schema.safeParse({
    businessId: Number(req.body?.businessId),
    category: req.body?.category,
    title: req.body?.title,
    description: req.body?.description,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid complaint data' });
    return;
  }
  const d = parsed.data;
  const db = getDb();
  const code = generateCode('CMP');
  const now = nowIso();
  const cust = req.user
    ? (db.prepare('SELECT id FROM customers WHERE business_id = ? AND user_id = ?').get(d.businessId, req.user.id) as { id: number } | undefined)
    : undefined;

  const info = db
    .prepare(`
      INSERT INTO complaints (complaint_code, business_id, user_id, customer_id, category, title, description, attachment_path, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
    `)
    .run(
      code,
      d.businessId,
      req.user?.id ?? null,
      cust?.id ?? null,
      d.category,
      d.title.trim(),
      d.description.trim(),
      req.file ? path.basename(req.file.path) : null,
      now,
      now
    );

  res.status(201).json({ id: Number(info.lastInsertRowid), complaintCode: code, status: 'open' });
});
