import type { DatabaseSync } from 'node:sqlite';
import { generateCode } from '../utils/crypto.js';
import { roundMoney } from '../utils/money.js';

export function acquisitionTerms(policy: Record<string, unknown>, date: string) {
  const model = policy.activeModel === 'monthly_active_20' ? 'monthly_active_20' : 'one_time_100';
  const configured = Number(model === 'monthly_active_20' ? policy.monthlyActivePerCustomerInr : policy.oneTimeFeeInr);
  const amount = Number.isFinite(configured) && configured > 0 ? roundMoney(configured) : 0;
  return { model, amount, month: date.slice(0, 7) };
}

export function recordAcquisitionFee(db: DatabaseSync, input: {
  businessId: number;
  customerId: number;
  enquiryId: number;
  terms: ReturnType<typeof acquisitionTerms>;
  finalFee: number;
  verificationStatus: string;
  now: string;
}) {
  const { businessId, customerId, enquiryId, terms, finalFee, verificationStatus, now } = input;
  const existing = db.prepare(`SELECT 1 FROM acquisition_fees
    WHERE business_id = ? AND customer_id = ? AND (
      (policy_model = ? AND billing_month = ?) OR (enquiry_id = ? AND final_amount > 0)
      OR (? = 'one_time_100' AND policy_model = 'one_time_100' AND final_amount > 0))
    LIMIT 1`).get(businessId, customerId, terms.model, terms.month, enquiryId, terms.model);
  if (existing) return null;
  const result = db.prepare(`INSERT INTO acquisition_fees (fee_number, business_id, enquiry_id, customer_id, policy_model,
    billing_month, base_amount, final_amount, verification_status, payment_status, owner_confirmed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`).run(generateCode('ACQ'), businessId, enquiryId, customerId,
      terms.model, terms.month, terms.amount, finalFee, verificationStatus, now, now, now);
  return db.prepare('SELECT * FROM acquisition_fees WHERE id = ?').get(result.lastInsertRowid);
}
