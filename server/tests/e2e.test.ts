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
  seedDatabase();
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
  const admLogin = await admin.req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'admin@messbridge.local', password: 'Demo@12345' }),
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

  // 3. Super Admin approves & verifies business
  const appRes = await admin.req(`/api/admin/businesses/${bizId}/status`, {
    method: 'POST',
    body: JSON.stringify({ approvalStatus: 'approved', verifiedBadge: true }),
  });
  assert.equal(appRes.status, 200);

  // Publish on marketplace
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
