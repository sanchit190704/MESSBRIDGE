import React from 'react';

const methods = [
  ['cash', 'Cash'],
  ['upi', 'UPI'],
  ['bank_transfer', 'Bank transfer'],
] as const;

export type ManualPaymentMethod = (typeof methods)[number][0];

export function PaymentMethodField({ label, value, onChange }: {
  label: string;
  value: ManualPaymentMethod;
  onChange: (method: ManualPaymentMethod) => void;
}) {
  return (
    <label className="block text-xs font-medium text-slate-700">
      {label}
      <select value={value} onChange={(event) => {
        const method = methods.find(([code]) => code === event.target.value);
        if (method) onChange(method[0]);
      }} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
        {methods.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
    </label>
  );
}

