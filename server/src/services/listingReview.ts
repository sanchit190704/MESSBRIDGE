import type { DatabaseSync } from 'node:sqlite';
import { logAudit } from './audit.js';
import { dispatchNotification } from './notifications.js';

export function requestListingRereview(db: DatabaseSync, businessId: number, actorUserId: number, now: string): string | null {
  const existing = db.prepare(`SELECT b.name FROM businesses b JOIN marketplace_listings ml ON ml.business_id = b.id
    WHERE b.id = ? AND b.approval_status = 'approved' AND b.deleted_at IS NULL`).get(businessId);
  if (!existing) return null;
  db.prepare("UPDATE businesses SET approval_status = 'pending', verified_badge = 0, rejection_reason = NULL, updated_at = ? WHERE id = ?")
    .run(now, businessId);
  db.prepare('UPDATE marketplace_listings SET is_published = 0, submitted_at = ?, updated_at = ? WHERE business_id = ?')
    .run(now, now, businessId);
  logAudit(db, { actorUserId, businessId, entityType: 'business', entityId: businessId,
    action: 'business.listing_review_requested', before: { approval_status: 'approved' }, after: { approval_status: 'pending' } });
  return String(existing.name);
}

export async function notifyListingReview(db: DatabaseSync, businessId: number, name: string, title: string) {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'super_admin' AND status = 'active' AND deleted_at IS NULL").all();
  await Promise.all(admins.map(({ id }) => dispatchNotification(db, { userId: Number(id), businessId,
    type: 'business_listing_submitted', title, body: name, linkUrl: '/admin?tab=approvals', channels: ['in_app'] })));
}
