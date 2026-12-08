import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction } from '../db/connection.js';
import { config } from '../config.js';
import {
  generateRandomToken,
  hashPassword,
  sha256,
  verifyPassword,
} from '../utils/crypto.js';
import { nowIso } from '../utils/date.js';
import {
  rateLimit,
  requireAuth,
  SESSION_COOKIE_NAME,
} from '../middleware/auth.js';
import { logAudit, logSecurityEvent } from '../services/audit.js';
import { dispatchNotification } from '../services/notifications.js';

export const authRouter = Router();

const registerSchema = z.object({
  fullName: z.string().min(2).max(120),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().min(10).max(15),
  password: z.string().min(8).max(128),
  role: z.enum(['owner', 'customer']).default('customer'),
  acceptTerms: z.literal(true, { errorMap: () => ({ message: 'You must accept Terms & Privacy Policy' }) }),
});

function createSessionForUser(
  userId: number,
  ip: string | undefined,
  userAgent: string | undefined
): { rawToken: string; csrfToken: string; expiresAt: string } {
  const db = getDb();
  const rawToken = generateRandomToken(32);
  const csrfToken = generateRandomToken(24);
  const tokenHash = sha256(rawToken);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + config.sessionTtlMs).toISOString();

  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, csrf_token, ip_address, user_agent, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(tokenHash, userId, csrfToken, ip || null, userAgent || null, expiresAt, now);

  return { rawToken, csrfToken, expiresAt };
}

function setSessionCookie(res: import('express').Response, rawToken: string, expiresAt: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    expires: new Date(expiresAt),
    path: '/',
  });
}

authRouter.post('/register', rateLimit(60_000, 15, 'auth-reg'), (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
    return;
  }

  const { fullName, phone, password, role } = parsed.data;
  const email = parsed.data.email?.trim() ? parsed.data.email.trim().toLowerCase() : null;
  const cleanPhone = phone.trim();
  const db = getDb();

  const existing = db
    .prepare('SELECT id FROM users WHERE phone = ? OR (email IS NOT NULL AND email = ?)')
    .get(cleanPhone, email) as { id: number } | undefined;

  if (existing) {
    res.status(409).json({ error: 'An account with this phone number or email already exists' });
    return;
  }

  const now = nowIso();
  const passwordHash = hashPassword(password);

  const userId = withTransaction(db, () => {
    const info = db
      .prepare(`
        INSERT INTO users (full_name, email, phone, password_hash, role, status, terms_accepted_at, privacy_accepted_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
      `)
      .run(fullName.trim(), email, cleanPhone, passwordHash, role, now, now, now, now);
    const uid = Number(info.lastInsertRowid);

    db.prepare('INSERT INTO notification_preferences (user_id, updated_at) VALUES (?, ?)').run(uid, now);

    // Link existing customer records matching this phone if role is customer
    if (role === 'customer') {
      db.prepare('UPDATE customers SET user_id = ? WHERE phone = ? AND user_id IS NULL AND deleted_at IS NULL').run(
        uid,
        cleanPhone
      );
    }

    logAudit(db, {
      actorUserId: uid,
      action: 'user.registered',
      entityType: 'user',
      entityId: uid,
      after: { role, phone: cleanPhone, email },
      ipAddress: req.ip,
    });

    return uid;
  });

  const session = createSessionForUser(userId, req.ip, req.get('user-agent'));
  setSessionCookie(res, session.rawToken, session.expiresAt);

  res.status(201).json({
    user: { id: userId, full_name: fullName.trim(), email, phone: cleanPhone, role, status: 'active' },
    csrfToken: session.csrfToken,
  });
});

const loginSchema = z.object({
  identifier: z.string().min(3),
  password: z.string().min(1),
});

authRouter.post(['/login', '/admin/login'], rateLimit(60_000, 20, 'auth-login'), (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Phone/email and password are required' });
    return;
  }

  const identifier = parsed.data.identifier.trim().toLowerCase();
  const db = getDb();
  const user = db
    .prepare(`
      SELECT id, full_name, email, phone, password_hash, role, status, failed_login_attempts, locked_until, deleted_at
      FROM users
      WHERE LOWER(COALESCE(email, '')) = ? OR phone = ?
    `)
    .get(identifier, parsed.data.identifier.trim()) as
    | {
        id: number;
        full_name: string;
        email: string | null;
        phone: string | null;
        password_hash: string;
        role: 'super_admin' | 'owner' | 'staff' | 'customer';
        status: string;
        failed_login_attempts: number;
        locked_until: string | null;
        deleted_at: string | null;
      }
    | undefined;

  if (!user || user.deleted_at || (req.path === '/admin/login' && user.role !== 'super_admin')) {
    logSecurityEvent(db, 'login_unknown_identifier', 'info', {}, null, req.ip);
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  const now = nowIso();
  if (user.locked_until && user.locked_until > now) {
    logSecurityEvent(db, 'login_locked_attempt', 'warning', { userId: user.id }, user.id, req.ip);
    res.status(423).json({
      error: 'Account temporarily locked due to repeated failed login attempts. Please try again later or reset your password.',
    });
    return;
  }

  if (user.status !== 'active') {
    res.status(403).json({ error: `Account is ${user.status}. Please contact support.` });
    return;
  }

  if (!verifyPassword(parsed.data.password, user.password_hash)) {
    const attempts = (user.failed_login_attempts || 0) + 1;
    const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
    db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?').run(
      attempts,
      lockedUntil,
      now,
      user.id
    );
    logSecurityEvent(db, 'login_failed_password', attempts >= 5 ? 'high' : 'warning', { attempts }, user.id, req.ip);
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  db.prepare(
    'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?'
  ).run(now, now, user.id);

  const session = withTransaction(db, () => {
    const prior = req.cookies?.[SESSION_COOKIE_NAME];
    if (typeof prior === 'string') db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(now, sha256(prior));
    return createSessionForUser(user.id, req.ip, req.get('user-agent'));
  });
  setSessionCookie(res, session.rawToken, session.expiresAt);

  res.json({
    user: {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
    },
    csrfToken: session.csrfToken,
  });
});

authRouter.post('/logout', (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (token && typeof token === 'string') {
    const db = getDb();
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(nowIso(), sha256(token));
  }
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  if (!req.user) {
    res.json({ user: null, businesses: [], csrfToken: null, unreadNotifications: 0 });
    return;
  }
  const db = getDb();
  const memberships = db
    .prepare(`
      SELECT bm.id, bm.business_id, bm.branch_id, bm.staff_role, bm.permissions_json,
             b.name as business_name, b.slug as business_slug, b.approval_status, b.onboarding_completed,
             b.onboarding_step, b.verified_badge,
             bs.status as subscription_status, sp.name as plan_name, sp.code as plan_code,
             sp.customer_limit, sp.staff_limit, sp.branch_limit
      FROM business_memberships bm
      JOIN businesses b ON b.id = bm.business_id
      LEFT JOIN business_subscriptions bs ON bs.id = (
        SELECT id FROM business_subscriptions WHERE business_id = b.id ORDER BY id DESC LIMIT 1
      )
      LEFT JOIN saas_plans sp ON sp.id = bs.saas_plan_id
      WHERE bm.user_id = ? AND bm.status = 'active' AND b.deleted_at IS NULL
    `)
    .all(req.user.id) as Array<Record<string, unknown>>;

  const unread = db
    .prepare('SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.user.id) as { cnt: number };

  const announcements = db
    .prepare(`
      SELECT id, title, message, target_role, created_at
      FROM system_announcements
      WHERE is_active = 1 AND (target_role = 'all' OR target_role = ?)
      ORDER BY id DESC LIMIT 5
    `)
    .all(req.user.role);

  res.json({
    user: {
      id: req.user.id,
      full_name: req.user.full_name,
      email: req.user.email,
      phone: req.user.phone,
      role: req.user.role,
      status: req.user.status,
    },
    csrfToken: req.user.csrfToken,
    businesses: memberships.map((m) => ({
      ...m,
      permissions: JSON.parse(String(m.permissions_json || '[]')),
    })),
    unreadNotifications: unread.cnt,
    systemAnnouncements: announcements,
  });
});

authRouter.post('/forgot-password', rateLimit(60_000, 10, 'auth-forgot'), async (req, res) => {
  const identifier = String(req.body?.identifier || '').trim().toLowerCase();
  if (!identifier) {
    res.status(400).json({ error: 'Email or phone is required' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare("SELECT id, email, full_name, role FROM users WHERE (LOWER(COALESCE(email,'')) = ? OR phone = ?) AND deleted_at IS NULL")
    .get(identifier, String(req.body?.identifier || '').trim()) as
    | { id: number; email: string | null; full_name: string; role: string }
    | undefined;

  if (user) {
    const rawReset = generateRandomToken(24);
    const expires = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).run(user.id, sha256(rawReset), expires, nowIso());

    await dispatchNotification(db, {
      userId: user.id,
      type: 'security_password_reset',
      title: 'Password Reset Requested',
      body: 'A password reset was requested for your account.',
      emailBody: `A password reset was requested for your account. Reset link: ${config.appUrl}/reset-password?token=${rawReset}`,
      channels: ['email'],
    });
    logSecurityEvent(db, 'password_reset_requested', 'info', { userId: user.id }, user.id, req.ip);

    res.json({
      message: 'If an account matches that contact, password reset instructions have been issued.',
      ...(config.isProduction || user.role === 'super_admin' ? {} : { devResetToken: rawReset }),
    });
    return;
  }

  res.json({
    message: 'If an account matches that contact, password reset instructions have been issued.',
  });
});

authRouter.post('/reset-password', rateLimit(60_000, 10, 'auth-reset'), (req, res) => {
  const schema = z.object({ token: z.string().min(10), newPassword: z.string().min(8).max(128) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid reset token and new password (min 8 chars) are required' });
    return;
  }

  const db = getDb();
  const now = nowIso();
  const row = db
    .prepare('SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?')
    .get(sha256(parsed.data.token)) as
    | { id: number; user_id: number; expires_at: string; used_at: string | null }
    | undefined;

  if (!row || row.used_at || row.expires_at <= now) {
    res.status(400).json({ error: 'Invalid or expired reset token' });
    return;
  }

  withTransaction(db, () => {
    db.prepare(
      'UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
    ).run(hashPassword(parsed.data.newPassword), now, row.user_id);
    db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
    // Revoke existing sessions for security
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, row.user_id);
    logSecurityEvent(db, 'password_reset_completed', 'info', {}, row.user_id, req.ip);
  });

  res.json({ ok: true, message: 'Password updated successfully. Please log in with your new password.' });
});

authRouter.get('/sessions', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT id, ip_address, user_agent, expires_at, revoked_at, created_at FROM sessions WHERE user_id = ? ORDER BY id DESC LIMIT 20'
    )
    .all(req.user!.id);
  res.json({ sessions: rows, currentSessionId: req.user!.sessionId });
});

authRouter.post('/sessions/revoke-others', requireAuth, (req, res) => {
  const db = getDb();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL').run(
    nowIso(),
    req.user!.id,
    req.user!.sessionId
  );
  res.json({ ok: true });
});

authRouter.post('/privacy-request', requireAuth, (req, res) => {
  const schema = z.object({
    requestType: z.enum(['data_export', 'account_deletion', 'business_cancellation']),
    businessId: z.number().int().positive().optional(),
    notes: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid privacy request' });
    return;
  }
  const db = getDb();
  const now = nowIso();
  const info = db
    .prepare(
      'INSERT INTO privacy_requests (user_id, business_id, request_type, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(req.user!.id, parsed.data.businessId ?? null, parsed.data.requestType, 'pending', parsed.data.notes ?? null, now);

  logAudit(db, {
    actorUserId: req.user!.id,
    businessId: parsed.data.businessId ?? null,
    action: `privacy.${parsed.data.requestType}_requested`,
    entityType: 'privacy_request',
    entityId: Number(info.lastInsertRowid),
    ipAddress: req.ip,
  });

  res.status(201).json({ id: Number(info.lastInsertRowid), status: 'pending' });
});

authRouter.get('/my-data-export', requireAuth, (req, res) => {
  const db = getDb();
  const uid = req.user!.id;
  const user = db
    .prepare('SELECT id, full_name, email, phone, role, status, terms_accepted_at, privacy_accepted_at, created_at FROM users WHERE id = ?')
    .get(uid);
  const customerProfiles = db
    .prepare('SELECT id, business_id, customer_code, full_name, phone, email, address, joining_date, status, dietary_preference FROM customers WHERE user_id = ?')
    .all(uid);
  const enquiries = db.prepare('SELECT * FROM enquiries WHERE customer_user_id = ?').all(uid);
  const reviews = db.prepare('SELECT * FROM reviews WHERE user_id = ?').all(uid);
  const notifications = db.prepare('SELECT id, type, title, body, created_at FROM notifications WHERE user_id = ?').all(uid);

  res.setHeader('Content-Disposition', `attachment; filename="my-personal-data-${uid}.json"`);
  res.json({ exportedAt: nowIso(), user, customerProfiles, enquiries, reviews, notifications });
});
