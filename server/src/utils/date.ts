/**
 * Date helpers locked to Asia/Kolkata (IST) and DD-MM-YYYY formatting where displayed.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIST(): string {
  const d = new Date(Date.now() + IST_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}

export function addDaysISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysISO(startIso: string, endIso: string): number {
  const [y1, m1, d1] = startIso.split('-').map(Number);
  const [y2, m2, d2] = endIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (24 * 60 * 60 * 1000));
}

export function formatDDMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '-';
  const datePart = isoDate.slice(0, 10);
  const parts = datePart.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

export function currentMonthIST(): string {
  return todayIST().slice(0, 7); // YYYY-MM
}
