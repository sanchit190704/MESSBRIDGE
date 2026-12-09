import React from 'react';
import { formatDateIN, formatINR } from '../lib/api';

export function WhatsAppReceipt({ payment, phone, business }: {
  payment: Record<string, unknown>; phone?: string; business: string;
}) {
  if (!['recorded_manual', 'gateway_verified'].includes(String(payment.verification_status))) return null;
  const digits = (phone || '').replace(/\D/g, '');
  const recipient = /^\d{10}$/.test(digits) ? '91' + digits : digits;
  const text = [
    business + ' — Payment receipt ' + payment.receipt_number,
    'Received ' + formatINR(Number(payment.amount)) + ' via ' + String(payment.payment_method).replaceAll('_', ' '),
    'Paid on ' + formatDateIN(String(payment.paid_at)),
    payment.invoice_number ? 'Invoice ' + payment.invoice_number : '',
  ].filter(Boolean).join('\n');
  return <a className="font-semibold text-teal-700 hover:underline" target="_blank" rel="noreferrer"
    href={'https://wa.me/' + recipient + '?text=' + encodeURIComponent(text)}>Share WhatsApp receipt</a>;
}
