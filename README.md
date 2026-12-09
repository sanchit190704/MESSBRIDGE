# MessBridge Nagpur — Mess Management SaaS + Discovery Marketplace

Complete, production-oriented Mess Management SaaS platform paired with a public Mess Discovery Marketplace for messes, hostel dining halls, PG messes, tiffin services, and canteens (initially tailored for **Nagpur, Maharashtra** in **INR ₹**, **Asia/Kolkata**, **DD-MM-YYYY**).

---

## Public website design

The landing page is at `/`, live marketplace search is at `/discover`, and public listings continue to use `/mess/:slug`. Run `npm run build` followed by `npm start` to serve the production frontend and API together. For frontend development, run `npm run dev` and `npm run dev:client` in separate terminals.

GSAP 3.15.1 and its ScrollTrigger plugin drive the tiffin, thali and scroll-linked motion. They use the [GSAP Standard License](https://gsap.com/community/standard-license/). CSS handles component transitions and Canvas renders the decorative hero particles. Pause motion is available on the landing page, and the design respects the system reduced-motion setting.

### Food imagery

The four WebP files in `client/public/food/` were generated with the built-in OpenAI image generation tool and resized for the project. They use original generated imagery with no commissioned or stock photography sources. See the [OpenAI terms for generated output](https://openai.com/policies/terms-of-use/). The marketplace identifies these illustrations when displaying them where owner photography is unavailable.

- `tiffin-hero.webp` and `tiffin-hero-small.webp` use a 3:2 editorial product photograph prompt featuring a three-tier stainless steel Indian dabba, rice, dal, a folded chapati, coriander and chilli. The backdrop is a seamless burnt-terracotta studio set with side lighting. The artwork contains no text, logo or watermark.
- `thali.webp` and `thali-small.webp` use an overhead editorial photograph prompt featuring a stainless steel thali with chapatis, rice, dal, seasonal sabzi, cucumber salad, pickle and gulab jamun on cream cloth over a terracotta table. The artwork contains no text, logo or watermark.

### Layered food scenes

The transparent WebP files under `client/public/food/scenes/` were produced from two original photographic atlases using OpenAI’s built-in image generation tool. The tiffin prompt specified matching deep stainless steel sabzi, dal, rice and chapati tiers, a fitted handled lid, a separate latch, and a consistent low three-quarter camera. A follow-up asked for precise alpha extraction while preserving the component geometry and lighting. The thali prompt specified an overhead empty steel plate, chapati, basmati rice, and separate matching steel bowls for dal, sabzi, salad, mango pickle and gulab jamun. The assets were sliced and encoded as transparent WebP layers. See the [OpenAI terms for generated output](https://openai.com/policies/terms-of-use/).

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

## Admin Portal and Marketplace Approval

1. Supply `MESSBRIDGE_ADMIN_NAME`, `MESSBRIDGE_ADMIN_EMAIL`, `MESSBRIDGE_ADMIN_PHONE`, and `MESSBRIDGE_ADMIN_PASSWORD` as temporary environment values through your deployment secret manager or a private terminal session. Use a unique administrator identity and a password of at least 14 characters.
2. Run `npm run create-admin` against the configured `DB_PATH`. It creates an administrator with a hashed password and leaves existing accounts intact. Clear the provisioning values after it finishes.
3. Visit `/admin/login` and sign in. The Admin Portal opens at `/admin`. Configure SMTP so administrators can request an email recovery link. If an older development install has an administrator with shared demo credentials, use the recovery flow to rotate that password before exposing the instance.

Owners complete guided onboarding or use **Marketplace → Public Listing Settings → Save and Submit for Review**. Administrators review the submission under **Mess Approvals**. Approval publishes a complete listing immediately. Rejection and suspension hide it, and rejected owners can correct the listing and resubmit. Changes to approved listing identity, location, headline, facilities, or photographs return it to review.

Registration previously created an unpublished marketplace row, but the admin action only updated the business approval status. Discover and public profiles correctly required both flags, so approving the business could still leave the listing hidden. The approval action now updates publication in the same transaction and public API responses use `Cache-Control: no-store`.

Migration 3 adds the submission timestamp and bookings table. Existing completed, pending listings are queued for review. The migration runner creates a consistent SQLite snapshot under `BACKUP_DIR` before upgrading an existing database. To take and check a separate backup before deploying, run `npm run backup` and `npm run restore-check` before `npm run migrate`.

## Location Suggestions and Meal Plan Bookings

Set a backend-only `GEOAPIFY_API_KEY` to enable address suggestions and reverse geocoding. Current Location uses the browser's permission prompt and requires HTTPS or localhost. Owners can enter addresses manually, including when the provider is unavailable.

Customers use **Book Plan** on a public meal plan and track the request in **My Bookings**. Owners review requests from the **Bookings** tab, agree on a cash, UPI, or bank transfer payment with the customer, then record the full payment and its reference after receipt. The customer can download the generated PDF receipt. Confirming joining activates the subscription. Free plans can be confirmed without a payment record. Booking checkout uses owner-recorded payments. The existing Razorpay checkout remains available for supported invoices in the billing portal.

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
| `GEOAPIFY_API_KEY` | Optional | Backend key for address suggestions and reverse geocoding |
| `GEOAPIFY_DAILY_LIMIT` | Optional | Requests per UTC day per server process, default 1000. Set within your plan quota. |
| `MESSBRIDGE_ADMIN_NAME`, `MESSBRIDGE_ADMIN_EMAIL`, `MESSBRIDGE_ADMIN_PHONE`, `MESSBRIDGE_ADMIN_PASSWORD` | Provisioning only | Temporary inputs to `npm run create-admin` |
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

