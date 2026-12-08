import { DatabaseSync } from 'node:sqlite';
import { nowIso } from '../utils/date.js';

export interface AuditInput {
  actorUserId?: number | null;
  businessId?: number | null;
  branchId?: number | null;
  action: string;
  entityType: string;
  entityId: string | number;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
}

export function logAudit(db: DatabaseSync, input: AuditInput): void {
  db.prepare(`
    INSERT INTO audit_logs (actor_user_id, business_id, branch_id, action, entity_type, entity_id, before_json, after_json, reason, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.actorUserId ?? null,
    input.businessId ?? null,
    input.branchId ?? null,
    input.action,
    input.entityType,
    String(input.entityId),
    input.before !== undefined ? JSON.stringify(input.before) : null,
    input.after !== undefined ? JSON.stringify(input.after) : null,
    input.reason ?? null,
    input.ipAddress ?? null,
    nowIso()
  );
}

export function logSecurityEvent(
  db: DatabaseSync,
  eventType: string,
  severity: 'info' | 'warning' | 'high' | 'critical',
  details: unknown,
  userId?: number | null,
  ipAddress?: string | null
): void {
  db.prepare(`
    INSERT INTO security_events (user_id, event_type, severity, ip_address, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(userId ?? null, eventType, severity, ipAddress ?? null, JSON.stringify(details), nowIso());
}
