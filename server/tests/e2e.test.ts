import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';

// Point DB and secrets to temporary test environment BEFORE importing app modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messbridge-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_123';
process.env.RAZORPAY_KEY_SECRET = 'test_key_secret_123';
process.env.NODE_ENV = 'test';

const { config } = await import('../src/config.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { seedDatabase } = await import('../src/db/seed.js');
const { getDb, closeDb } = await import('../src/db/connection.js');
const { createApp } = await import('../src/app.js');

type ExpressApp = ReturnType<typeof createApp>;

function dispatchToApp(
  app: ExpressApp,
  urlPath: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; headers: http.OutgoingHttpHeaders; rawBody: Buffer }> {
  return new Promise((resolve, reject) => {
    const reqSocket = new PassThrough() as PassThrough & { remoteAddress?: string; destroy?: () => void };
    reqSocket.remoteAddress = '127.0.0.1';

    const req = new http.IncomingMessage(reqSocket as unknown as import('node:net').Socket);
    req.method = (init.method || 'GET').toUpperCase();
    req.url = urlPath;
    req.headers = {};
    if (init.headers) {
      for (const [k, v] of Object.entries(init.headers)) {
        req.headers[k.toLowerCase()] = v;
      }
    }

    const bodyBuf = init.body ? Buffer.from(init.body, 'utf8') : null;
    if (bodyBuf && !req.headers['content-length']) {
      req.headers['content-length'] = String(bodyBuf.length);
    }

    const resSocket = new PassThrough();
    const rawOutChunks: Buffer[] = [];
    resSocket.on('data', (chunk: Buffer) => rawOutChunks.push(chunk));

    const res = new http.ServerResponse(req);
    res.assignSocket(resSocket as unknown as import('node:net').Socket);

    res.on('finish', () => {
      const fullRaw = Buffer.concat(rawOutChunks);
      // HTTP/1.1 response header separator \r\n\r\n
      const sepIdx = fullRaw.indexOf('\r\n\r\n');
      const rawBody = sepIdx >= 0 ? fullRaw.subarray(sepIdx + 4) : fullRaw;
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        rawBody,
      });
    });

    res.on('error', reject);
    app(req, res);

    if (bodyBuf) req.push(bodyBuf);
    req.push(null);
  });
}

class TestClient {
  app: ExpressApp;
  cookie = '';
  csrfToken = '';

  constructor(app: ExpressApp) {
    this.app = app;
  }

  async req(urlPath: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
    const headers: Record<string, string> = { ...(init.headers || {}) };
    if (this.cookie) headers['cookie'] = this.cookie;
    if (this.csrfToken && init.method && init.method !== 'GET') {
      headers['x-csrf-token'] = this.csrfToken;
    }
    if (init.body && !headers['content-type']) {
      headers['content-type'] = 'application/json';
    }

    const res = await dispatchToApp(this.app, urlPath, { ...init, headers });
    const setCookieHeader = res.headers['set-cookie'];
    const setCookieList = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [String(setCookieHeader)] : [];
    for (const sc of setCookieList) {
      const m = sc.match(/mb_session=[^;]+/);
      if (m) this.cookie = m[0];
    }

    const contentType = String(res.headers['content-type'] || '');
    let body: unknown;
    if (contentType.includes('application/json')) {
      body = JSON.parse(res.rawBody.toString('utf8'));
      if (body && typeof body === 'object' && 'csrfToken' in body && (body as { csrfToken?: string }).csrfToken) {
        this.csrfToken = (body as { csrfToken: string }).csrfToken;
      }
    } else if (contentType.includes('application/pdf')) {
      body = res.rawBody;
    } else {
      body = res.rawBody.toString('utf8');
    }
    return { status: res.status, body, headers: res.headers };
  }
}

let app: ExpressApp;

test.before(() => {
  runMigrations();
  seedDatabase(getDb(), 'test-admin-fixture-password');
  app = createApp();
});

test.after(() => {
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('End-to-End Mess SaaS, Marketplace, RBAC, Billing, Inventory, Accounting & Webhook scenarios', async () => {
  const owner = new TestClient(app);
  const admin = new TestClient(app);
  const student = new TestClient(app);
  const staff = new TestClient(app);
  const outsiderOwner = new TestClient(app);

  // 1. Login Super Admin (seeded)
  const admLogin = await admin.req('/api/auth/admin/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'admin@messbridge.local', password: 'test-admin-fixture-password' }),
  });
  assert.equal(admLogin.status, 200);

  // 2. Register new Mess Owner + create business
  const regOwner = await owner.req('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      fullName: 'Kiran Deshpande',
      email: 'kiran@sadar.local',
      phone: '9823111000',
      password: 'Password@123',
      role: 'owner',
      acceptTerms: true,
    }),
  });
  assert.equal(regOwner.status, 201);

  const bizRes = await owner.req('/api/businesses/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Sadar Tiffin Kitchen',
      category: 'tiffin',
      description: 'Fresh pure veg tiffin in Sadar Nagpur',
      phone: '9823111000',
      email: 'kitchen@sadartiffin.local',
      address: '10 Kingsway, Sadar',
      locality: 'Sadar',
      city: 'Nagpur',
      state: 'Maharashtra',
      pinCode: '440001',
      planCode: 'business',
      acceptTerms: true,
      acceptAcquisitionPolicy: true,
    }),
  });
  assert.equal(bizRes.status, 201);
  const bizId = (bizRes.body as { id: number; slug: string }).id;
  const bizSlug = (bizRes.body as { slug: string }).slug;

  // Duplicate business registration prevented
  const dupBiz = await owner.req('/api/businesses/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Sadar Tiffin Kitchen',
      category: 'tiffin',
      phone: '9823111000',
      email: 'kitchen@sadartiffin.local',
      address: '10 Kingsway, Sadar',
      locality: 'Sadar',
      city: 'Nagpur',
      state: 'Maharashtra',
      pinCode: '440001',
      planCode: 'business',
      acceptTerms: true,
      acceptAcquisitionPolicy: true,
    }),
  });
  assert.equal(dupBiz.status, 409);

  // 3. Complete and submit onboarding; pending listings stay private.
  assert.equal((await owner.req(`/api/businesses/${bizId}/settings`, {
    method: 'PUT', body: JSON.stringify({ onboardingCompleted: true }),
  })).status, 200);
  assert.equal((await owner.req(`/api/businesses/${bizId}/marketplace/submit`, { method: 'POST' })).status, 200);
  assert.equal((await owner.req(`/api/marketplace/listings/${bizSlug}`)).status, 404);
  assert.equal((await owner.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST', body: JSON.stringify({ approvalStatus: 'approved' }),
  })).status, 403);

  const reviewDetails = await admin.req(`/api/admin/businesses/${bizId}/details`);
  assert.equal(reviewDetails.status, 200);
  assert.ok((reviewDetails.body as { business: { submitted_at: string } }).business.submitted_at);
  const reject = await admin.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST', body: JSON.stringify({ approvalStatus: 'rejected', requestChanges: true, reason: 'Verify the street address' }),
  });
  assert.equal(reject.status, 200);
  assert.equal((await owner.req(`/api/marketplace/listings/${bizSlug}`)).status, 404);
  assert.equal((await owner.req(`/api/businesses/${bizId}/settings`, {
    method: 'PUT', body: JSON.stringify({ address: '10 Kingsway Road, Sadar', latitude: 21.159, longitude: 79.079 }),
  })).status, 200);
  assert.equal((await owner.req(`/api/businesses/${bizId}/marketplace/submit`, { method: 'POST' })).status, 200);

  // Super Admin approves & publishes the listing.
  const appRes = await admin.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST',
    body: JSON.stringify({ approvalStatus: 'approved', verifiedBadge: true }),
  });
  assert.equal(appRes.status, 200);

  assert.equal((await owner.req(`/api/marketplace/listings/${bizSlug}`)).status, 200);

  // Update public listing preferences
  const pubMkt = await owner.req(`/api/businesses/${bizId}/marketplace`, {
    method: 'PUT',
    body: JSON.stringify({ isPublished: true, isAcceptingCustomers: true, trialAvailable: true, trialPrice: 110 }),
  });
  assert.equal(pubMkt.status, 200);

  // 4. Create Meal Plan
  const planRes = await owner.req(`/api/businesses/${bizId}/meal-plans`, {
    method: 'POST',
    body: JSON.stringify({
      name: 'Monthly Lunch + Dinner',
      planType: 'monthly',
      durationDays: 30,
      mealsIncluded: ['lunch', 'dinner'],
      dietaryType: 'veg',
      price: 3000,
      depositAmount: 500,
      allowProration: true,
    }),
  });
  assert.equal(planRes.status, 201);
  const planId = (planRes.body as { mealPlan: { id: number } }).mealPlan.id;

  // 5. Register Customer & assign subscription -> generates invoice
  const custRes = await owner.req(`/api/businesses/${bizId}/customers`, {
    method: 'POST',
    body: JSON.stringify({
      fullName: 'Meera Kulkarni',
      phone: '9823222000',
      email: 'meera@student.local',
      dietaryPreference: 'veg',
    }),
  });
  assert.equal(custRes.status, 201);
  const cust = (custRes.body as { customer: { id: number; qr_token: string } }).customer;

  // CSV import validation test (1 valid, 1 invalid)
  const csvRes = await owner.req(`/api/businesses/${bizId}/customers/import/csv`, {
    method: 'POST',
    body: JSON.stringify({
      csvText: 'full_name,phone\nValid User,9823333000\nX,badphone',
    }),
  });
  assert.equal(csvRes.status, 200);
  assert.equal((csvRes.body as { importedCount: number; invalidCount: number }).importedCount, 1);
  assert.equal((csvRes.body as { invalidCount: number }).invalidCount, 1);

  const subRes = await owner.req(`/api/businesses/${bizId}/subscriptions`, {
    method: 'POST',
    body: JSON.stringify({ customerId: cust.id, mealPlanId: planId, generateInvoice: true }),
  });
  assert.equal(subRes.status, 201);
  const invoice = (subRes.body as { invoice: { id: number; total_amount: number } }).invoice;
  assert.equal(invoice.total_amount, 3500);

  // 6 & 7 & 8. Partial cash payment -> remaining balance exact -> full payment -> cash NOT labeled gateway_verified
  const pay1 = await owner.req(`/api/businesses/${bizId}/payments`, {
    method: 'POST',
    body: JSON.stringify({
      customerId: cust.id,
      invoiceId: invoice.id,
      amount: 1500,
      paymentMethod: 'cash',
      transactionRef: 'CASH-1',
    }),
  });
  assert.equal(pay1.status, 201);
  const p1 = (pay1.body as { payment: { id: number; verification_status: string } }).payment;
  assert.equal(p1.verification_status, 'recorded_manual');

  const invList1 = await owner.req(`/api/businesses/${bizId}/invoices`);
  const foundInv1 = (invList1.body as { invoices: Array<{ id: number; balance_due: number; status: string }> }).invoices.find(
    (i) => i.id === invoice.id
  )!;
  assert.equal(foundInv1.balance_due, 2000);
  assert.equal(foundInv1.status, 'partial');

  // Remaining full payment
  const pay2 = await owner.req(`/api/businesses/${bizId}/payments`, {
    method: 'POST',
    body: JSON.stringify({ customerId: cust.id, invoiceId: invoice.id, amount: 2000, paymentMethod: 'upi' }),
  });
  assert.equal(pay2.status, 201);

  // PDF Receipt check
  const rcpPdf = await owner.req(`/api/businesses/${bizId}/payments/${p1.id}/receipt/pdf`);
  assert.equal(rcpPdf.status, 200);
  assert.ok(Buffer.isBuffer(rcpPdf.body) && (rcpPdf.body as Buffer).subarray(0, 4).toString() === '%PDF');

  // 9 & 10. Attendance + Duplicate QR check-in blocked
  const qr1 = await owner.req(`/api/businesses/${bizId}/attendance/qr-checkin`, {
    method: 'POST',
    body: JSON.stringify({ qrToken: cust.qr_token, mealSlot: 'lunch' }),
  });
  assert.equal(qr1.status, 201);

  const qrDup = await owner.req(`/api/businesses/${bizId}/attendance/qr-checkin`, {
    method: 'POST',
    body: JSON.stringify({ qrToken: cust.qr_token, mealSlot: 'lunch' }),
  });
  assert.equal(qrDup.status, 409);

  // 11. Student registers (auto-links to Meera by phone!) & submits leave request -> owner approves
  const regStud = await student.req('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      fullName: 'Meera Kulkarni',
      phone: '9823222000',
      email: 'meera@student.local',
      password: 'Password@123',
      role: 'customer',
      acceptTerms: true,
    }),
  });
  assert.equal(regStud.status, 201);

  const leaveRes = await student.req('/api/portal/leave-request', {
    method: 'POST',
    body: JSON.stringify({
      customerId: cust.id,
      requestType: 'leave',
      startDate: '2026-12-10',
      endDate: '2026-12-11',
      mealSlots: ['lunch', 'dinner'],
      reason: 'Going home for weekend',
    }),
  });
  assert.equal(leaveRes.status, 201);
  const leaveId = (leaveRes.body as { id: number }).id;

  const revLeave = await owner.req(`/api/businesses/${bizId}/attendance/requests/leave/${leaveId}/review`, {
    method: 'POST',
    body: JSON.stringify({ decision: 'approved' }),
  });
  assert.equal(revLeave.status, 200);

  // 12. Owner publishes menu
  const menuRes = await owner.req(`/api/businesses/${bizId}/menus`, {
    method: 'POST',
    body: JSON.stringify({
      menuDate: '2026-12-08',
      mealSlot: 'lunch',
      items: [{ name: 'Chapati & Paneer', dietary: 'veg', allergens: ['dairy'] }],
      isPublished: true,
      publicVisible: true,
    }),
  });
  assert.equal(menuRes.status, 201);

  // 13. Expense recorded without double-counting income
  const catRes = await owner.req(`/api/businesses/${bizId}/expense-categories`);
  const catId = (catRes.body as { categories: Array<{ id: number }> }).categories[0].id;
  const expRes = await owner.req(`/api/businesses/${bizId}/expenses`, {
    method: 'POST',
    body: JSON.stringify({
      categoryId: catId,
      amount: 1200,
      paymentMethod: 'cash',
      description: 'Groceries purchase',
    }),
  });
  assert.equal(expRes.status, 201);

  const acctRes = await owner.req(`/api/businesses/${bizId}/accounting/summary`);
  assert.equal(acctRes.status, 200);
  const summary = (acctRes.body as { summary: Record<string, number> }).summary;
  assert.equal(summary.collectedPayments, 3500);
  assert.equal(summary.totalApprovedExpenses, 1200);
  assert.equal(summary.estimatedCashProfit, 2300);

  // 14 & 15. Inventory purchase, consumption, wastage & negative stock block
  const invItemRes = await owner.req(`/api/businesses/${bizId}/inventory`, {
    method: 'POST',
    body: JSON.stringify({ name: 'Toor Dal', unit: 'kg', openingStock: 10, lowStockThreshold: 3, avgUnitCost: 130 }),
  });
  assert.equal(invItemRes.status, 201);
  const itemId = (invItemRes.body as { item: { id: number } }).item.id;

  const purMov = await owner.req(`/api/businesses/${bizId}/inventory/${itemId}/movement`, {
    method: 'POST',
    body: JSON.stringify({ movementType: 'purchase', quantity: 5, unitCost: 140, reason: 'Restock' }),
  });
  assert.equal((purMov.body as { stockAfter: number }).stockAfter, 15);

  const consMov = await owner.req(`/api/businesses/${bizId}/inventory/${itemId}/movement`, {
    method: 'POST',
    body: JSON.stringify({ movementType: 'consumption', quantity: 4, reason: 'Daily kitchen prep' }),
  });
  assert.equal((consMov.body as { stockAfter: number }).stockAfter, 11);

  const negMov = await owner.req(`/api/businesses/${bizId}/inventory/${itemId}/movement`, {
    method: 'POST',
    body: JSON.stringify({ movementType: 'wastage', quantity: 50, reason: 'Over-deduction test' }),
  });
  assert.equal(negMov.status, 400);

  // 16-20. Public marketplace discovery, enquiry, duplicate detection, conversion & single ₹100 acquisition fee + dispute
  const mktSearch = await student.req('/api/marketplace/listings?locality=Sadar&pinCode=440001');
  assert.equal(mktSearch.status, 200);
  assert.ok((mktSearch.body as { listings: Array<{ slug: string }> }).listings.some((l) => l.slug === bizSlug));

  const enqRes = await student.req('/api/marketplace/enquiries', {
    method: 'POST',
    body: JSON.stringify({
      businessId: bizId,
      mealPlanId: planId,
      customerName: 'Siddharth Verma',
      customerPhone: '9823444000',
      enquiryType: 'trial_request',
      referralSource: 'marketplace_search',
    }),
  });
  assert.equal(enqRes.status, 201);
  const enqId = (enqRes.body as { enquiry: { id: number } }).enquiry.id;

  // Duplicate enquiry flagged
  const enqDup = await student.req('/api/marketplace/enquiries', {
    method: 'POST',
    body: JSON.stringify({
      businessId: bizId,
      customerName: 'Siddharth Verma',
      customerPhone: '9823444000',
      enquiryType: 'enquiry',
    }),
  });
  assert.equal((enqDup.body as { isDuplicate: boolean }).isDuplicate, true);

  // Convert qualifying enquiry with first payment -> ₹100 verified_payable fee
  const convRes = await owner.req(`/api/businesses/${bizId}/enquiries/${enqId}/convert`, {
    method: 'POST',
    body: JSON.stringify({ mealPlanId: planId, firstPaymentAmount: 3000, paymentMethod: 'upi' }),
  });
  assert.equal(convRes.status, 201);
  const acqFee = (convRes.body as { acquisitionFee: { id: number; final_amount: number; verification_status: string } }).acquisitionFee;
  assert.equal(acqFee.verification_status, 'verified_payable');
  assert.equal(acqFee.final_amount, 100);

  // Dispute & Super Admin resolve
  const dispRes = await owner.req(`/api/businesses/${bizId}/acquisition-fees/${acqFee.id}/dispute`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Customer paid for trial only and withdrew' }),
  });
  assert.equal(dispRes.status, 200);

  const resAdmin = await admin.req(`/api/admin/acquisition-fees/${acqFee.id}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ verificationStatus: 'reversed', adjustmentAmount: 0, reason: 'Verified trial withdrawal with owner' }),
  });
  assert.equal(resAdmin.status, 200);
  assert.equal((resAdmin.body as { finalAmount: number }).finalAmount, 0);

  assert.equal((await admin.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST', body: JSON.stringify({ approvalStatus: 'suspended' }),
  })).status, 400);
  assert.equal((await admin.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST', body: JSON.stringify({ approvalStatus: 'suspended', reason: 'Review in progress' }),
  })).status, 200);
  assert.equal((await student.req(`/api/marketplace/listings/${bizSlug}`)).status, 404);
  assert.equal((await student.req('/api/marketplace/enquiries', {
    method: 'POST', body: JSON.stringify({ businessId: bizId, customerName: 'Siddharth Verma', customerPhone: '9823444000' }),
  })).status, 404);
  assert.equal((await admin.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST', body: JSON.stringify({ approvalStatus: 'approved' }),
  })).status, 200);
  assert.equal((await student.req(`/api/marketplace/listings/${bizSlug}`)).status, 200);

  // 21. Super Admin dashboard separates Software Subscriptions vs Marketplace Acquisition
  const admDash = await admin.req('/api/admin/dashboard');
  assert.equal(admDash.status, 200);
  assert.ok('softwareSubscriptions' in (admDash.body as object));
  assert.ok('marketplaceAcquisition' in (admDash.body as object));

  // 22 & 23. Cross-business isolation & Staff granular permissions
  await outsiderOwner.req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'sunita@vidarbha.local', password: 'Demo@12345' }),
  });
  assert.equal((await outsiderOwner.req(`/api/businesses/${bizId}/bookings`)).status, 403);
  const crossBiz = await outsiderOwner.req(`/api/businesses/${bizId}/customers`);
  assert.equal(crossBiz.status, 403);

  // Create attendance_manager staff & verify denied access to financial reports & refunds
  const stCreate = await owner.req(`/api/businesses/${bizId}/staff`, {
    method: 'POST',
    body: JSON.stringify({
      fullName: 'Ramesh Att',
      phone: '9823555000',
      password: 'Password@123',
      staffRole: 'attendance_manager',
    }),
  });
  assert.equal(stCreate.status, 201);
  await staff.req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: '9823555000', password: 'Password@123' }),
  });
  const staffFin = await staff.req(`/api/businesses/${bizId}/accounting/summary`);
  assert.equal(staffFin.status, 403);

  // 24 & 26. Expired subscription allows export & reads, blocks mutations
  const db = getDb();
  db.prepare("UPDATE business_subscriptions SET status = 'expired' WHERE business_id = ?").run(bizId);
  const expExport = await owner.req(`/api/businesses/${bizId}/export-all`);
  assert.equal(expExport.status, 200);
  const expMutate = await owner.req(`/api/businesses/${bizId}/customers`, {
    method: 'POST',
    body: JSON.stringify({ fullName: 'Blocked User', phone: '9823666000' }),
  });
  assert.equal(expMutate.status, 402);

  // Restore active status for webhook test
  db.prepare("UPDATE business_subscriptions SET status = 'active' WHERE business_id = ?").run(bizId);

  // 30. Razorpay webhook signature verification & idempotency
  const webhookPayload = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_test_fail_001',
          order_id: 'order_test_001',
          amount: 50000,
          status: 'failed',
          notes: { businessId: String(bizId), invoiceId: String(invoice.id), customerId: String(cust.id) },
        },
      },
    },
  });
  const badSigRes = await dispatchToApp(app, '/api/webhooks/razorpay', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'bad_sig', 'x-razorpay-event-id': 'evt_1' },
    body: webhookPayload,
  });
  assert.equal(badSigRes.status, 400);

  const validSig = crypto.createHmac('sha256', config.razorpay.webhookSecret).update(webhookPayload).digest('hex');
  const goodSigRes = await dispatchToApp(app, '/api/webhooks/razorpay', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_2' },
    body: webhookPayload,
  });
  assert.equal(goodSigRes.status, 200);

  // Duplicate webhook retry ignored
  const dupSigRes = await dispatchToApp(app, '/api/webhooks/razorpay', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_2' },
    body: webhookPayload,
  });
  assert.equal(dupSigRes.status, 200);
  assert.equal((JSON.parse(dupSigRes.rawBody.toString('utf8')) as { status: string }).status, 'duplicate_ignored');

  // 27. Backup creation check
  const bkpRes = await admin.req('/api/admin/backup', { method: 'POST' });
  assert.equal(bkpRes.status, 200);
  const bkpFile = path.join(config.backupDir, (bkpRes.body as { fileName: string }).fileName);
  assert.ok(fs.existsSync(bkpFile));
});

test('Dedicated admin sign-in and paid marketplace bookings', async () => {
  const owner = new TestClient(app);
  const admin = new TestClient(app);
  const customer = new TestClient(app);
  const anonymous = new TestClient(app);
  const outsider = new TestClient(app);
  const send = (client: TestClient, url: string, body: object, method = 'POST') =>
    client.req(url, { method, body: JSON.stringify(body) });

  const db = getDb();
  const plan = db.prepare(`SELECT p.id, p.business_id, p.price, p.deposit_amount, b.slug FROM meal_plans p
    JOIN businesses b ON b.id = p.business_id JOIN users u ON u.id = b.owner_user_id
    WHERE u.email = 'rajesh@annapurna.local' AND p.is_active = 1 AND p.is_public = 1 AND p.price > 0 ORDER BY p.id LIMIT 1`).get()!;
  const bizId = Number(plan.business_id);
  const listings = '/api/marketplace/listings';
  const profile = `${listings}/${plan.slug}`;
  const actions = `/api/businesses/${bizId}/bookings`;
  const decision = `/api/admin/businesses/${bizId}/status`;

  assert.equal((await send(anonymous, '/api/auth/admin/login', { identifier: 'rajesh@annapurna.local', password: 'Demo@12345' })).status, 401);
  assert.equal((await send(anonymous, '/api/auth/admin/login', { identifier: 'admin@messbridge.local', password: 'invalid' })).status, 401);
  assert.equal((await send(anonymous, decision, { approvalStatus: 'approved' })).status, 401);
  const registration = { fullName: 'Booking Customer', phone: '9787000933', email: 'booking.customer@example.test',
    password: 'test-customer-password', role: 'customer', acceptTerms: true };
  assert.equal((await send(anonymous, '/api/auth/register', { ...registration, role: 'super_admin' })).status, 400);
  const customerRegistration = await send(customer, '/api/auth/register', registration);
  assert.equal(customerRegistration.status, 201);
  const customerUserId = (customerRegistration.body as { user: { id: number } }).user.id;
  assert.equal((await customer.req('/api/admin/businesses')).status, 403);
  assert.equal((await send(owner, '/api/auth/login', { identifier: 'rajesh@annapurna.local', password: 'Demo@12345' })).status, 200);
  assert.equal((await send(outsider, '/api/auth/login', { identifier: 'sunita@vidarbha.local', password: 'Demo@12345' })).status, 200);
  assert.equal((await send(admin, '/api/auth/admin/login', { identifier: 'admin@messbridge.local', password: 'test-admin-fixture-password' })).status, 200);

  const { todayIST } = await import('../src/utils/date.js');
  const form = { businessId: bizId, mealPlanId: Number(plan.id), expectedPrice: Number(plan.price),
    expectedDeposit: Number(plan.deposit_amount), customerName: registration.fullName, customerPhone: registration.phone,
    customerEmail: registration.email, preferredStartDate: todayIST(), paymentMethod: 'upi', acceptTerms: true };
  const create = (body = form) => send(customer, '/api/portal/bookings', body);
  const operate = (id: number, body: object, client = owner) => send(client, `${actions}/${id}/actions`, body);
  assert.equal((await send(anonymous, '/api/portal/bookings', form)).status, 401);
  assert.equal((await create({ ...form, expectedPrice: 1 })).status, 409);
  assert.equal((await create({ ...form, mealPlanId: 99999 })).status, 409);
  assert.equal((await create({ ...form, preferredStartDate: '2080-02-30' })).status, 400);

  const favorite = `/api/marketplace/favourites/${bizId}`;
  assert.equal((await send(customer, favorite, {})).status, 200);
  assert.equal((await send(owner, `/api/businesses/${bizId}/marketplace`, { isPublished: false }, 'PUT')).status, 200);
  assert.equal((await create()).status, 409);
  assert.equal((await customer.req(profile)).status, 404);
  assert.equal((await customer.req(profile)).headers['cache-control'], 'no-store');
  const favorites = await customer.req('/api/marketplace/favourites');
  assert.deepEqual((favorites.body as { favourites: unknown[] }).favourites, []);
  assert.deepEqual((await send(customer, '/api/marketplace/compare', { businessIds: [bizId] })).body, { comparison: [] });
  assert.equal((await send(owner, `/api/businesses/${bizId}/marketplace`, { isPublished: true }, 'PUT')).status, 200);

  const rejectedResult = await create();
  assert.equal(rejectedResult.status, 201);
  const rejectedId = (rejectedResult.body as { id: number }).id;
  assert.equal((await operate(rejectedId, { action: 'reject', reason: 'No seats on that date' })).status, 200);
  assert.equal(db.prepare('SELECT rejection_reason FROM bookings WHERE id = ?').get(rejectedId)?.rejection_reason, 'No seats on that date');
  const cancelledResult = await create();
  assert.equal(cancelledResult.status, 201);
  const cancelledId = (cancelledResult.body as { id: number }).id;
  assert.equal((await send(customer, `/api/portal/bookings/${cancelledId}/cancel`, {})).status, 200);
  assert.equal(db.prepare('SELECT booking_status FROM bookings WHERE id = ?').get(cancelledId)?.booking_status, 'cancelled');

  const enquiry = await send(customer, '/api/marketplace/enquiries', {
    businessId: bizId, mealPlanId: Number(plan.id), customerName: registration.fullName, customerPhone: registration.phone,
  });
  assert.equal(enquiry.status, 201);
  const enquiryId = (enquiry.body as { enquiry: { id: number } }).enquiry.id;
  const pending = await create();
  assert.equal(pending.status, 201, JSON.stringify(pending.body));
  const { id, bookingCode } = pending.body as { id: number; bookingCode: string };
  assert.equal((await create()).status, 409);
  assert.equal((await operate(id, { action: 'accept' }, outsider)).status, 403);
  assert.equal((await outsider.req(actions)).status, 403);
  assert.equal((await operate(id, { action: 'record_payment', method: 'upi', reference: 'PAY-BOOKING-1', verifiedReceipt: true })).status, 409);
  assert.equal((await operate(id, { action: 'accept' })).status, 200);
  assert.equal((await operate(id, { action: 'request_payment' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM acquisition_fees WHERE enquiry_id = ?').get(enquiryId)?.n, 0);
  assert.equal((await operate(id, { action: 'join' })).status, 409);
  assert.equal((await operate(id, { action: 'record_payment', method: 'upi', reference: 'PAY-BOOKING-1' })).status, 400);
  const payment = { action: 'record_payment', method: 'upi', reference: 'PAY-BOOKING-1', verifiedReceipt: true };
  const paid = await operate(id, payment);
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal((await operate(id, payment)).status, 409);
  assert.equal((await send(customer, `/api/portal/bookings/${id}/cancel`, {})).status, 409);
  assert.equal((await send(owner, `/api/businesses/${bizId}/enquiries/${enquiryId}/convert`, { mealPlanId: Number(plan.id) })).status, 409);
  assert.equal((await operate(id, { action: 'join' })).status, 200);

  const result = db.prepare(`SELECT bk.booking_status, bk.customer_id, bk.payment_id, p.verification_status, p.amount,
    s.status AS subscription_status FROM bookings bk JOIN customer_subscriptions s ON s.id = bk.subscription_id
    JOIN payments p ON p.id = bk.payment_id WHERE bk.id = ?`).get(id)!;
  assert.equal(result.booking_status, 'active');
  assert.equal(result.subscription_status, 'active');
  assert.equal(result.verification_status, 'recorded_manual');
  assert.equal(result.amount, Number(plan.price) + Number(plan.deposit_amount));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers WHERE business_id = ? AND user_id = ?').get(bizId, customerUserId)?.n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customer_subscriptions WHERE customer_id = ?').get(result.customer_id)?.n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM acquisition_fees WHERE enquiry_id = ? AND verification_status = 'verified_payable'").get(enquiryId)?.n, 1);
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE user_id = ? AND title = 'Subscription activated' AND body = ?").get(customerUserId, bookingCode));
  assert.ok(db.prepare(`SELECT 1 FROM notifications n JOIN businesses b ON b.owner_user_id = n.user_id
    WHERE b.id = ? AND n.title = 'New booking received' AND n.body = ?`).get(bizId, bookingCode));
  assert.equal((await customer.req(`/api/portal/payments/${result.payment_id}/receipt/pdf`)).status, 200);
  assert.equal((await customer.req('/api/portal/bookings')).status, 200);
  assert.equal((await owner.req(`${actions}?status=active&q=${bookingCode}`)).status, 200);
  const history = await owner.req(`${actions}/${id}/history`);
  assert.equal(history.status, 200);
  assert.ok((history.body as { history: Array<{ action: string }> }).history.some(({ action }) => action === 'booking.record_payment'));
});

test('Location lookup validates input, maps provider results, and keeps the key on the server', async (t) => {
  const owner = new TestClient(app);
  const anonymous = new TestClient(app);
  const credentials = { identifier: 'rajesh@annapurna.local', password: 'Demo@12345' };
  assert.equal((await owner.req('/api/auth/login', { method: 'POST', body: JSON.stringify(credentials) })).status, 200);
  assert.equal((await anonymous.req('/api/geocoding?q=Sadar')).status, 401);

  const priorKey = process.env.GEOAPIFY_API_KEY;
  delete process.env.GEOAPIFY_API_KEY;
  assert.equal((await owner.req('/api/geocoding?q=Sadar')).status, 503);
  process.env.GEOAPIFY_API_KEY = 'test-provider-key';
  t.after(() => {
    if (priorKey === undefined) delete process.env.GEOAPIFY_API_KEY;
    else process.env.GEOAPIFY_API_KEY = priorKey;
  });
  assert.equal((await owner.req('/api/geocoding/reverse?lat=100&lon=79')).status, 400);
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    const request = new URL(url);
    assert.equal(request.hostname, 'api.geoapify.com');
    if (request.pathname.endsWith('/reverse')) {
      assert.equal(request.searchParams.get('lat'), '21.159');
      assert.equal(request.searchParams.get('lon'), '79.079');
    } else {
      assert.equal(request.searchParams.get('text'), 'Sadar, Nagpur');
      assert.equal(request.searchParams.get('filter'), 'countrycode:in');
    }
    return Response.json({ results: [{
      formatted: 'Sadar, Nagpur, Maharashtra 440001', address_line1: 'Kingsway Road',
      suburb: 'Sadar', city: 'Nagpur', state: 'Maharashtra', postcode: '440001', lat: 21.159, lon: 79.079,
    }] });
  });
  const lookup = await owner.req('/api/geocoding?q=Sadar&city=Nagpur');
  assert.equal(lookup.status, 200);
  assert.equal(upstream.mock.callCount(), 1);
  assert.deepEqual(lookup.body, { locations: [{
    label: 'Sadar, Nagpur, Maharashtra 440001', address: 'Kingsway Road', locality: 'Sadar',
    city: 'Nagpur', state: 'Maharashtra', pinCode: '440001', latitude: 21.159, longitude: 79.079,
  }] });
  assert.equal((await owner.req('/api/geocoding?q=Sadar&city=Nagpur')).status, 429);
  await new Promise((resolve) => setTimeout(resolve, 270));
  assert.equal((await owner.req('/api/geocoding/reverse?lat=21.159&lon=79.079')).status, 200);
  assert.equal(upstream.mock.callCount(), 2);
});
