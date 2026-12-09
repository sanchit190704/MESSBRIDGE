import { getDb } from '../db/connection.js';
import { addDaysISO, nowIso, todayIST } from '../utils/date.js';

export function notifyMonthlyRenewals() {
  const today = todayIST();
  getDb().prepare(`
    WITH due AS (
      SELECT s.id, s.business_id, s.end_date, c.full_name, c.user_id, b.name AS business_name, p.name AS plan
      FROM customer_subscriptions s JOIN customers c ON c.id = s.customer_id
      JOIN businesses b ON b.id = s.business_id JOIN meal_plans p ON p.id = s.meal_plan_id
      WHERE s.status = 'active' AND c.deleted_at IS NULL AND p.plan_type = 'monthly'
        AND s.start_date <= ? AND s.end_date BETWEEN ? AND ?
        AND NOT EXISTS (SELECT 1 FROM customer_subscriptions next WHERE next.customer_id = s.customer_id
          AND next.id <> s.id AND next.status = 'active' AND next.start_date <= date(s.end_date, '+1 day') AND next.end_date > s.end_date)
    ), recipients AS (
      SELECT due.*, user_id AS recipient, '/portal' AS link FROM due WHERE user_id IS NOT NULL
      UNION ALL
      SELECT due.*, m.user_id, '/app/customers' FROM due JOIN business_memberships m ON m.business_id = due.business_id
      WHERE m.staff_role = 'owner' AND m.status = 'active'
    )
    INSERT INTO notifications (user_id,business_id,type,title,body,link_url,is_read,created_at)
    SELECT recipient, r.business_id, 'renewal:' || r.id || ':' || end_date, 'Monthly meal plan renewal',
      full_name || ' · ' || plan || ' at ' || business_name || ' ends on ' || end_date || '.', link, 0, ?
    FROM recipients r LEFT JOIN notification_preferences np ON np.user_id = recipient
    WHERE COALESCE(np.fee_reminders,1) = 1 AND COALESCE(np.in_app_enabled,1) = 1
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = recipient AND n.type = 'renewal:' || r.id || ':' || end_date)
  `).run(today, today, addDaysISO(today, 3), nowIso());
}
