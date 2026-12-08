import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { getDb, withTransaction } from './connection.js';
import { MIGRATIONS } from './schema.js';
import { nowIso } from '../utils/date.js';

export function runMigrations(db: DatabaseSync = getDb()): { applied: string[] } {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: number }>;
  const appliedSet = new Set(appliedRows.map((r) => r.version));
  const applied: string[] = [];

  if (appliedSet.size && MIGRATIONS.some((m) => !appliedSet.has(m.version)) && db.location()) {
    fs.mkdirSync(config.backupDir, { recursive: true });
    const file = path.resolve(config.backupDir, `pre-migration-${Date.now()}-${process.pid}.sqlite`);
    db.prepare('VACUUM INTO ?').run(file);
  }

  for (const m of MIGRATIONS) {
    if (appliedSet.has(m.version)) continue;
    const changed = withTransaction(db, () => {
      if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(m.version)) return false;
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        m.version,
        m.name,
        nowIso()
      );
      return true;
    });
    if (changed) applied.push(`${m.version}_${m.name}`);
  }

  // Ensure default platform settings and system expense categories exist safely
  ensureDefaults(db);

  return { applied };
}

export function ensureDefaults(db: DatabaseSync): void {
  const now = nowIso();
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO platform_settings (key, value_json, updated_at) VALUES (?, ?, ?)'
  );

  insertSetting.run(
    'acquisition_fee_policy',
    JSON.stringify({
      activeModel: 'one_time_100',
      oneTimeFeeInr: 100,
      monthlyActivePerCustomerInr: 20,
      attributionWindowDays: 30,
      requireFirstPaymentVerification: true,
      disputeWindowDays: 14,
      disclosureText:
        'A one-time acquisition fee of ₹100 is payable only when a new marketplace enquiry converts into a verified paying customer within the 30-day attribution window. Views, enquiries, existing customers, duplicates, and cancelled/unpaid joins are excluded.',
    }),
    now
  );

  insertSetting.run(
    'platform_config',
    JSON.stringify({
      platformName: 'MessBridge Nagpur',
      supportEmail: 'support@messbridge.local',
      supportPhone: '+91-712-0000000',
      cityFocus: 'Nagpur, Maharashtra',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      dateFormat: 'DD-MM-YYYY',
      expiredSubscriptionAccessPolicy: 'read_only_with_export',
      dataRetentionDays: 1095,
    }),
    now
  );

  // Default SaaS plans (Starter ₹299, Business ₹799, Enterprise ₹1499)
  const existingPlans = db.prepare('SELECT COUNT(*) as cnt FROM saas_plans').get() as { cnt: number };
  if (existingPlans.cnt === 0) {
    const insPlan = db.prepare(`
      INSERT INTO saas_plans (
        code, name, description, monthly_price, annual_price,
        customer_limit, staff_limit, branch_limit, trial_days, grace_period_days,
        features_json, cancellation_policy, is_active, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);

    insPlan.run(
      'starter',
      'Starter',
      'Essential mess management for single-branch messes, tiffins, and hostel canteens.',
      299,
      2990,
      100,
      2,
      1,
      14,
      7,
      JSON.stringify([
        'Customer management',
        'Meal plans & subscriptions',
        'Fee & dues tracking',
        'Payment records & PDF receipts',
        'Daily & QR attendance',
        'Menus & announcements',
        'Basic reports & CSV export',
        'Basic marketplace listing',
      ]),
      'Cancel anytime before next billing cycle. Read-only data and financial exports remain accessible.',
      1,
      now,
      now
    );

    insPlan.run(
      'business',
      'Business',
      'Full operations suite with accounting, inventory, suppliers, staff roles, and marketplace lead tracking.',
      799,
      7990,
      500,
      10,
      1,
      14,
      7,
      JSON.stringify([
        'Everything in Starter',
        'Advanced expense management',
        'Supplier & purchase management',
        'Inventory tracking & stock movements',
        'Profit & loss summaries',
        'Advanced financial reports',
        'Multiple staff accounts with granular permissions',
        'Marketplace lead & referral tracking',
        'Enhanced business controls',
      ]),
      'Cancel anytime before next billing cycle. Read-only data and financial exports remain accessible.',
      2,
      now,
      now
    );

    insPlan.run(
      'growth_multi',
      'Multi-Branch Pro',
      'Built for multi-branch mess operators, large hostels, and catering chains across Nagpur.',
      1499,
      14990,
      2500,
      35,
      5,
      14,
      10,
      JSON.stringify([
        'Everything in Business',
        'Up to 5 branches with consolidated analytics',
        'Up to 2,500 active customers & 35 staff',
        'Priority support & custom integrations',
        'Promotional marketplace badge eligibility',
      ]),
      'Cancel anytime before next billing cycle. Full data export always available.',
      3,
      now,
      now
    );
  }

  // Default system expense categories
  const existingCats = db
    .prepare('SELECT COUNT(*) as cnt FROM expense_categories WHERE business_id IS NULL')
    .get() as { cnt: number };
  if (existingCats.cnt === 0) {
    const cats: Array<[string, string, number]> = [
      ['Rice, Flour & Pulses', 'RICE_FLOUR_PULSES', 1],
      ['Oil, Ghee & Spices', 'OIL_SPICES', 1],
      ['Vegetables, Dairy & Groceries', 'VEG_GROCERIES', 1],
      ['Rent', 'RENT', 0],
      ['Electricity & Water', 'UTILITIES', 0],
      ['LPG, Gas & Fuel', 'LPG_FUEL', 0],
      ['Employee Salaries', 'SALARIES', 0],
      ['Transportation & Delivery', 'TRANSPORT', 0],
      ['Packaging & Disposables', 'PACKAGING', 0],
      ['Repairs & Maintenance', 'MAINTENANCE', 0],
      ['Kitchen Equipment', 'EQUIPMENT', 0],
      ['Marketing & Promotions', 'MARKETING', 0],
      ['Software & Subscriptions', 'SOFTWARE', 0],
      ['Miscellaneous', 'MISC', 0],
    ];
    const insCat = db.prepare(
      'INSERT INTO expense_categories (business_id, name, code, is_ingredient, created_at) VALUES (NULL, ?, ?, ?, ?)'
    );
    for (const [name, code, isIng] of cats) {
      insCat.run(name, code, isIng, now);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = runMigrations();
  console.log('Migrations completed:', res.applied.length ? res.applied.join(', ') : 'up-to-date');
}
