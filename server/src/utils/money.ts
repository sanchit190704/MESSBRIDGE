/**
 * Exact integer-paise monetary arithmetic to prevent floating-point drift.
 */

export function toPaise(amount: number | string): number {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function roundMoney(amount: number | string): number {
  return fromPaise(toPaise(amount));
}

export function addMoney(...amounts: Array<number | string>): number {
  const total = amounts.reduce<number>((sum, val) => sum + toPaise(val), 0);
  return fromPaise(total);
}

export function subMoney(a: number | string, b: number | string): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

export function mulMoney(amount: number | string, qty: number): number {
  return fromPaise(Math.round(toPaise(amount) * qty));
}

export function formatINR(amount: number | string): string {
  const num = roundMoney(amount);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}
