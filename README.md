# MessBridge Nagpur — Mess Management SaaS + Discovery Marketplace

Complete, production-oriented Mess Management SaaS platform paired with a public Mess Discovery Marketplace for messes, hostel dining halls, PG messes, tiffin services, and canteens (initially tailored for **Nagpur, Maharashtra** in **INR ₹**, **Asia/Kolkata**, **DD-MM-YYYY**).

---

## Tech Stack

- **Backend:** Node.js (v24+), TypeScript, Express, Zod, Multer, PDFKit, Nodemailer
- **Database:** SQLite via Node built-in `node:sqlite` (`DatabaseSync`, WAL mode, foreign keys enforced, ACID transactions)
- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, Lucide Icons, Installable PWA (`manifest.webmanifest` + `sw.js`)
- **Security:** `scrypt` password hashing (`timingSafeEqual`), `HttpOnly` DB-backed session cookies, CSRF double-token protection (`X-CSRF-Token`), Helmet security headers, rate limiting & login lockouts, private verification document storage outside static web roots, HMAC-SHA256 webhook verification.

---

## Setup & Migration Commands

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment:**
   Copy `.env.example` to `.env` and set strong random secrets (`SESSION_SECRET`, `CSRF_SECRET`) plus optional payment/notification credentials:
   ```bash
   cp .env.example .env
   ```

3. **Run database migrations:**
   ```bash
   npm run migrate
   ```

4. **Seed development sample data (optional — Nagpur sample businesses, plans, and users):**
   ```bash
   npm run seed
   ```

5. **Run in development (two terminals or build & run single server):**
   ```bash
   # Terminal 1: API Server (http://localhost:4000)
   npm run dev

   # Terminal 2: Vite Frontend (http://localhost:5173)
   npm run dev:client
   ```

6. **Build & Run Production Server:**
   ```bash
   npm run build
   npm start
   ```

7. **Backup & Restore Verification:**
   ```bash
   npm run backup
   npm run restore-check
   ```

8. **Run Automated End-to-End Tests:**
   ```bash
   npm test
   ```

---

## Required & Optional Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | Yes (default `4000`) | HTTP API & static app server port |
| `NODE_ENV` | Yes | `development` or `production` |
| `APP_URL`, `CLIENT_URL` | Yes | Allowed CORS origin & password reset link base URL |
| `DB_PATH` | Yes | Path to SQLite database file (outside public static root) |
| `UPLOAD_DIR`, `BACKUP_DIR` | Yes | Storage paths for uploads and SQLite backups |
| `SESSION_SECRET`, `CSRF_SECRET` | **Required in Prod** | Min 32+ char random secrets |
| `COOKIE_SECURE` | Prod (`true`) | Enables `Secure` flag on session cookies (requires HTTPS) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Optional | Enables live Razorpay online checkout & webhook verification |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional | Enables email delivery via Nodemailer (otherwise logged as `skipped_unconfigured`) |
| `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Optional | Reserved for approved WhatsApp Business Cloud API integration |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional | Reserved for Web Push notifications |

---

## Payment Gateway & Notification Integration Notes

- **Manual vs Verified Online Payments:** Cash, manual UPI, and bank transfers recorded by owners/staff are permanently marked `recorded_manual` (never falsely labeled as gateway-verified).
- **Razorpay Online Payments:** Configure `RAZORPAY_*` env variables and point Razorpay webhooks to `POST /api/webhooks/razorpay` (`payment.captured` and `payment.failed`). Signatures are verified via HMAC-SHA256 and processed idempotently via `webhook_events` and `idempotency_key`.
- **Notifications:** In-app notifications work immediately. Email/WhatsApp/Web Push channels check environment credentials and log accurate delivery statuses (`delivered`, `skipped_unconfigured`, or `failed`) in `notification_deliveries`.

---

## Deployment & HTTPS Guidance (PWA + Cookies)

- Deploy behind Nginx / Caddy / Cloudflare with **TLS/HTTPS** terminated at the reverse proxy.
- Store `DB_PATH`, `UPLOAD_DIR`, and `BACKUP_DIR` on a **persistent disk/volume** (never an ephemeral container filesystem).
- Set `NODE_ENV=production`, `COOKIE_SECURE=true`, and strong 64-char random `SESSION_SECRET` / `CSRF_SECRET` in `.env`.
- Restrict permissions on `data/`, `storage/uploads/private-docs/`, and `storage/backups/` to the service user only.
- PWA service worker (`sw.js`) caches only static shell/public assets and explicitly bypasses `/api/*` and `/uploads/private-docs/*` so sensitive financial and personal data are never stored in browser caches.
- Schedule automated daily backups via cron / Windows Task Scheduler (`npm run backup` + `npm run restore-check`) and replicate backups to off-site encrypted storage.

### Razorpay Test-Mode Setup
1. Create a Razorpay Test Mode API Key (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`) and set them in `.env`.
2. Configure a Razorpay Webhook pointing to `https://<your-domain>/api/webhooks/razorpay` with `RAZORPAY_WEBHOOK_SECRET` and subscribe to `payment.captured` and `payment.failed`.

### Rollback Procedure
1. Stop the Node process (`dist/server/index.js`).
2. Restore the previous application build (`git checkout <prev-tag> && npm run build`).
3. If rolling back schema/data, verify the target backup with `npm run restore-check`, copy the verified `.sqlite` snapshot from `storage/backups/` to `DB_PATH` (removing stale `-wal`/`-shm` files), and restart the server.

