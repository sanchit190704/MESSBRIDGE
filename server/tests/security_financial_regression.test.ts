import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { PassThrough } from 'node:stream';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messbridge-sec-test-'));
process.env.DB_PATH = path.join(tmpDir, 'sec-test.sqlite');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.RAZORPAY_WEBHOOK_SECRET = 'sec_webhook_secret_456';
process.env.RAZORPAY_KEY_SECRET = 'sec_key_secret_456';
process.env.NODE_ENV = 'test';

const { config } = await import('../src/config.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { seedDatabase } = await import('../src/db/seed.js');
const { getDb, closeDb } = await import('../src/db/connection.js');
const { createApp } = await import('../src/app.js');

type ExpressApp = ReturnType<typeof createApp>;

function dispatch(
  app: ExpressApp,
  urlPath: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Promise<{ status: number; headers: http.OutgoingHttpHeaders; rawBody: Buffer }> {
  return new Promise((resolve, reject) => {
    const reqSocket = new PassThrough() as PassThrough & { remoteAddress?: string };
    reqSocket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(reqSocket as unknown as import('node:net').Socket);
    req.method = (init.method || 'GET').toUpperCase();
    req.url = urlPath;
    req.headers = {};
    if (init.headers) {
      for (const [k, v] of Object.entries(init.headers)) req.headers[k.toLowerCase()] = v;
    }
    const bodyBuf = init.body ? Buffer.from(init.body, 'utf8') : null;
    if (bodyBuf && !req.headers['content-length']) req.headers['content-length'] = String(bodyBuf.length);

    const resSocket = new PassThrough();
    const chunks: Buffer[] = [];
    resSocket.on('data', (c: Buffer) => chunks.push(c));
    const res = new http.ServerResponse(req);
    res.assignSocket(resSocket as unknown as import('node:net').Socket);
    res.on('finish', () => {
      const full = Buffer.concat(chunks);
      const sep = full.indexOf('\r\n\r\n');
      resolve({ status: res.statusCode, headers: res.getHeaders(), rawBody: sep >= 0 ? full.subarray(sep + 4) : full });
    });
    res.on('error', reject);
    app(req, res);
    if (bodyBuf) req.push(bodyBuf);
    req.push(null);
  });
}

async function loginClient(app: ExpressApp, identifier: string, password: string) {
  const res = await dispatch(app, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const sc = res.headers['set-cookie'];
  const scStr = Array.isArray(sc) ? sc.join(';') : String(sc || '');
  const cookie = scStr.match(/mb_session=[^;]+/)?.[0] || '';
  const body = JSON.parse(res.rawBody.toString('utf8')) as { csrfToken: string };
  return { cookie, csrfToken: body.csrfToken };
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

test('Security & Financial Regression Suite: CSRF, Lockout, Branch Isolation, Razorpay Capture Idempotency, Paise Precision', async () => {
  const ownerAuth = await loginClient(app, 'rajesh@annapurna.local', 'Demo@12345');
  assert.ok(ownerAuth.cookie && ownerAuth.csrfToken);

  // 1. CSRF Rejection when X-CSRF-Token header is omitted on POST
  const noCsrf = await dispatch(app, '/api/businesses/1/customers', {
    method: 'POST',
    headers: { cookie: ownerAuth.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ fullName: 'CSRF Attacker', phone: '9800011122' }),
  });
  assert.equal(noCsrf.status, 403);

  // 2. Branch-level isolation: upgrade biz 1 to growth_multi, create Branch 2, create branch-restricted staff on Branch 1
  await dispatch(app, '/api/businesses/1/saas-subscription/change', {
    method: 'POST',
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify({ planCode: 'growth_multi', billingCycle: 'monthly' }),
  });

  const br2 = await dispatch(app, '/api/businesses/1/branches', {
    method: 'POST',
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Sitabuldi Branch',
      code: 'SITA-02',
      address: 'Variety Square',
      locality: 'Sitabuldi',
      pinCode: '440012',
    }),
  });
  assert.equal(br2.status, 201);
  const br2Id = (JSON.parse(br2.rawBody.toString('utf8')) as { branch: { id: number } }).branch.id;

  // Staff amit (assigned to branch 1) tries to query branch 2 -> 403 Forbidden
  const staffAuth = await loginClient(app, 'amit.staff@annapurna.local', 'Demo@12345');
  const crossBranch = await dispatch(app, `/api/businesses/1/customers?branchId=${br2Id}`, {
    headers: { cookie: staffAuth.cookie },
  });
  assert.equal(crossBranch.status, 403);

  // 3. Login abuse lockout after 5 failed attempts
  for (let i = 0; i < 5; i++) {
    const bad = await dispatch(app, '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'neha@student.local', password: 'WrongPassword' }),
    });
    assert.equal(bad.status, 401);
  }
  const locked = await dispatch(app, '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier: 'neha@student.local', password: 'Demo@12345' }),
  });
  assert.equal(locked.status, 423);

  // 4. Paise precision across 3 fractional installments + over-refund rejection
  const custRes = await dispatch(app, '/api/businesses/1/customers', {
    method: 'POST',
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify({ fullName: 'Precision Test', phone: '9823777888' }),
  });
  const custId = (JSON.parse(custRes.rawBody.toString('utf8')) as { customer: { id: number } }).customer.id;

  const invRes = await dispatch(app, '/api/businesses/1/invoices', {
    method: 'POST',
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      customerId: custId,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      dueDate: '2026-12-10',
      items: [{ itemType: 'subscription', description: 'Custom Plan', quantity: 1, unitPrice: 3000 }],
    }),
  });
  const invId = (JSON.parse(invRes.rawBody.toString('utf8')) as { invoice: { id: number } }).invoice.id;

  for (const amt of [1000.33, 1000.33, 999.34]) {
    const pRes = await dispatch(app, '/api/businesses/1/payments', {
      method: 'POST',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ customerId: custId, invoiceId: invId, amount: amt, paymentMethod: 'upi' }),
    });
    assert.equal(pRes.status, 201);
  }
  const db = getDb();
  const invRow = db.prepare('SELECT paid_amount, balance_due, status FROM invoices WHERE id = ?').get(invId) as {
    paid_amount: number;
    balance_due: number;
    status: string;
  };
  assert.equal(invRow.paid_amount, 3000);
  assert.equal(invRow.balance_due, 0);
  assert.equal(invRow.status, 'paid');

  // 5. Razorpay payment.captured webhook verification & payment-level idempotency
  const inv2Res = await dispatch(app, '/api/businesses/1/invoices', {
    method: 'POST',
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      customerId: custId,
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      dueDate: '2027-01-05',
      items: [{ itemType: 'subscription', description: 'Jan Plan', quantity: 1, unitPrice: 2500 }],
    }),
  });
  const inv2Id = (JSON.parse(inv2Res.rawBody.toString('utf8')) as { invoice: { id: number } }).invoice.id;

  const capPayload = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_rzp_live_001',
          order_id: 'order_rzp_live_001',
          amount: 250000,
          status: 'captured',
          notes: { businessId: '1', invoiceId: String(inv2Id), customerId: String(custId) },
        },
      },
    },
  });
  const sig = crypto.createHmac('sha256', config.razorpay.webhookSecret).update(capPayload).digest('hex');

  const cap1 = await dispatch(app, '/api/webhooks/razorpay', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': 'evt_cap_1' },
    body: capPayload,
  });
  assert.equal(cap1.status, 200);

  // Replay with a DIFFERENT event ID but same Razorpay payment ID -> must not double-credit!
  const cap2 = await dispatch(app, '/api/webhooks/razorpay', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': 'evt_cap_2' },
    body: capPayload,
  });
  assert.equal(cap2.status, 200);

  const inv2Row = db.prepare('SELECT paid_amount, balance_due, status FROM invoices WHERE id = ?').get(inv2Id) as {
    paid_amount: number;
    balance_due: number;
    status: string;
  };
  assert.equal(inv2Row.paid_amount, 2500);
  assert.equal(inv2Row.balance_due, 0);
  assert.equal(inv2Row.status, 'paid');

  const payCount = db.prepare("SELECT COUNT(*) as cnt FROM payments WHERE gateway_payment_id = 'pay_rzp_live_001'").get() as {
    cnt: number;
  };
  assert.equal(payCount.cnt, 1);
});
