import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { getDb, withTransaction } from './connection.js';
import { runMigrations } from './migrate.js';
import { hashPassword, generateCode, generateRandomToken } from '../utils/crypto.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';

export const ALL_STAFF_PERMISSIONS = [
  'customers.view',
  'customers.manage',
  'customers.export',
  'plans.manage',
  'billing.view',
  'billing.record_payment',
  'billing.refund',
  'attendance.view',
  'attendance.mark',
  'attendance.approve_requests',
  'menus.view',
  'menus.manage',
  'announcements.manage',
  'expenses.view',
  'expenses.manage',
  'expenses.approve',
  'inventory.view',
  'inventory.manage',
  'inventory.approve_adjustment',
  'suppliers.manage',
  'reports.operational',
  'reports.financial',
  'marketplace.manage',
  'staff.manage',
  'settings.manage',
] as const;

export const ROLE_PERMISSION_PRESETS: Record<string, string[]> = {
  owner: [...ALL_STAFF_PERMISSIONS],
  branch_manager: [
    'customers.view',
    'customers.manage',
    'customers.export',
    'plans.manage',
    'billing.view',
    'billing.record_payment',
    'attendance.view',
    'attendance.mark',
    'attendance.approve_requests',
    'menus.view',
    'menus.manage',
    'announcements.manage',
    'expenses.view',
    'expenses.manage',
    'inventory.view',
    'inventory.manage',
    'suppliers.manage',
    'reports.operational',
    'reports.financial',
    'marketplace.manage',
  ],
  accountant: [
    'customers.view',
    'billing.view',
    'billing.record_payment',
    'billing.refund',
    'expenses.view',
    'expenses.manage',
    'expenses.approve',
    'suppliers.manage',
    'reports.financial',
    'reports.operational',
  ],
  attendance_manager: [
    'customers.view',
    'attendance.view',
    'attendance.mark',
    'attendance.approve_requests',
    'menus.view',
    'reports.operational',
  ],
  kitchen_manager: [
    'attendance.view',
    'menus.view',
    'menus.manage',
    'inventory.view',
    'inventory.manage',
    'suppliers.manage',
    'expenses.view',
    'reports.operational',
  ],
  general_staff: ['customers.view', 'attendance.view', 'attendance.mark', 'menus.view'],
};

export function seedDatabase(db: DatabaseSync = getDb(), fixtureAdminPassword?: string): { seeded: boolean } {
  runMigrations(db);

  const existingUsers = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0) {
    return { seeded: false };
  }

  const now = nowIso();
  const today = todayIST();
  const monthPrefix = today.slice(0, 7);

  withTransaction(db, () => {
    const demoPassHash = hashPassword('Demo@12345');

    // 1. Users
    const insUser = db.prepare(`
      INSERT INTO users (full_name, email, phone, password_hash, role, status, email_verified, phone_verified, terms_accepted_at, privacy_accepted_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', 1, 1, ?, ?, ?, ?)
    `);

    const adminId = Number(
      insUser.run('Platform Super Admin', 'admin@messbridge.local', '9800000001', hashPassword(fixtureAdminPassword || generateRandomToken(32)), 'super_admin', now, now, now, now).lastInsertRowid
    );
    const owner1Id = Number(
      insUser.run('Rajesh Deshmukh', 'rajesh@annapurna.local', '9823011111', demoPassHash, 'owner', now, now, now, now).lastInsertRowid
    );
    const owner2Id = Number(
      insUser.run('Sunita Kulkarni', 'sunita@vidarbha.local', '9823022222', demoPassHash, 'owner', now, now, now, now).lastInsertRowid
    );
    const staff1Id = Number(
      insUser.run('Amit Meshram', 'amit.staff@annapurna.local', '9823033333', demoPassHash, 'staff', now, now, now, now).lastInsertRowid
    );
    const staff2Id = Number(
      insUser.run('Priya Joshi', 'priya.acct@annapurna.local', '9823044444', demoPassHash, 'staff', now, now, now, now).lastInsertRowid
    );
    const custUser1Id = Number(
      insUser.run('AaravPatil', 'aarav@student.local', '9823055555', demoPassHash, 'customer', now, now, now, now).lastInsertRowid
    );
    const custUser2Id = Number(
      insUser.run('Neha Gadkari', 'neha@student.local', '9823066666', demoPassHash, 'customer', now, now, now, now).lastInsertRowid
    );

    // Fix Aarav's name cleanly
    db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run('Aarav Patil', custUser1Id);

    // Notification prefs for seeded users
    const insPref = db.prepare(
      'INSERT INTO notification_preferences (user_id, updated_at) VALUES (?, ?)'
    );
    for (const uid of [adminId, owner1Id, owner2Id, staff1Id, staff2Id, custUser1Id, custUser2Id]) {
      insPref.run(uid, now);
    }

    // Plans
    const starterPlan = db.prepare("SELECT id, monthly_price FROM saas_plans WHERE code = 'starter'").get() as {
      id: number;
      monthly_price: number;
    };
    const businessPlan = db.prepare("SELECT id, monthly_price FROM saas_plans WHERE code = 'business'").get() as {
      id: number;
      monthly_price: number;
    };

    // 2. Businesses (Nagpur, Maharashtra)
    const insBiz = db.prepare(`
      INSERT INTO businesses (
        owner_user_id, name, slug, category, description, phone, email, address, locality, city, state, pin_code,
        latitude, longitude, service_area, operating_hours_json, approval_status, verified_badge,
        billing_cycle_day, default_due_days, proration_enabled, accepted_acquisition_policy_at,
        onboarding_completed, onboarding_step, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Nagpur', 'Maharashtra', ?, ?, ?, ?, ?, 'approved', ?, 1, 5, 1, ?, 1, 6, ?, ?)
    `);

    const biz1Id = Number(
      insBiz.run(
        owner1Id,
        'Annapurna Home Mess & Tiffin',
        'annapurna-home-mess-dharampeth',
        'mess',
        'Hygienic homestyle Maharashtrian & North Indian pure-veg thali near VNIT and Dharampeth colleges. Fresh rotis, two sabzis, dal, rice, and Sunday special sweets.',
        '9823011111',
        'contact@annapurnamess.local',
        'Plot 14, West High Court Road, Dharampeth',
        'Dharampeth',
        '440010',
        21.1398,
        79.0607,
        'Dharampeth, Shankar Nagar, Shivaji Nagar, VNIT Campus',
        JSON.stringify({ breakfast: '07:30-09:30', lunch: '12:00-14:30', dinner: '19:30-22:00' }),
        1,
        now,
        now,
        now
      ).lastInsertRowid
    );

    const biz2Id = Number(
      insBiz.run(
        owner2Id,
        'Vidarbha Hostel & PG Dining',
        'vidarbha-hostel-dining-manish-nagar',
        'hostel_mess',
        'Nutritious student dining hall serving breakfast, lunch, evening snacks, and dinner in Manish Nagar & Besa student belt.',
        '9823022222',
        'hello@vidarbhadining.local',
        '22, Somalwada Square, Manish Nagar',
        'Manish Nagar',
        '440015',
        21.0956,
        79.0695,
        'Manish Nagar, Besa, Somalwada, Chinchbhavan',
        JSON.stringify({ breakfast: '07:30-09:30', lunch: '12:00-14:30', snacks: '17:00-18:00', dinner: '19:30-22:00' }),
        1,
        now,
        now,
        now
      ).lastInsertRowid
    );

    // 3. Branches
    const insBranch = db.prepare(`
      INSERT INTO branches (business_id, name, code, phone, address, locality, city, pin_code, is_main, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'Nagpur', ?, 1, 1, ?, ?)
    `);
    const branch1Id = Number(
      insBranch.run(biz1Id, 'Dharampeth Main Kitchen', 'DHAR-01', '9823011111', 'Plot 14, West High Court Road', 'Dharampeth', '440010', now, now).lastInsertRowid
    );
    const branch2Id = Number(
      insBranch.run(biz2Id, 'Manish Nagar Main Hall', 'MAN-01', '9823022222', '22, Somalwada Square', 'Manish Nagar', '440015', now, now).lastInsertRowid
    );

    // 4. Memberships
    const insMember = db.prepare(`
      INSERT INTO business_memberships (business_id, branch_id, user_id, staff_role, permissions_json, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
    `);
    insMember.run(biz1Id, null, owner1Id, 'owner', JSON.stringify(ROLE_PERMISSION_PRESETS.owner), now, now);
    insMember.run(biz1Id, branch1Id, staff1Id, 'attendance_manager', JSON.stringify(ROLE_PERMISSION_PRESETS.attendance_manager), now, now);
    insMember.run(biz1Id, branch1Id, staff2Id, 'accountant', JSON.stringify(ROLE_PERMISSION_PRESETS.accountant), now, now);
    insMember.run(biz2Id, null, owner2Id, 'owner', JSON.stringify(ROLE_PERMISSION_PRESETS.owner), now, now);

    // 5. Business SaaS Subscriptions & SaaS Invoices
    const insBizSub = db.prepare(`
      INSERT INTO business_subscriptions (business_id, saas_plan_id, billing_cycle, status, price_amount, current_period_start, current_period_end, created_at, updated_at)
      VALUES (?, ?, 'monthly', 'active', ?, ?, ?, ?, ?)
    `);
    const biz1SubId = Number(insBizSub.run(biz1Id, businessPlan.id, businessPlan.monthly_price, today, addDaysISO(today, 30), now, now).lastInsertRowid);
    const biz2SubId = Number(insBizSub.run(biz2Id, starterPlan.id, starterPlan.monthly_price, today, addDaysISO(today, 30), now, now).lastInsertRowid);

    const insSaasInv = db.prepare(`
      INSERT INTO saas_invoices (invoice_number, business_id, business_subscription_id, invoice_type, period_start, period_end, subtotal, total_amount, paid_amount, status, due_date, created_at, updated_at)
      VALUES (?, ?, ?, 'subscription', ?, ?, ?, ?, ?, 'paid', ?, ?, ?)
    `);
    const sInv1 = Number(insSaasInv.run(`SAAS-${today.replace(/-/g, '')}-001`, biz1Id, biz1SubId, today, addDaysISO(today, 30), 799, 799, 799, addDaysISO(today, 5), now, now).lastInsertRowid);
    const sInv2 = Number(insSaasInv.run(`SAAS-${today.replace(/-/g, '')}-002`, biz2Id, biz2SubId, today, addDaysISO(today, 30), 299, 299, 299, addDaysISO(today, 5), now, now).lastInsertRowid);

    const insSaasPay = db.prepare(`
      INSERT INTO saas_payments (saas_invoice_id, business_id, amount, payment_method, verification_type, status, reference_no, recorded_by, paid_at, created_at)
      VALUES (?, ?, ?, 'upi', 'manual_recorded', 'succeeded', ?, ?, ?, ?)
    `);
    insSaasPay.run(sInv1, biz1Id, 799, 'UPI-SAAS-9901', adminId, now, now);
    insSaasPay.run(sInv2, biz2Id, 299, 'UPI-SAAS-9902', adminId, now, now);

    // 6. Meal Plans
    const insPlan = db.prepare(`
      INSERT INTO meal_plans (business_id, branch_id, name, description, plan_type, duration_days, meals_included_json, dietary_type, price, deposit_amount, extra_meal_price, allow_proration, is_trial, is_public, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, 1, ?, ?)
    `);
    const plan1FullId = Number(
      insPlan.run(biz1Id, branch1Id, 'Full Monthly Veg Thali (Lunch + Dinner)', 'Unlimited chapati, 2 seasonal sabzis, dal, steamed rice, salad & pickle.', 'monthly', 30, JSON.stringify(['lunch', 'dinner']), 'veg', 3200, 500, 85, 0, now, now).lastInsertRowid
    );
    const plan1LunchId = Number(
      insPlan.run(biz1Id, branch1Id, 'One-Time Lunch Plan', 'Ideal for students & office-goers in Dharampeth.', 'monthly', 30, JSON.stringify(['lunch']), 'veg', 1800, 300, 85, 0, now, now).lastInsertRowid
    );
    insPlan.run(biz1Id, branch1Id, '3-Day Trial Tiffin', 'Sample 3 days of Lunch + Dinner before committing.', 'trial', 3, JSON.stringify(['lunch', 'dinner']), 'veg', 360, 0, 85, 1, now, now);

    const plan2FullId = Number(
      insPlan.run(biz2Id, branch2Id, 'Hostel All-Meals Monthly', 'Breakfast, Lunch, Evening Snacks & Dinner.', 'monthly', 30, JSON.stringify(['breakfast', 'lunch', 'snacks', 'dinner']), 'veg_nonveg', 4200, 1000, 100, 0, now, now).lastInsertRowid
    );
    insPlan.run(biz2Id, branch2Id, 'Single Trial Meal', 'Try one full thali at our Manish Nagar dining hall.', 'trial', 1, JSON.stringify(['lunch']), 'veg_nonveg', 90, 0, 100, 1, now, now);

    // 7. Customers
    const insCust = db.prepare(`
      INSERT INTO customers (business_id, branch_id, user_id, customer_code, full_name, phone, email, address, joining_date, status, dietary_preference, qr_token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `);
    const cust1Id = Number(
      insCust.run(biz1Id, branch1Id, custUser1Id, 'CUS-0001', 'Aarav Patil', '9823055555', 'aarav@student.local', 'Hostel Block B, VNIT Road, Nagpur', addDaysISO(today, -15), 'veg', `QR-${generateRandomToken(12)}`, now, now).lastInsertRowid
    );
    const cust2Id = Number(
      insCust.run(biz1Id, branch1Id, null, 'CUS-0002', 'Rohan Shinde', '9823077777', 'rohan@example.local', 'Shankar Nagar, Nagpur', addDaysISO(today, -10), 'veg', `QR-${generateRandomToken(12)}`, now, now).lastInsertRowid
    );
    const cust3Id = Number(
      insCust.run(biz2Id, branch2Id, custUser2Id, 'CUS-0001', 'Neha Gadkari', '9823066666', 'neha@student.local', 'Manish Nagar, Nagpur', addDaysISO(today, -5), 'veg', `QR-${generateRandomToken(12)}`, now, now).lastInsertRowid
    );

    // 8. Customer Subscriptions, Invoices, Payments
    const insCustSub = db.prepare(`
      INSERT INTO customer_subscriptions (business_id, branch_id, customer_id, meal_plan_id, status, start_date, end_date, base_price, prorated_amount, discount_amount, deposit_amount, final_amount, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `);
    const cSub1Id = Number(insCustSub.run(biz1Id, branch1Id, cust1Id, plan1FullId, addDaysISO(today, -15), addDaysISO(today, 15), 3200, 3200, 500, 3700, owner1Id, now, now).lastInsertRowid);
    const cSub2Id = Number(insCustSub.run(biz1Id, branch1Id, cust2Id, plan1LunchId, addDaysISO(today, -10), addDaysISO(today, 20), 1800, 1800, 300, 2100, owner1Id, now, now).lastInsertRowid);
    const cSub3Id = Number(insCustSub.run(biz2Id, branch2Id, cust3Id, plan2FullId, addDaysISO(today, -5), addDaysISO(today, 25), 4200, 4200, 1000, 5200, owner2Id, now, now).lastInsertRowid);

    const insInv = db.prepare(`
      INSERT INTO invoices (invoice_number, business_id, branch_id, customer_id, customer_subscription_id, billing_period_start, billing_period_end, subtotal, total_amount, paid_amount, balance_due, status, due_date, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const inv1Id = Number(insInv.run(`INV-${biz1Id}-0001`, biz1Id, branch1Id, cust1Id, cSub1Id, addDaysISO(today, -15), addDaysISO(today, 15), 3700, 3700, 3700, 0, 'paid', addDaysISO(today, -10), owner1Id, now, now).lastInsertRowid);
    const inv2Id = Number(insInv.run(`INV-${biz1Id}-0002`, biz1Id, branch1Id, cust2Id, cSub2Id, addDaysISO(today, -10), addDaysISO(today, 20), 2100, 2100, 1000, 1100, 'partial', addDaysISO(today, 2), owner1Id, now, now).lastInsertRowid);
    const inv3Id = Number(insInv.run(`INV-${biz2Id}-0001`, biz2Id, branch2Id, cust3Id, cSub3Id, addDaysISO(today, -5), addDaysISO(today, 25), 5200, 5200, 5200, 0, 'paid', today, owner2Id, now, now).lastInsertRowid);

    const insPay = db.prepare(`
      INSERT INTO payments (receipt_number, business_id, branch_id, customer_id, invoice_id, amount, payment_method, verification_status, transaction_ref, recorded_by, paid_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'recorded_manual', ?, ?, ?, ?)
    `);
    insPay.run(`RCP-${biz1Id}-0001`, biz1Id, branch1Id, cust1Id, inv1Id, 3700, 'upi', 'UPI-ANN-101', owner1Id, addDaysISO(today, -14) + 'T10:00:00Z', now);
    insPay.run(`RCP-${biz1Id}-0002`, biz1Id, branch1Id, cust2Id, inv2Id, 1000, 'cash', 'CASH-002', staff2Id, addDaysISO(today, -9) + 'T11:30:00Z', now);
    insPay.run(`RCP-${biz2Id}-0001`, biz2Id, branch2Id, cust3Id, inv3Id, 5200, 'upi', 'UPI-VID-201', owner2Id, addDaysISO(today, -4) + 'T09:15:00Z', now);

    // 9. Attendance today
    const insAtt = db.prepare(`
      INSERT INTO attendance_records (business_id, branch_id, customer_id, attendance_date, meal_slot, status, check_in_method, marked_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'present', 'manual', ?, ?, ?)
    `);
    insAtt.run(biz1Id, branch1Id, cust1Id, today, 'lunch', staff1Id, now, now);
    insAtt.run(biz1Id, branch1Id, cust2Id, today, 'lunch', staff1Id, now, now);
    insAtt.run(biz2Id, branch2Id, cust3Id, today, 'breakfast', owner2Id, now, now);

    // 10. Menus
    const insMenu = db.prepare(`
      INSERT INTO menus (business_id, branch_id, menu_date, meal_slot, items_json, is_published, public_visible, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
    `);
    insMenu.run(
      biz1Id,
      branch1Id,
      today,
      'lunch',
      JSON.stringify([
        { name: 'Phulka Chapati', description: 'Soft whole wheat rotis', dietary: 'veg', allergens: ['gluten'] },
        { name: 'Paneer Matar Masala', description: 'Homestyle cottage cheese curry', dietary: 'veg', allergens: ['dairy'] },
        { name: 'Bhindi Fry', description: 'Crispy spiced okra', dietary: 'veg', allergens: [] },
        { name: 'Dal Tadka & Jeera Rice', description: 'Yellow toor dal with cumin rice', dietary: 'veg', allergens: [] },
      ]),
      owner1Id,
      now,
      now
    );
    insMenu.run(
      biz1Id,
      branch1Id,
      today,
      'dinner',
      JSON.stringify([
        { name: 'Jowar Bhakri / Chapati', description: 'Choice of millet bhakri or wheat roti', dietary: 'veg', allergens: ['gluten'] },
        { name: 'Baingan Bharta', description: 'Roasted eggplant Vidarbha style', dietary: 'veg', allergens: [] },
        { name: 'Masoor Dal & Steamed Rice', description: 'Light evening dal and rice', dietary: 'veg', allergens: [] },
      ]),
      owner1Id,
      now,
      now
    );
    insMenu.run(
      biz2Id,
      branch2Id,
      today,
      'lunch',
      JSON.stringify([
        { name: 'Wheat Chapati & Masala Rice', description: 'Fresh chapati with jeera rice', dietary: 'veg', allergens: ['gluten'] },
        { name: 'Chole Masala & Aloo Gobhi', description: 'Rich chickpea curry', dietary: 'veg', allergens: [] },
        { name: 'Egg Curry (Optional Counter)', description: 'Prepared separately for non-veg plan members', dietary: 'egg', allergens: ['egg'] },
      ]),
      owner2Id,
      now,
      now
    );

    // 11. Announcements
    db.prepare(`
      INSERT INTO announcements (business_id, branch_id, category, title, message, effective_date, is_published, created_by, created_at)
      VALUES (?, ?, 'special_meal', ?, ?, ?, 1, ?, ?)
    `).run(
      biz1Id,
      branch1Id,
      'Sunday Special Puran Poli Feast',
      'This Sunday lunch includes complimentary Puran Poli and Katachi Amti for all active members.',
      addDaysISO(today, 2),
      owner1Id,
      now
    );

    // 12. Suppliers, Inventory, Expenses
    const sup1Id = Number(
      db.prepare(`
        INSERT INTO suppliers (business_id, branch_id, name, contact_person, phone, address, current_balance, created_at, updated_at)
        VALUES (?, ?, 'Mahalaxmi Agro Traders', 'Suresh Agrawal', '9823088888', 'Itwari Grain Market, Nagpur', 4500, ?, ?)
      `).run(biz1Id, branch1Id, now, now).lastInsertRowid
    );

    const invItem1Id = Number(
      db.prepare(`
        INSERT INTO inventory_items (business_id, branch_id, name, sku, category, unit, current_stock, low_stock_threshold, avg_unit_cost, created_at, updated_at)
        VALUES (?, ?, 'Kolam Rice', 'ING-RICE-01', 'Grains', 'kg', 42, 15, 62, ?, ?)
      `).run(biz1Id, branch1Id, now, now).lastInsertRowid
    );
    const invItem2Id = Number(
      db.prepare(`
        INSERT INTO inventory_items (business_id, branch_id, name, sku, category, unit, current_stock, low_stock_threshold, avg_unit_cost, created_at, updated_at)
        VALUES (?, ?, 'Refined Sunflower Oil', 'ING-OIL-01', 'Oil', 'litre', 4, 8, 145, ?, ?)
      `).run(biz1Id, branch1Id, now, now).lastInsertRowid
    );

    const insMov = db.prepare(`
      INSERT INTO stock_movements (business_id, branch_id, inventory_item_id, movement_type, quantity_delta, unit_cost, stock_after, reason, approval_status, approved_by, created_by, created_at)
      VALUES (?, ?, ?, 'opening', ?, ?, ?, 'Opening stock setup', 'approved', ?, ?, ?)
    `);
    insMov.run(biz1Id, branch1Id, invItem1Id, 42, 62, 42, owner1Id, owner1Id, now);
    insMov.run(biz1Id, branch1Id, invItem2Id, 4, 145, 4, owner1Id, owner1Id, now);

    const riceCat = db.prepare("SELECT id FROM expense_categories WHERE code = 'RICE_FLOUR_PULSES' LIMIT 1").get() as { id: number };
    const lpgCat = db.prepare("SELECT id FROM expense_categories WHERE code = 'LPG_FUEL' LIMIT 1").get() as { id: number };

    db.prepare(`
      INSERT INTO expenses (business_id, branch_id, category_id, supplier_id, expense_date, amount, payment_method, paid_status, paid_amount, description, approval_status, approved_by, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'bank_transfer', 'partial', ?, ?, 'approved', ?, ?, ?, ?)
    `).run(biz1Id, branch1Id, riceCat.id, sup1Id, addDaysISO(today, -3), 8500, 4000, 'Monthly rice & wheat purchase (₹4,500 credit due)', owner1Id, staff2Id, now, now);

    db.prepare(`
      INSERT INTO expenses (business_id, branch_id, category_id, expense_date, amount, payment_method, paid_status, paid_amount, description, approval_status, approved_by, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'upi', 'paid', ?, 'Commercial LPG cylinders x2', 'approved', ?, ?, ?, ?)
    `).run(biz1Id, branch1Id, lpgCat.id, addDaysISO(today, -1), 3600, 3600, owner1Id, owner1Id, now, now);

    // 13. Marketplace Listings
    const insList = db.prepare(`
      INSERT INTO marketplace_listings (business_id, is_published, is_accepting_customers, featured_rank, headline, highlights_json, starting_price, meal_types_json, dietary_tags_json, service_timings, trial_available, trial_price, photos_json, views_count, updated_at)
      VALUES (?, 1, 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `);
    insList.run(
      biz1Id,
      1,
      'Homestyle Pure-Veg Thali & Student Tiffins in Dharampeth',
      JSON.stringify(['Pure Veg Kitchen', '3-Day Trial Available', 'Sunday Special Feast', 'Near VNIT & Dharampeth']),
      1800,
      JSON.stringify(['lunch', 'dinner']),
      JSON.stringify(['veg', 'jain']),
      '12:00 PM - 02:30 PM & 07:30 PM - 10:00 PM',
      120,
      JSON.stringify([]),
      148,
      now
    );
    insList.run(
      biz2Id,
      0,
      'Full 4-Meal Hostel Dining Hall in Manish Nagar',
      JSON.stringify(['4 Meals Daily', 'Spacious Dining Hall', 'Veg & Separate Egg Counter']),
      4200,
      JSON.stringify(['breakfast', 'lunch', 'snacks', 'dinner']),
      JSON.stringify(['veg', 'egg', 'veg_nonveg']),
      '07:30 AM - 10:00 PM',
      90,
      JSON.stringify([]),
      92,
      now
    );

    // 14. Marketplace Enquiry + Verified Acquisition Fee example
    const enq1Id = Number(
      db.prepare(`
        INSERT INTO enquiries (enquiry_code, business_id, branch_id, customer_user_id, customer_name, customer_phone, customer_email, meal_plan_id, enquiry_type, preferred_start_date, message, referral_source, status, converted_customer_id, converted_at, attribution_expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'Aarav Patil', '9823055555', 'aarav@student.local', ?, 'trial_request', ?, 'Looking for monthly veg lunch + dinner near VNIT.', 'marketplace_search', 'converted', ?, ?, ?, ?, ?)
      `).run(generateCode('ENQ'), biz1Id, branch1Id, custUser1Id, plan1FullId, addDaysISO(today, -15), cust1Id, addDaysISO(today, -15) + 'T12:00:00Z', addDaysISO(today, 15), addDaysISO(today, -16) + 'T09:00:00Z', now).lastInsertRowid
    );

    db.prepare(`
      INSERT INTO acquisition_fees (fee_number, business_id, enquiry_id, customer_id, policy_model, billing_month, base_amount, adjustment_amount, final_amount, verification_status, payment_status, owner_confirmed_at, customer_confirmed_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'one_time_100', ?, 100, 0, 100, 'verified_payable', 'pending', ?, ?, ?, ?)
    `).run(generateCode('ACQ'), biz1Id, enq1Id, cust1Id, monthPrefix, now, now, now, now);

    // 15. Approved Review
    db.prepare(`
      INSERT INTO reviews (business_id, user_id, customer_id, rating, title, comment, moderation_status, owner_response, owner_responded_at, moderated_by, moderated_at, created_at, updated_at)
      VALUES (?, ?, ?, 5, 'Clean kitchen and tasty rotis', 'Consistent homestyle taste every day near Dharampeth. Easy billing receipts.', 'approved', 'Thank you Aarav! Happy to serve you.', ?, ?, ?, ?, ?)
    `).run(biz1Id, custUser1Id, cust1Id, now, adminId, now, now, now);
  });

  return { seeded: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = seedDatabase();
  console.log(res.seeded ? 'Seed data inserted.' : 'Database already contains users; skipping seed.');
}
