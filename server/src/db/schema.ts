export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_complete_mess_saas_and_marketplace_schema',
    sql: `
-- 1. USERS & AUTHENTICATION
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('super_admin','owner','staff','customer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','deleted','pending')),
  email_verified INTEGER NOT NULL DEFAULT 0,
  phone_verified INTEGER NOT NULL DEFAULT 0,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  terms_accepted_at TEXT,
  privacy_accepted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_role TEXT NOT NULL DEFAULT 'all' CHECK(target_role IN ('all','owner','staff','customer')),
  is_active INTEGER NOT NULL DEFAULT 1,
  starts_at TEXT,
  ends_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

-- 2. SAAS PLANS & BUSINESSES
CREATE TABLE IF NOT EXISTS saas_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  monthly_price DECIMAL(12,2) NOT NULL,
  annual_price DECIMAL(12,2) NOT NULL,
  customer_limit INTEGER NOT NULL,
  staff_limit INTEGER NOT NULL,
  branch_limit INTEGER NOT NULL,
  trial_days INTEGER NOT NULL DEFAULT 14,
  grace_period_days INTEGER NOT NULL DEFAULT 7,
  features_json TEXT NOT NULL,
  cancellation_policy TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS businesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK(category IN ('mess','hostel_mess','pg_mess','tiffin','canteen')),
  description TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL,
  locality TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Nagpur',
  state TEXT NOT NULL DEFAULT 'Maharashtra',
  pin_code TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  service_area TEXT NOT NULL DEFAULT '',
  operating_hours_json TEXT NOT NULL DEFAULT '{}',
  logo_url TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved','rejected','suspended','deactivated')),
  verified_badge INTEGER NOT NULL DEFAULT 0,
  rejection_reason TEXT,
  billing_cycle_day INTEGER NOT NULL DEFAULT 1,
  default_due_days INTEGER NOT NULL DEFAULT 5,
  proration_enabled INTEGER NOT NULL DEFAULT 1,
  attendance_rules_json TEXT NOT NULL DEFAULT '{"allowSelfCheckIn":false,"allowLateMinutes":30,"cancellationCutoffMinutes":120}',
  cancellation_policy TEXT NOT NULL DEFAULT '7 days notice required for subscription cancellation. Refundable deposit returned after clearing dues.',
  accepted_acquisition_policy_at TEXT,
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  onboarding_step INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_businesses_owner ON businesses(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_businesses_status ON businesses(approval_status);
CREATE INDEX IF NOT EXISTS idx_businesses_city_locality ON businesses(city, locality, pin_code);

CREATE TABLE IF NOT EXISTS business_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','rejected')),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  phone TEXT,
  address TEXT NOT NULL,
  locality TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Nagpur',
  pin_code TEXT NOT NULL,
  is_main INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, code)
);
CREATE INDEX IF NOT EXISTS idx_branches_business ON branches(business_id);

CREATE TABLE IF NOT EXISTS business_memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_role TEXT NOT NULL CHECK(staff_role IN ('owner','accountant','attendance_manager','kitchen_manager','branch_manager','general_staff')),
  permissions_json TEXT NOT NULL,
  invited_contact TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','invited','deactivated')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON business_memberships(user_id);

CREATE TABLE IF NOT EXISTS business_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  saas_plan_id INTEGER NOT NULL REFERENCES saas_plans(id),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK(billing_cycle IN ('monthly','annual')),
  status TEXT NOT NULL DEFAULT 'trial' CHECK(status IN ('trial','active','overdue','grace','cancelled','expired','suspended')),
  price_amount DECIMAL(12,2) NOT NULL,
  trial_ends_at TEXT,
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  grace_ends_at TEXT,
  cancel_requested_at TEXT,
  cancelled_at TEXT,
  cancellation_reason TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_biz_subs_business ON business_subscriptions(business_id);

CREATE TABLE IF NOT EXISTS saas_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  business_subscription_id INTEGER REFERENCES business_subscriptions(id),
  invoice_type TEXT NOT NULL CHECK(invoice_type IN ('subscription','acquisition_fee')),
  period_start TEXT,
  period_end TEXT,
  subtotal DECIMAL(12,2) NOT NULL,
  discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(12,2) NOT NULL,
  paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK(status IN ('unpaid','partial','paid','overdue','void','refunded')),
  due_date TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_saas_invoices_biz ON saas_invoices(business_id, invoice_type);

CREATE TABLE IF NOT EXISTS saas_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  saas_invoice_id INTEGER NOT NULL REFERENCES saas_invoices(id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  amount DECIMAL(12,2) NOT NULL,
  payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','upi','bank_transfer','razorpay','adjustment')),
  verification_type TEXT NOT NULL CHECK(verification_type IN ('manual_recorded','gateway_verified')),
  gateway_provider TEXT,
  gateway_order_id TEXT,
  gateway_payment_id TEXT,
  idempotency_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'succeeded' CHECK(status IN ('pending','succeeded','failed','refunded')),
  reference_no TEXT,
  notes TEXT,
  recorded_by INTEGER REFERENCES users(id),
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 3. CUSTOMERS, MEAL PLANS, SUBSCRIPTIONS, INVOICES, PAYMENTS
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  emergency_contact_name TEXT,
  emergency_contact_phone TEXT,
  emergency_contact_reason TEXT,
  joining_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','overdue','discontinued','archived')),
  dietary_preference TEXT NOT NULL DEFAULT 'veg',
  notes TEXT,
  qr_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE(business_id, customer_code)
);
CREATE INDEX IF NOT EXISTS idx_customers_biz_branch ON customers(business_id, branch_id, status);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(business_id, phone);
CREATE INDEX IF NOT EXISTS idx_customers_user ON customers(user_id);

CREATE TABLE IF NOT EXISTS customer_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  author_user_id INTEGER REFERENCES users(id),
  note_type TEXT NOT NULL DEFAULT 'note' CHECK(note_type IN ('note','call','whatsapp','email','system')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meal_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  plan_type TEXT NOT NULL CHECK(plan_type IN ('daily','weekly','monthly','custom','trial')),
  duration_days INTEGER NOT NULL,
  meals_included_json TEXT NOT NULL,
  dietary_type TEXT NOT NULL DEFAULT 'veg' CHECK(dietary_type IN ('veg','non_veg','veg_nonveg','jain','egg')),
  price DECIMAL(12,2) NOT NULL,
  deposit_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  extra_meal_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  meal_limit INTEGER,
  allow_proration INTEGER NOT NULL DEFAULT 1,
  is_trial INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meal_plans_biz ON meal_plans(business_id, is_active);

CREATE TABLE IF NOT EXISTS customer_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  meal_plan_id INTEGER NOT NULL REFERENCES meal_plans(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','expired','cancelled','overdue')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  base_price DECIMAL(12,2) NOT NULL,
  prorated_amount DECIMAL(12,2) NOT NULL,
  discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  deposit_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  final_amount DECIMAL(12,2) NOT NULL,
  meals_remaining INTEGER,
  paused_from TEXT,
  paused_until TEXT,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  cancellation_reason TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cust_subs_biz_cust ON customer_subscriptions(business_id, customer_id, status);

CREATE TABLE IF NOT EXISTS customer_subscription_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_subscription_id INTEGER NOT NULL REFERENCES customer_subscriptions(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  from_plan_id INTEGER REFERENCES meal_plans(id),
  to_plan_id INTEGER REFERENCES meal_plans(id),
  details_json TEXT,
  actor_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_subscription_id INTEGER REFERENCES customer_subscriptions(id),
  billing_period_start TEXT NOT NULL,
  billing_period_end TEXT NOT NULL,
  subtotal DECIMAL(12,2) NOT NULL,
  discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  credit_adjustment DECIMAL(12,2) NOT NULL DEFAULT 0,
  tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  total_amount DECIMAL(12,2) NOT NULL,
  paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  balance_due DECIMAL(12,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK(status IN ('unpaid','partial','paid','overdue','cancelled','refunded')),
  due_date TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_cust ON invoices(business_id, customer_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_due ON invoices(business_id, due_date, status);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK(item_type IN ('subscription','deposit','extra_meal','guest_meal','discount','adjustment')),
  description TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit_price DECIMAL(12,2) NOT NULL,
  total_price DECIMAL(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_number TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  amount DECIMAL(12,2) NOT NULL,
  payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','upi','bank_transfer','razorpay','advance_credit')),
  verification_status TEXT NOT NULL CHECK(verification_status IN ('recorded_manual','customer_claimed_unverified','gateway_verified','failed','refunded')),
  is_advance INTEGER NOT NULL DEFAULT 0,
  gateway_provider TEXT,
  gateway_order_id TEXT,
  gateway_payment_id TEXT,
  gateway_signature_verified INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  transaction_ref TEXT,
  reconciled INTEGER NOT NULL DEFAULT 0,
  reconciled_at TEXT,
  notes TEXT,
  recorded_by INTEGER REFERENCES users(id),
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_biz_date ON payments(business_id, paid_at);
CREATE INDEX IF NOT EXISTS idx_payments_cust ON payments(customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);

CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  invoice_id INTEGER REFERENCES invoices(id),
  amount DECIMAL(12,2) NOT NULL,
  reason TEXT NOT NULL,
  refund_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processed' CHECK(status IN ('pending','processed','failed')),
  gateway_refund_id TEXT,
  approved_by INTEGER REFERENCES users(id),
  processed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  signature_valid INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL
);

-- 4. ATTENDANCE, LEAVES, MENUS, ANNOUNCEMENTS
CREATE TABLE IF NOT EXISTS attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  attendance_date TEXT NOT NULL,
  meal_slot TEXT NOT NULL CHECK(meal_slot IN ('breakfast','lunch','snacks','dinner')),
  status TEXT NOT NULL CHECK(status IN ('present','absent','paused','leave')),
  check_in_method TEXT NOT NULL CHECK(check_in_method IN ('manual','bulk','qr_scan','self_checkin','leave_auto')),
  is_late INTEGER NOT NULL DEFAULT 0,
  marked_by INTEGER REFERENCES users(id),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, customer_id, attendance_date, meal_slot)
);
CREATE INDEX IF NOT EXISTS idx_attendance_biz_date ON attendance_records(business_id, branch_id, attendance_date);

CREATE TABLE IF NOT EXISTS extra_meal_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  meal_date TEXT NOT NULL,
  meal_slot TEXT NOT NULL CHECK(meal_slot IN ('breakfast','lunch','snacks','dinner')),
  meal_kind TEXT NOT NULL CHECK(meal_kind IN ('extra_meal','guest_meal')),
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price DECIMAL(12,2) NOT NULL,
  total_price DECIMAL(12,2) NOT NULL,
  guest_name TEXT,
  payment_status TEXT NOT NULL DEFAULT 'billed' CHECK(payment_status IN ('paid_cash','paid_upi','billed')),
  recorded_by INTEGER REFERENCES users(id),
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leave_pause_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK(request_type IN ('leave','meal_pause')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  meal_slots_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  reviewed_by INTEGER REFERENCES users(id),
  review_notes TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  attendance_date TEXT NOT NULL,
  meal_slot TEXT NOT NULL CHECK(meal_slot IN ('breakfast','lunch','snacks','dinner')),
  requested_status TEXT NOT NULL CHECK(requested_status IN ('present','absent','leave')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  menu_date TEXT,
  day_of_week INTEGER,
  is_template INTEGER NOT NULL DEFAULT 0,
  template_name TEXT,
  meal_slot TEXT NOT NULL CHECK(meal_slot IN ('breakfast','lunch','snacks','dinner')),
  items_json TEXT NOT NULL,
  photo_url TEXT,
  is_published INTEGER NOT NULL DEFAULT 1,
  publish_at TEXT,
  public_visible INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_menus_biz_date ON menus(business_id, branch_id, menu_date);

CREATE TABLE IF NOT EXISTS menu_change_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  menu_id INTEGER NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  changed_by INTEGER REFERENCES users(id),
  summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id),
  target_customer_id INTEGER REFERENCES customers(id),
  category TEXT NOT NULL CHECK(category IN ('general','holiday','closure','special_meal','price_change')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  effective_date TEXT,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS announcement_reads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  UNIQUE(announcement_id, user_id)
);

-- 5. ACCOUNTING, EXPENSES, SUPPLIERS, INVENTORY
CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  is_ingredient INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id),
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  gstin TEXT,
  opening_balance DECIMAL(12,2) NOT NULL DEFAULT 0,
  current_balance DECIMAL(12,2) NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  expense_date TEXT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','upi','bank_transfer','credit')),
  paid_status TEXT NOT NULL DEFAULT 'paid' CHECK(paid_status IN ('paid','unpaid','partial')),
  paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  description TEXT NOT NULL,
  bill_attachment_path TEXT,
  is_recurring INTEGER NOT NULL DEFAULT 0,
  recurring_interval TEXT,
  approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('approved','pending','rejected')),
  approved_by INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_biz_date ON expenses(business_id, branch_id, expense_date);

CREATE TABLE IF NOT EXISTS accounting_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  entry_date TEXT NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id INTEGER NOT NULL,
  debit_account TEXT NOT NULL,
  credit_account TEXT NOT NULL,
  amount DECIMAL(12,2) NOT NULL,
  description TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_acct_biz_date ON accounting_entries(business_id, entry_date);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  sku TEXT,
  category TEXT NOT NULL DEFAULT 'Ingredients',
  unit TEXT NOT NULL CHECK(unit IN ('kg','g','litre','ml','piece','packet','bag')),
  current_stock REAL NOT NULL DEFAULT 0,
  low_stock_threshold REAL NOT NULL DEFAULT 5,
  avg_unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
  allow_negative INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inv_biz_branch ON inventory_items(business_id, branch_id);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  po_number TEXT NOT NULL UNIQUE,
  order_date TEXT NOT NULL,
  expected_date TEXT,
  status TEXT NOT NULL DEFAULT 'ordered' CHECK(status IN ('draft','ordered','received','cancelled')),
  total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  paid_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  bill_number TEXT,
  bill_attachment_path TEXT,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  quantity REAL NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  total_price DECIMAL(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL CHECK(movement_type IN ('opening','purchase','consumption','wastage','adjustment')),
  quantity_delta REAL NOT NULL,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0,
  stock_after REAL NOT NULL,
  reference_type TEXT,
  reference_id INTEGER,
  reason TEXT,
  approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('approved','pending','rejected')),
  approved_by INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_mov_item ON stock_movements(inventory_item_id, created_at);

-- 6. MARKETPLACE, ENQUIRIES, REFERRALS, ACQUISITION FEES, REVIEWS, COMPLAINTS, SUPPORT, NOTIFICATIONS
CREATE TABLE IF NOT EXISTS marketplace_listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
  is_published INTEGER NOT NULL DEFAULT 0,
  is_accepting_customers INTEGER NOT NULL DEFAULT 1,
  featured_rank INTEGER NOT NULL DEFAULT 0,
  featured_until TEXT,
  headline TEXT NOT NULL DEFAULT '',
  highlights_json TEXT NOT NULL DEFAULT '[]',
  starting_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  meal_types_json TEXT NOT NULL DEFAULT '["lunch","dinner"]',
  dietary_tags_json TEXT NOT NULL DEFAULT '["veg"]',
  service_timings TEXT NOT NULL DEFAULT '08:00 AM - 10:00 PM',
  trial_available INTEGER NOT NULL DEFAULT 1,
  trial_price DECIMAL(12,2) NOT NULL DEFAULT 0,
  photos_json TEXT NOT NULL DEFAULT '[]',
  views_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_favourites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, business_id)
);

CREATE TABLE IF NOT EXISTS enquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enquiry_code TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  branch_id INTEGER REFERENCES branches(id),
  customer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  meal_plan_id INTEGER REFERENCES meal_plans(id),
  enquiry_type TEXT NOT NULL CHECK(enquiry_type IN ('enquiry','trial_request','join_request')),
  preferred_start_date TEXT,
  message TEXT,
  referral_source TEXT NOT NULL DEFAULT 'marketplace_profile',
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','trial_requested','trial_scheduled','trial_completed','converted','not_converted','cancelled','disputed')),
  trial_scheduled_at TEXT,
  owner_notes TEXT,
  converted_customer_id INTEGER REFERENCES customers(id),
  converted_at TEXT,
  attribution_expires_at TEXT NOT NULL,
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  duplicate_of_enquiry_id INTEGER REFERENCES enquiries(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_enquiries_biz ON enquiries(business_id, status);
CREATE INDEX IF NOT EXISTS idx_enquiries_phone ON enquiries(business_id, customer_phone);

CREATE TABLE IF NOT EXISTS acquisition_fees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fee_number TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  enquiry_id INTEGER REFERENCES enquiries(id) ON DELETE SET NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  policy_model TEXT NOT NULL CHECK(policy_model IN ('one_time_100','monthly_active_20')),
  billing_month TEXT,
  base_amount DECIMAL(12,2) NOT NULL,
  adjustment_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  final_amount DECIMAL(12,2) NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(verification_status IN ('pending_verification','verified_payable','excluded_existing_customer','excluded_duplicate','excluded_unpaid_cancelled','disputed','reversed','waived')),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending','invoiced','paid','reversed')),
  saas_invoice_id INTEGER REFERENCES saas_invoices(id),
  owner_confirmed_at TEXT,
  customer_confirmed_at TEXT,
  dispute_reason TEXT,
  dispute_evidence TEXT,
  admin_resolution_notes TEXT,
  resolved_by INTEGER REFERENCES users(id),
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, customer_id, policy_model, billing_month)
);
CREATE INDEX IF NOT EXISTS idx_acq_fees_biz ON acquisition_fees(business_id, verification_status);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id),
  rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
  title TEXT NOT NULL,
  comment TEXT NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK(moderation_status IN ('pending','approved','rejected','flagged')),
  owner_response TEXT,
  owner_responded_at TEXT,
  reported_reason TEXT,
  moderated_by INTEGER REFERENCES users(id),
  moderated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(business_id, user_id)
);

CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  complaint_code TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_id INTEGER REFERENCES customers(id),
  category TEXT NOT NULL CHECK(category IN ('hygiene','food_quality','billing','behavior','listing_mismatch','other')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  attachment_path TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','resolved','dismissed')),
  resolution_notes TEXT,
  assigned_to INTEGER REFERENCES users(id),
  resolved_by INTEGER REFERENCES users(id),
  resolved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id INTEGER REFERENCES businesses(id),
  subject TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','waiting_user','resolved','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_user_id INTEGER NOT NULL REFERENCES users(id),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_url TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('in_app','email','whatsapp','web_push')),
  recipient TEXT,
  status TEXT NOT NULL CHECK(status IN ('delivered','skipped_unconfigured','failed','retrying')),
  attempts INTEGER NOT NULL DEFAULT 1,
  provider_message_id TEXT,
  error_message TEXT,
  last_attempt_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  in_app_enabled INTEGER NOT NULL DEFAULT 1,
  email_enabled INTEGER NOT NULL DEFAULT 1,
  whatsapp_enabled INTEGER NOT NULL DEFAULT 0,
  push_enabled INTEGER NOT NULL DEFAULT 0,
  fee_reminders INTEGER NOT NULL DEFAULT 1,
  menu_updates INTEGER NOT NULL DEFAULT 1,
  announcements INTEGER NOT NULL DEFAULT 1,
  marketing_opt_in INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 7. AUDIT LOGS, SECURITY EVENTS, PRIVACY REQUESTS
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id),
  business_id INTEGER REFERENCES businesses(id),
  branch_id INTEGER REFERENCES branches(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_biz ON audit_logs(business_id, created_at);

CREATE TABLE IF NOT EXISTS security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info','warning','high','critical')),
  ip_address TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id INTEGER REFERENCES businesses(id),
  request_type TEXT NOT NULL CHECK(request_type IN ('data_export','account_deletion','business_cancellation')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','completed','rejected')),
  notes TEXT,
  handled_by INTEGER REFERENCES users(id),
  handled_at TEXT,
  created_at TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    name: 'add_web_push_subscriptions_table',
    sql: `
CREATE TABLE IF NOT EXISTS web_push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON web_push_subscriptions(user_id);
`,
  },  {
    version: 3,
    name: 'marketplace_reviews_and_bookings',
    sql: `
ALTER TABLE marketplace_listings ADD COLUMN submitted_at TEXT;
UPDATE marketplace_listings SET submitted_at = updated_at
WHERE business_id IN (SELECT id FROM businesses WHERE approval_status = 'pending' AND onboarding_completed = 1);
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  booking_code TEXT NOT NULL UNIQUE,
  business_id INTEGER NOT NULL REFERENCES businesses(id),
  customer_user_id INTEGER NOT NULL REFERENCES users(id),
  meal_plan_id INTEGER NOT NULL REFERENCES meal_plans(id),
  customer_id INTEGER REFERENCES customers(id),
  subscription_id INTEGER UNIQUE REFERENCES customer_subscriptions(id),
  payment_id INTEGER UNIQUE REFERENCES payments(id),
  enquiry_id INTEGER REFERENCES enquiries(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  preferred_start_date TEXT NOT NULL,
  duration_days INTEGER NOT NULL,
  plan_price DECIMAL(12,2) NOT NULL,
  deposit_amount DECIMAL(12,2) NOT NULL,
  plan_name TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','upi','bank_transfer')),
  customer_notes TEXT,
  rejection_reason TEXT,
  booking_status TEXT NOT NULL DEFAULT 'pending' CHECK(booking_status IN
    ('pending','accepted','rejected','payment_pending','confirmed','active','completed','cancelled','expired')),
  terms_accepted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  accepted_at TEXT,
  confirmed_at TEXT,
  cancelled_at TEXT
);
CREATE UNIQUE INDEX bookings_open ON bookings(business_id, customer_user_id)
  WHERE booking_status IN ('pending','accepted','payment_pending','confirmed','active');
CREATE UNIQUE INDEX bookings_open_phone ON bookings(business_id, customer_phone)
  WHERE booking_status IN ('pending','accepted','payment_pending','confirmed','active');
CREATE INDEX bookings_customer ON bookings(customer_user_id, id);
CREATE INDEX bookings_business ON bookings(business_id, booking_status, created_at);
`,
  },
  {
    version: 4,
    name: 'retire_starter_and_update_customer_limits',
    sql: `
UPDATE saas_plans SET is_active=0 WHERE code='starter';
UPDATE saas_plans SET customer_limit=150, features_json=replace(features_json,'Everything in Starter','Core mess management') WHERE code='business';
UPDATE saas_plans SET customer_limit=350, features_json=replace(features_json,'2,500 active customers','350 active customers') WHERE code='growth_multi';
`,
  },
];
