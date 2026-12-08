import { DatabaseSync } from 'node:sqlite';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { nowIso } from '../utils/date.js';

export interface NotifyInput {
  userId: number;
  businessId?: number | null;
  type: string;
  title: string;
  body: string;
  emailBody?: string;
  linkUrl?: string | null;
  channels?: Array<'in_app' | 'email' | 'whatsapp' | 'web_push'>;
}

export async function dispatchNotification(db: DatabaseSync, input: NotifyInput): Promise<number> {
  const now = nowIso();
  const user = db
    .prepare('SELECT id, email, phone FROM users WHERE id = ? AND deleted_at IS NULL')
    .get(input.userId) as { id: number; email: string | null; phone: string | null } | undefined;

  if (!user) return 0;

  const prefs = db
    .prepare('SELECT * FROM notification_preferences WHERE user_id = ?')
    .get(input.userId) as
    | {
        in_app_enabled: number;
        email_enabled: number;
        whatsapp_enabled: number;
        push_enabled: number;
      }
    | undefined;

  const res = db
    .prepare(
      'INSERT INTO notifications (user_id, business_id, type, title, body, link_url, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
    )
    .run(input.userId, input.businessId ?? null, input.type, input.title, input.body, input.linkUrl ?? null, now);
  const notificationId = Number(res.lastInsertRowid);

  const channels = input.channels || ['in_app', 'email'];
  const insDel = db.prepare(`
    INSERT INTO notification_deliveries (notification_id, channel, recipient, status, attempts, provider_message_id, error_message, last_attempt_at, created_at)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
  `);

  for (const ch of channels) {
    if (ch === 'in_app') {
      if (prefs && !prefs.in_app_enabled) continue;
      insDel.run(notificationId, 'in_app', `user:${user.id}`, 'delivered', `inapp-${notificationId}`, null, now, now);
    } else if (ch === 'email') {
      if (prefs && !prefs.email_enabled) continue;
      if (!user.email) {
        insDel.run(notificationId, 'email', null, 'failed', null, 'User has no email address', now, now);
        continue;
      }
      if (!config.smtp.isConfigured) {
        insDel.run(
          notificationId,
          'email',
          user.email,
          'skipped_unconfigured',
          null,
          'SMTP credentials not configured in environment',
          now,
          now
        );
        continue;
      }
      try {
        const transporter = nodemailer.createTransport({
          host: config.smtp.host,
          port: config.smtp.port,
          secure: config.smtp.secure,
          auth: { user: config.smtp.user, pass: config.smtp.pass },
        });
        const info = await transporter.sendMail({
          from: config.smtp.from,
          to: user.email,
          subject: input.title,
          text: input.emailBody ?? input.body,
        });
        insDel.run(notificationId, 'email', user.email, 'delivered', info.messageId || null, null, now, now);
      } catch (err) {
        insDel.run(
          notificationId,
          'email',
          user.email,
          'failed',
          null,
          err instanceof Error ? err.message : 'SMTP delivery error',
          now,
          now
        );
      }
    } else if (ch === 'whatsapp') {
      if (!prefs?.whatsapp_enabled) continue;
      if (!config.whatsapp.isConfigured) {
        insDel.run(
          notificationId,
          'whatsapp',
          user.phone,
          'skipped_unconfigured',
          null,
          'WhatsApp Business API credentials not configured',
          now,
          now
        );
        continue;
      }
      if (!user.phone) {
        insDel.run(notificationId, 'whatsapp', null, 'failed', null, 'User has no phone number', now, now);
        continue;
      }
      try {
        const waResp = await fetch(
          `https://graph.facebook.com/v21.0/${config.whatsapp.phoneNumberId}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.whatsapp.apiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: user.phone.replace(/[^\d]/g, ''),
              type: 'text',
              text: { body: `${input.title}\n${input.body}` },
            }),
          }
        );
        if (!waResp.ok) {
          const errBody = await waResp.text();
          insDel.run(notificationId, 'whatsapp', user.phone, 'failed', null, `HTTP ${waResp.status}: ${errBody.slice(0, 200)}`, now, now);
        } else {
          const waJson = (await waResp.json()) as { messages?: Array<{ id: string }> };
          insDel.run(notificationId, 'whatsapp', user.phone, 'delivered', waJson.messages?.[0]?.id || null, null, now, now);
        }
      } catch (err) {
        insDel.run(
          notificationId,
          'whatsapp',
          user.phone,
          'failed',
          null,
          err instanceof Error ? err.message : 'WhatsApp delivery error',
          now,
          now
        );
      }
    } else if (ch === 'web_push') {
      if (!prefs?.push_enabled) continue;
      if (!config.webPush.isConfigured) {
        insDel.run(
          notificationId,
          'web_push',
          `user:${user.id}`,
          'skipped_unconfigured',
          null,
          'VAPID keys not configured',
          now,
          now
        );
      }
    }
  }

  return notificationId;
}
