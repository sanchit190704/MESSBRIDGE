import { config } from '../config.js';
import { verifyHmacSha256 } from '../utils/crypto.js';
import { toPaise } from '../utils/money.js';

export interface GatewayOrderResult {
  orderId: string;
  amountPaise: number;
  currency: 'INR';
  keyId: string;
}

export async function createRazorpayOrder(params: {
  amountInr: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<GatewayOrderResult> {
  if (!config.razorpay.isConfigured) {
    throw new Error(
      'Online payment gateway (Razorpay) is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env to enable live online checkout.'
    );
  }

  const amountPaise = toPaise(params.amountInr);
  const authHeader = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');

  const resp = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: params.receipt,
      notes: params.notes || {},
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Razorpay order creation failed (${resp.status}): ${errText}`);
  }

  const data = (await resp.json()) as { id: string; amount: number; currency: 'INR' };
  return {
    orderId: data.id,
    amountPaise: data.amount,
    currency: 'INR',
    keyId: config.razorpay.keyId,
  };
}

export function verifyRazorpayCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
  if (!config.razorpay.keySecret) return false;
  return verifyHmacSha256(config.razorpay.keySecret, `${orderId}|${paymentId}`, signature);
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
  if (!config.razorpay.webhookSecret) return false;
  return verifyHmacSha256(config.razorpay.webhookSecret, rawBody, signature);
}
