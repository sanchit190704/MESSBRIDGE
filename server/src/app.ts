import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, PROJECT_ROOT } from './config.js';
import { attachOptionalUser, requireCsrf } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { onboardingRouter } from './routes/onboarding.js';
import { customersRouter } from './routes/customers.js';
import { plansRouter } from './routes/plans.js';
import { billingRouter, handleRazorpayWebhook } from './routes/billing.js';
import { attendanceRouter } from './routes/attendance.js';
import { menusRouter } from './routes/menus.js';
import { accountingRouter } from './routes/accounting.js';
import { staffRouter } from './routes/staff.js';
import { geocodingRouter } from './routes/geocoding.js';
import { marketplaceRouter } from './routes/marketplace.js';
import { ownerOpsRouter } from './routes/ownerOperations.js';
import { portalRouter } from './routes/portal.js';
import { notificationsRouter } from './routes/notifications.js';
import { supportRouter } from './routes/support.js';
import { customerBookingsRouter, ownerBookingsRouter } from './routes/bookings.js';
import { adminRouter } from './routes/admin.js';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.isProduction ? config.appUrl : [config.clientUrl, config.appUrl],
      credentials: true,
    })
  );
  app.use(cookieParser());

  // Capture raw body for payment gateway webhook HMAC verification
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));

  // Public media ONLY (logos, menu photos, listing photos). Private docs & bills are NEVER mounted statically.
  const publicMediaDir = path.join(config.uploadDir, 'public-media');
  fs.mkdirSync(publicMediaDir, { recursive: true });
  app.use('/uploads/public-media', express.static(publicMediaDir));

  // Public gateway webhook (authenticated via HMAC signature, not cookies)
  app.post('/api/webhooks/razorpay', handleRazorpayWebhook);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timezone: config.timezone, currency: config.currency });
  });

  // Attach authenticated user from HttpOnly session cookie + enforce CSRF on mutating requests
  app.use('/api', attachOptionalUser);
  app.use('/api', requireCsrf);

  // Routes
  app.use('/api/auth', authRouter);
  app.use('/api/geocoding', geocodingRouter);
  app.use('/api/marketplace', marketplaceRouter);
  app.use('/api/portal/bookings', customerBookingsRouter);
  app.use('/api/portal', portalRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/admin', adminRouter);

  // Business-scoped SaaS Routes
  app.use('/api/businesses', onboardingRouter);
  app.use('/api/businesses/:bizId/customers', customersRouter);
  app.use('/api/businesses/:bizId', plansRouter);
  app.use('/api/businesses/:bizId', billingRouter);
  app.use('/api/businesses/:bizId/attendance', attendanceRouter);
  app.use('/api/businesses/:bizId', menusRouter);
  app.use('/api/businesses/:bizId', accountingRouter);
  app.use('/api/businesses/:bizId', staffRouter);
  app.use('/api/businesses/:bizId/bookings', ownerBookingsRouter);
  app.use('/api/businesses/:bizId', ownerOpsRouter);

  // Serve built frontend in production
  const clientDist = path.join(PROJECT_ROOT, 'dist', 'client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Global safe error handler (never leaks stack traces or secrets)
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = (err as { status?: number })?.status || 500;
    const message = status < 500 && err instanceof Error ? err.message : 'Internal server error';
    if (status >= 500) {
      console.error('[Server Error]', err instanceof Error ? err.message : err);
    }
    res.status(status).json({ error: message });
  });

  return app;
}
