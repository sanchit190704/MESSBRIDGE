import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/connection.js';
import { sha256 } from '../utils/crypto.js';
import { nowIso } from '../utils/date.js';

export interface AuthUser {
  id: number;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: 'super_admin' | 'owner' | 'staff' | 'customer';
  status: string;
  csrfToken: string;
  sessionId: number;
}

export interface BusinessMembership {
  id: number;
  business_id: number;
  branch_id: number | null;
  user_id: number;
  staff_role: string;
  permissions: Set<string>;
  status: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      membership?: BusinessMembership;
      businessSubscriptionStatus?: string;
    }
  }
}

export const SESSION_COOKIE_NAME = 'mb_session';

export function attachOptionalUser(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token || typeof token !== 'string') {
    next();
    return;
  }

  const db = getDb();
  const tokenHash = sha256(token);
  const now = nowIso();
  const row = db
    .prepare(`
      SELECT s.id as session_id, s.csrf_token, s.expires_at, s.revoked_at,
             u.id, u.full_name, u.email, u.phone, u.role, u.status, u.deleted_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | {
        session_id: number;
        csrf_token: string;
        expires_at: string;
        revoked_at: string | null;
        id: number;
        full_name: string;
        email: string | null;
        phone: string | null;
        role: 'super_admin' | 'owner' | 'staff' | 'customer';
        status: string;
        deleted_at: string | null;
      }
    | undefined;

  if (!row || row.revoked_at || row.expires_at <= now || row.status !== 'active' || row.deleted_at) {
    next();
    return;
  }

  req.user = {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    status: row.status,
    csrfToken: row.csrf_token,
    sessionId: row.session_id,
  };
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  if (!req.user) {
    next();
    return;
  }
  const headerToken = req.header('X-CSRF-Token');
  if (!headerToken || headerToken !== req.user.csrfToken) {
    res.status(403).json({ error: 'Invalid or missing CSRF token' });
    return;
  }
  next();
}

export function requireRole(...roles: Array<AuthUser['role']>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient role permissions' });
      return;
    }
    next();
  };
}

export function requireBusinessAccess(
  requiredPermission?: string,
  options?: { allowWhenSubscriptionExpired?: boolean }
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const bizId = Number(req.params.bizId || req.params.id);
    if (!Number.isInteger(bizId) || bizId <= 0) {
      res.status(400).json({ error: 'Invalid business ID' });
      return;
    }

    const db = getDb();
    const biz = db
      .prepare('SELECT id, approval_status, deleted_at FROM businesses WHERE id = ?')
      .get(bizId) as { id: number; approval_status: string; deleted_at: string | null } | undefined;

    if (!biz || biz.deleted_at) {
      res.status(404).json({ error: 'Business not found' });
      return;
    }

    // Super admin can inspect/manage any business
    if (req.user.role === 'super_admin') {
      req.membership = {
        id: 0,
        business_id: bizId,
        branch_id: null,
        user_id: req.user.id,
        staff_role: 'super_admin',
        permissions: new Set(['*']),
        status: 'active',
      };
      next();
      return;
    }

    const membership = db
      .prepare(
        "SELECT id, business_id, branch_id, user_id, staff_role, permissions_json, status FROM business_memberships WHERE business_id = ? AND user_id = ? AND status = 'active'"
      )
      .get(bizId, req.user.id) as
      | {
          id: number;
          business_id: number;
          branch_id: number | null;
          user_id: number;
          staff_role: string;
          permissions_json: string;
          status: string;
        }
      | undefined;

    if (!membership) {
      res.status(403).json({ error: 'Access denied: you do not belong to this business' });
      return;
    }

    const perms = new Set<string>(JSON.parse(membership.permissions_json || '[]'));
    if (requiredPermission && membership.staff_role !== 'owner' && !perms.has(requiredPermission) && !perms.has('*')) {
      res.status(403).json({ error: `Permission denied: requires ${requiredPermission}` });
      return;
    }

    // Check SaaS subscription status for mutating operations
    const sub = db
      .prepare(
        'SELECT status, current_period_end, grace_ends_at, trial_ends_at FROM business_subscriptions WHERE business_id = ? ORDER BY id DESC LIMIT 1'
      )
      .get(bizId) as
      | { status: string; current_period_end: string; grace_ends_at: string | null; trial_ends_at: string | null }
      | undefined;

    const subStatus = sub?.status || 'expired';
    req.businessSubscriptionStatus = subStatus;

    const isRead = req.method.toUpperCase() === 'GET';
    const isRestrictedSub = subStatus === 'expired' || subStatus === 'cancelled' || subStatus === 'suspended';
    if (!isRead && isRestrictedSub && !options?.allowWhenSubscriptionExpired) {
      res.status(402).json({
        error:
          'Business SaaS subscription is expired or suspended. Read-only access and data exports remain available; renew your plan to continue editing operational records.',
        subscriptionStatus: subStatus,
      });
      return;
    }

    req.membership = {
      id: membership.id,
      business_id: membership.business_id,
      branch_id: membership.branch_id,
      user_id: membership.user_id,
      staff_role: membership.staff_role,
      permissions: perms,
      status: membership.status,
    };
    next();
  };
}

/**
 * Resolves the effective branchId for queries/writes:
 * If staff is restricted to a branch, forces that branchId and rejects attempts to query/write another branch.
 */
export function resolveScopedBranchId(req: Request, requestedBranchId?: number | string | null): number | null {
  const assigned = req.membership?.branch_id ?? null;
  const reqNum = requestedBranchId ? Number(requestedBranchId) : null;
  if (assigned !== null) {
    if (reqNum && reqNum !== assigned) {
      throw Object.assign(new Error('Forbidden: staff member is restricted to their assigned branch'), { status: 403 });
    }
    return assigned;
  }
  return reqNum && Number.isInteger(reqNum) && reqNum > 0 ? reqNum : null;
}

// Simple sliding-window in-memory rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(windowMs: number, maxHits: number, keyPrefix: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${keyPrefix}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxHits) {
      res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
      return;
    }
    next();
  };
}
