import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT || 4000),
  appName: process.env.APP_NAME || 'MessBridge Nagpur',
  appUrl: process.env.APP_URL || 'http://localhost:4000',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  timezone: 'Asia/Kolkata',
  currency: 'INR',
  dbPath: path.resolve(PROJECT_ROOT, process.env.DB_PATH || './data/messbridge.sqlite'),
  uploadDir: path.resolve(PROJECT_ROOT, process.env.UPLOAD_DIR || './storage/uploads'),
  backupDir: path.resolve(PROJECT_ROOT, process.env.BACKUP_DIR || './storage/backups'),
  sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-in-production-32chars',
  csrfSecret: process.env.CSRF_SECRET || 'dev-csrf-secret-change-in-production-32chars',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID || '',
    keySecret: process.env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    isConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'MessBridge <no-reply@messbridge.local>',
    isConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
  },
  whatsapp: {
    apiToken: process.env.WHATSAPP_API_TOKEN || '',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    isConfigured: Boolean(process.env.WHATSAPP_API_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
  },
  webPush: {
    publicKey: process.env.VAPID_PUBLIC_KEY || '',
    privateKey: process.env.VAPID_PRIVATE_KEY || '',
    subject: process.env.VAPID_SUBJECT || 'mailto:support@messbridge.local',
    isConfigured: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
  },
};
