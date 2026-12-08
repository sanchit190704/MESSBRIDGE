import { CheckCircle2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR, todayIST } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatusBadge } from './UI';

const field = 'mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm';
const button = 'rounded-lg border px-3 py-2 text-xs font-semibold text-teal-800 disabled:opacity-50';
const methods = [['upi', 'UPI'], ['cash', 'Cash'], ['bank_transfer', 'Bank transfer']] as const;
const statuses = ['pending', 'accepted', 'payment_pending', 'confirmed', 'active', 'completed', 'rejected', 'cancelled', 'expired'];
const labelStatus = (status: string) => status.replaceAll('_', ' ');

export function BookingForm({ plan, mess, onClose }: { plan: Record<string, unknown>; mess: Record<string, unknown>; onClose: () => void }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const price = Number(plan.price);
  const deposit = Number(plan.deposit_amount || 0);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || user?.role !== 'customer') return;
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch<{ bookingCode: string }>('/api/portal/bookings', {
        method: 'POST', body: JSON.stringify({ businessId: Number(mess.id), mealPlanId: Number(plan.id),
          customerName: fields.get('name'), customerPhone: fields.get('phone'), customerEmail: fields.get('email'),
          preferredStartDate: fields.get('date'), paymentMethod: fields.get('method'), notes: fields.get('notes'),
          expectedPrice: price, expectedDeposit: deposit, acceptTerms: fields.has('terms') }),
      });
      setCode(response.bookingCode);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return <Modal open title="Book meal plan" onClose={() => { if (!busy) onClose(); }}>
    <p className="mb-3 text-sm"><strong>{String(mess.name)} · {String(plan.name)}</strong><br />
      {formatINR(price)} for {String(plan.duration_days)} days {deposit > 0 && <span> + {formatINR(deposit)} deposit</span>}
    </p>
    {code ? <div role="status" className="food-booked text-sm"><CheckCircle2 size={23} aria-hidden="true" /><p>Booking {code} was submitted. <Link className="underline" to="/portal">View My Bookings</Link></p></div> :
      user?.role !== 'customer' ? <p className="text-sm">
        <Link className="text-teal-800 underline" to={`/login?next=${encodeURIComponent(location.pathname)}`}>Sign in with a customer account</Link> to book this plan.
      </p> :
      <form onSubmit={submit} className="space-y-3 text-sm">
        <AlertBanner type="error" message={error} onClose={() => setError('')} />
        <label className="block">Full name<input className={field} name="name" required minLength={2} maxLength={120} defaultValue={user.full_name} autoComplete="name" /></label>
        <label className="block">Mobile number<input className={field} name="phone" required type="tel" pattern="(?:[+]91)?[0-9]{10}" defaultValue={user.phone || ''} autoComplete="tel" /></label>
        <label className="block">Email (optional)<input className={field} name="email" type="email" maxLength={254} defaultValue={user.email || ''} autoComplete="email" /></label>
        <label className="block">Preferred joining date<input className={field} name="date" type="date" min={todayIST()} required /></label>
        <label className="block">Payment preference<select className={field} name="method">{methods.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="block">Additional instructions<textarea className={field} name="notes" maxLength={1000} rows={2} /></label>
        <label className="flex items-start gap-2"><input type="checkbox" name="terms" required /> <span>I accept the <Link to="/terms" target="_blank" className="underline">terms and conditions</Link>.</span></label>
        <button className="w-full rounded-xl bg-teal-700 py-2.5 font-semibold text-white disabled:opacity-50" disabled={busy}>{busy ? 'Submitting…' : 'Confirm Booking'}</button>
      </form>}
  </Modal>;
}

interface Booking {
  id: number;
  booking_code: string;
  booking_status: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  customer_notes: string | null;
  mess_name: string;
  mess_phone: string;
  mess_address: string;
  plan_name: string;
  plan_price: number;
  duration_days: number;
  deposit_amount: number;
  preferred_start_date: string;
  payment_status: string;
  payment_method: string;
  payment_id: number | null;
  rejection_reason: string | null;
  created_at: string;
}
type Action = 'accept' | 'reject' | 'request_payment' | 'record_payment' | 'join' | 'cancel' | 'confirm_free';
const actionTitles: Record<Action, string> = { accept: 'Accept', reject: 'Reject', request_payment: 'Request payment',
  record_payment: 'Record manual payment', join: 'Confirm joining', cancel: 'Cancel booking', confirm_free: 'Confirm free booking' };

export function BookingDashboard({ businessId }: { businessId?: number }) {
  const owner = Boolean(businessId);
  const base = owner ? `/api/businesses/${businessId}/bookings` : '/api/portal/bookings';
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [totals, setTotals] = useState<Array<{ booking_status: string; count: number }>>([]);
  const [filters, setFilters] = useState({ q: '', status: '', date: '' });
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [view, setView] = useState<'all' | 'current' | 'previous'>('all');
  const [history, setHistory] = useState<{ booking: Booking; entries: Array<{ action: string; reason: string | null; actor: string | null; created_at: string }> } | null>(null);
  const [selected, setSelected] = useState<{ booking: Booking; action: Action } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    apiFetch<{ bookings: Booking[]; totals?: typeof totals }>(`${base}?${new URLSearchParams(filters)}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) { setBookings(result.bookings); setTotals(result.totals || []); setError(''); } })
      .catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [base, filters, refresh]);

  const submitAction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || busy) return;
    const { action, booking } = selected;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setActionError('');
    try {
      await apiFetch(`${base}/${booking.id}/${owner ? 'actions' : 'cancel'}`, {
        method: 'POST', body: JSON.stringify({ action, reason: fields.get('reason') || undefined,
          method: fields.get('method') || undefined, reference: fields.get('reference') || undefined, verifiedReceipt: fields.has('verifiedReceipt') }),
      });
      setSelected(null);
      setRefresh((current) => current + 1);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const viewHistory = async (booking: Booking) => {
    try {
      const result = await apiFetch<{ history: NonNullable<typeof history>['entries'] }>(`${base}/${booking.id}/history`);
      setHistory({ booking, entries: result.history });
    } catch (error) {
      setError((error as Error).message);
    }
  };

  const visible = owner || view === 'all' ? bookings : bookings.filter(({ booking_status }) =>
    ['completed', 'rejected', 'cancelled', 'expired'].includes(booking_status) === (view === 'previous'));

  const actions = (booking: Booking): Action[] => {
    const status = booking.booking_status;
    if (!owner) return ['pending','accepted','payment_pending'].includes(status) ? ['cancel'] : [];
    if (status === 'pending') return ['accept','reject'];
    if (status === 'accepted') return booking.payment_status === 'not_required' ? ['confirm_free','reject'] : ['request_payment','record_payment','reject'];
    if (status === 'payment_pending') return ['record_payment','reject'];
    if (status === 'confirmed' && booking.preferred_start_date <= todayIST()) return ['join'];
    return [];
  };

  return <section className="mb-5 space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold">{owner ? 'Bookings' : 'My Bookings'}</h2>
      <button type="button" className={button} onClick={() => setRefresh((v) => v + 1)}>Refresh</button></div>
    <AlertBanner type="error" message={error} onClose={() => setError('')} />
    {owner && <>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {['total','pending','accepted','confirmed','rejected','cancelled','payment_pending'].map((status) => <div key={status} className="rounded-lg bg-slate-50 p-2">
          <dt className="text-xs capitalize text-slate-600">{labelStatus(status)}</dt><dd className="font-bold">
            {status === 'total' ? totals.reduce((sum, row) => sum + row.count, 0) : totals.find((row) => row.booking_status === status)?.count || 0}
          </dd>
        </div>)}
      </dl>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs">Search bookings<input className={field} type="search" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} /></label>
        <label className="text-xs">Status<select className={field} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
          <option value="">All statuses</option>{statuses.map((s) => <option key={s} value={s}>{labelStatus(s)}</option>)}
        </select></label>
        <label className="text-xs">Joining date<input className={field} type="date" value={filters.date} onChange={(e) => setFilters({ ...filters, date: e.target.value })} /></label>
      </div>
    </>}
    {!owner && <label className="block text-xs">Show bookings<select className={field} value={view} onChange={(e) => setView(e.target.value as typeof view)}>
      <option value="all">All bookings</option><option value="current">Current bookings</option><option value="previous">Previous bookings</option>
    </select></label>}
    {loading ? <LoadingState /> : visible.length === 0 ? <p className="text-sm text-slate-600">No bookings to display.</p> :
      visible.map((b) => <article key={b.id} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{owner ? b.customer_name : b.mess_name} · {b.booking_code}</h3>
          <StatusBadge status={b.booking_status} />
        </div>
        <p>{b.plan_name} · {b.duration_days} days · {formatINR(b.plan_price + b.deposit_amount)}</p>
        <p className="text-slate-600">Joining {formatDateIN(b.preferred_start_date)} · Booked {formatDateIN(b.created_at)}</p>
        <p className="capitalize">Payment {labelStatus(b.payment_status)} · {labelStatus(b.payment_method)}</p>
        {!owner && <p>{b.mess_address}</p>}
        {owner && b.customer_notes && <p>{b.customer_notes}</p>}
        {b.rejection_reason && <p className="text-rose-700">{b.rejection_reason}</p>}
        <div className="flex flex-wrap gap-2">
          <a className={button} href={`tel:${owner ? b.customer_phone : b.mess_phone}`}>{owner ? 'Call customer' : 'Call mess owner'}</a>
          {owner && <button className={button} type="button" onClick={() => viewHistory(b)}>View booking history</button>}
          {owner && b.customer_email && <a className={button} href={`mailto:${b.customer_email}`}>Email customer</a>}
          {!owner && b.payment_id && b.payment_status === 'paid' && <a className={button} href={`/api/portal/payments/${b.payment_id}/receipt/pdf`}>Download receipt</a>}
          {actions(b).map((action) => <button className={button} key={action} onClick={() => { setActionError(''); setSelected({ booking: b, action }); }}>{actionTitles[action]}</button>)}
        </div>
      </article>)}
    <Modal open={Boolean(history)} title={`Booking history ${history?.booking.booking_code || ''}`} onClose={() => setHistory(null)}>
      <ol className="space-y-2 text-sm">{history?.entries.map((entry, index) => <li key={`${entry.created_at}-${index}`} className="rounded-lg bg-slate-50 p-2">
        <div className="capitalize">{entry.action.replace('booking.', '').replaceAll('_', ' ')}</div>
        <div className="text-xs text-slate-600">{formatDateIN(entry.created_at)}{entry.actor ? ` · ${entry.actor}` : ''}</div>
        {entry.reason && <p>{entry.reason}</p>}
      </li>)}</ol>
    </Modal>
    <Modal open={Boolean(selected)} title={selected ? actionTitles[selected.action] : ''} onClose={() => { if (!busy) setSelected(null); }}>
      {selected && <form onSubmit={submitAction} className="space-y-3 text-sm">
        <AlertBanner type="error" message={actionError} onClose={() => setActionError('')} />
        <p>{selected.booking.booking_code} · {selected.booking.plan_name}</p>
        {selected.action === 'reject' && <label className="block">Reason<textarea name="reason" required minLength={3} maxLength={400} className={field} /></label>}
        {selected.action === 'record_payment' && <>
          <p>Record {formatINR(selected.booking.plan_price + selected.booking.deposit_amount)} after verifying the funds were received.</p>
          <label className="block">Method<select name="method" className={field} defaultValue={selected.booking.payment_method}>
            {methods.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label className="block">Payment reference or cash voucher<input name="reference" required minLength={3} maxLength={120} className={field} /></label>
          <label className="flex gap-2"><input type="checkbox" name="verifiedReceipt" required /> I verified receipt of the full amount.</label>
        </>}
        <button disabled={busy} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Confirm'}</button>
      </form>}
    </Modal>
  </section>;
}
