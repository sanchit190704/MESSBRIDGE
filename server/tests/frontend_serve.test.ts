import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { PassThrough } from 'node:stream';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'messbridge-pwa-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.UPLOAD_DIR = path.join(tmpDir, 'uploads');
process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
process.env.NODE_ENV = 'test';

const { runMigrations } = await import('../src/db/migrate.js');
const { seedDatabase } = await import('../src/db/seed.js');
const { closeDb } = await import('../src/db/connection.js');
const { createApp } = await import('../src/app.js');

function dispatch(app: ReturnType<typeof createApp>, urlPath: string): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const reqSocket = new PassThrough() as PassThrough & { remoteAddress?: string };
    reqSocket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(reqSocket as unknown as import('node:net').Socket);
    req.method = 'GET';
    req.url = urlPath;
    req.headers = {};

    const resSocket = new PassThrough();
    const chunks: Buffer[] = [];
    resSocket.on('data', (c: Buffer) => chunks.push(c));

    const res = new http.ServerResponse(req);
    res.assignSocket(resSocket as unknown as import('node:net').Socket);
    res.on('finish', () => {
      const full = Buffer.concat(chunks);
      const sep = full.indexOf('\r\n\r\n');
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: (sep >= 0 ? full.subarray(sep + 4) : full).toString('utf8'),
      });
    });
    res.on('error', reject);
    app(req, res);
    req.push(null);
  });
}

test('Built PWA shell, manifest, service worker, public plans & private docs isolation', async () => {
  runMigrations();
  seedDatabase();
  const app = createApp();

  // Create dummy private file to prove /uploads/private-docs is NOT statically exposed
  const privDir = path.join(process.env.UPLOAD_DIR!, 'private-docs');
  fs.mkdirSync(privDir, { recursive: true });
  fs.writeFileSync(path.join(privDir, 'secret-fssai.pdf'), 'SECRET_DOC');

  const health = await dispatch(app, '/api/health');
  assert.equal(health.status, 200);
  assert.match(health.body, /"currency":"INR"/);

  const plans = await dispatch(app, '/api/marketplace/plans-public');
  assert.equal(plans.status, 200);
  const offers = JSON.parse(plans.body).plans as Array<{code:string; monthly_price:number; customer_limit:number}>;
  assert.deepEqual(offers.map(p => [p.code, p.monthly_price, p.customer_limit]), [
    ['business', 799, 150], ['growth_multi', 1499, 350],
  ]);

  const html = await dispatch(app, '/');
  assert.equal(html.status, 200);
  assert.match(html.body, /manifest\.webmanifest/);

  const manifest = await dispatch(app, '/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  assert.match(manifest.body, /MessBridge/);

  const sw = await dispatch(app, '/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.body, /url\.pathname\.startsWith\('\/api\/'\)/);

  // Private doc path must NOT return SECRET_DOC publicly (SPA catch-all returns HTML or 403/404, never file bytes)
  const privTry = await dispatch(app, '/uploads/private-docs/secret-fssai.pdf');
  assert.ok(!privTry.body.includes('SECRET_DOC'));

  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
