import React, { useEffect, useState } from 'react';
import { QrCode, Check, Utensils } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR, todayIST } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatusBadge } from '../components/UI';

export function AttendancePage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [date, setDate] = useState(todayIST());
  const [mealSlot, setMealSlot] = useState<'breakfast' | 'lunch' | 'snacks' | 'dinner'>('lunch');
  const [roster, setRoster] = useState<Array<Record<string, unknown>>>([]);
  const [headcount, setHeadcount] = useState<Array<{ meal_slot: string; present_count: number }>>([]);
  const [leaveRequests, setLeaveRequests] = useState<Array<Record<string, unknown>>>([]);
  const [correctionRequests, setCorrectionRequests] = useState<Array<Record<string, unknown>>>([]);
  const [qrInput, setQrInput] = useState('');
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraKind, setExtraKind] = useState<'extra_meal' | 'guest_meal'>('guest_meal');
  const [extraQty, setExtraQty] = useState('1');
  const [extraPrice, setExtraPrice] = useState('90');
  const [guestName, setGuestName] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [attRes, reqRes] = await Promise.all([
        apiFetch<{ roster: Array<Record<string, unknown>>; headcount: Array<{ meal_slot: string; present_count: number }> }>(
          `/api/businesses/${bizId}/attendance?date=${date}&mealSlot=${mealSlot}`
        ),
        apiFetch<{ leaveRequests: Array<Record<string, unknown>>; correctionRequests: Array<Record<string, unknown>> }>(
          `/api/businesses/${bizId}/attendance/requests`
        ),
      ]);
      setRoster(attRes.roster);
      setHeadcount(attRes.headcount);
      setLeaveRequests(reqRes.leaveRequests);
      setCorrectionRequests(reqRes.correctionRequests);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId, date, mealSlot]);

  const markSingle = async (customerId: number, status: 'present' | 'absent' | 'leave') => {
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/attendance/mark`, {
        method: 'POST',
        body: JSON.stringify({ date, mealSlot, entries: [{ customerId, status }] }),
      });
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const markAllPresent = async () => {
    if (!bizId || roster.length === 0) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/attendance/mark`, {
        method: 'POST',
        body: JSON.stringify({
          date,
          mealSlot,
          entries: roster
            .filter((r) => r.customer_status === 'active')
            .map((r) => ({ customerId: Number(r.customer_id), status: 'present' })),
        }),
      });
      setMsg('Marked all active customers present.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const submitQr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || !qrInput.trim()) return;
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ customer: { full_name: string; customer_code: string } }>(
        `/api/businesses/${bizId}/attendance/qr-checkin`,
        {
          method: 'POST',
          body: JSON.stringify({ qrToken: qrInput.trim(), mealSlot, date }),
        }
      );
      setMsg(`QR Check-in success: ${res.customer.full_name} (${res.customer.customer_code})`);
      setQrInput('');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const logExtraMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    try {
      const res = await apiFetch<{ totalPrice: number }>(`/api/businesses/${bizId}/attendance/extra-meal`, {
        method: 'POST',
        body: JSON.stringify({
          mealDate: date,
          mealSlot,
          mealKind: extraKind,
          quantity: Number(extraQty),
          unitPrice: Number(extraPrice),
          guestName,
          paymentStatus: 'paid_cash',
        }),
      });
      setExtraOpen(false);
      setGuestName('');
      setMsg(`Logged ${extraKind.replace('_', ' ')} (${formatINR(res.totalPrice)}).`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const reviewLeave = async (reqId: number, decision: 'approved' | 'rejected') => {
    if (!bizId) return;
    await apiFetch(`/api/businesses/${bizId}/attendance/requests/leave/${reqId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setMsg(`Leave request ${decision}.`);
    load();
  };

  const reviewCorrection = async (reqId: number, decision: 'approved' | 'rejected') => {
    if (!bizId) return;
    await apiFetch(`/api/businesses/${bizId}/attendance/requests/correction/${reqId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setMsg(`Correction request ${decision}.`);
    load();
  };

  return (
    <AppShell title="Attendance, QR Check-In & Kitchen Headcount" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      {/* Headcount & Controls */}
      <div className="mb-4 grid gap-3 xl:grid-cols-3">
        <div className="xl:col-span-2 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-lg border px-2.5 py-1.5 text-xs" />
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-xs font-semibold">
            {(['breakfast', 'lunch', 'snacks', 'dinner'] as const).map((slot) => (
              <button
                key={slot}
                onClick={() => setMealSlot(slot)}
                className={`rounded px-2.5 py-1 capitalize ${mealSlot === slot ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600'}`}
              >
                {slot}
              </button>
            ))}
          </div>
          {hasPermission('attendance.mark') && (
            <>
              <button onClick={markAllPresent} className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">
                <Check className="h-3.5 w-3.5" /> Bulk Mark Present
              </button>
              <button onClick={() => setExtraOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700">
                <Utensils className="h-3.5 w-3.5" /> + Guest / Extra Meal
              </button>
            </>
          )}
        </div>

        {/* QR Check-in */}
        {hasPermission('attendance.mark') && (
          <form onSubmit={submitQr} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/50 p-3">
            <QrCode className="h-5 w-5 text-teal-700 shrink-0" />
            <input
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              placeholder="Scan / Paste Customer QR Token"
              className="flex-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs"
            />
            <button type="submit" className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">Check In</button>
          </form>
        )}
      </div>

      {/* Kitchen Headcount Pills */}
      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <span className="font-semibold text-slate-600 py-1">Kitchen Headcount ({formatDateIN(date)}):</span>
        {headcount.length === 0 ? (
          <span className="text-slate-400 py-1">No check-ins recorded yet</span>
        ) : (
          headcount.map((h) => (
            <span key={h.meal_slot} className="rounded-full bg-white border border-slate-200 px-3 py-1 font-semibold capitalize text-slate-800">
              {h.meal_slot}: {h.present_count}
            </span>
          ))
        )}
      </div>

      {/* Roster Table */}
      <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        {loading ? (
          <LoadingState />
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="p-3">Customer</th>
                <th className="p-3">QR Token</th>
                <th className="p-3">Status ({mealSlot})</th>
                <th className="p-3">Marked By</th>
                {hasPermission('attendance.mark') && <th className="p-3 text-right">Mark</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roster.map((r) => (
                <tr key={String(r.customer_id)} className="hover:bg-slate-50">
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{String(r.full_name)}</div>
                    <div className="text-slate-500">{String(r.customer_code)} • {String(r.dietary_preference)}</div>
                  </td>
                  <td className="p-3"><code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">{String(r.qr_token)}</code></td>
                  <td className="p-3">
                    {r.attendance_status ? (
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={String(r.attendance_status)} />
                        <span className="text-[11px] text-slate-400">({String(r.check_in_method)})</span>
                      </div>
                    ) : (
                      <span className="text-slate-400">Not marked</span>
                    )}
                  </td>
                  <td className="p-3 text-slate-500">{String(r.marked_by_name || '-')}</td>
                  {hasPermission('attendance.mark') && (
                    <td className="p-3 text-right space-x-1">
                      <button onClick={() => markSingle(Number(r.customer_id), 'present')} className="rounded bg-emerald-50 px-2 py-1 font-semibold text-emerald-700 hover:bg-emerald-100">Present</button>
                      <button onClick={() => markSingle(Number(r.customer_id), 'absent')} className="rounded bg-rose-50 px-2 py-1 font-semibold text-rose-700 hover:bg-rose-100">Absent</button>
                      <button onClick={() => markSingle(Number(r.customer_id), 'leave')} className="rounded bg-indigo-50 px-2 py-1 font-semibold text-indigo-700 hover:bg-indigo-100">Leave</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Leave & Correction Requests */}
      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Leave & Meal-Pause Requests</h3>
          <div className="space-y-2 text-xs">
            {leaveRequests.length === 0 ? (
              <p className="text-slate-500">No leave requests.</p>
            ) : (
              leaveRequests.map((l) => (
                <div key={String(l.id)} className="rounded-lg border border-slate-100 p-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">{String(l.customer_name)} ({String(l.request_type).replace('_', ' ')})</div>
                    <div className="text-slate-500">{formatDateIN(String(l.start_date))} → {formatDateIN(String(l.end_date))} • {String(l.reason)}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={String(l.status)} />
                    {l.status === 'pending' && hasPermission('attendance.approve_requests') && (
                      <>
                        <button onClick={() => reviewLeave(Number(l.id), 'approved')} className="rounded bg-emerald-600 px-2 py-1 font-semibold text-white">Approve</button>
                        <button onClick={() => reviewLeave(Number(l.id), 'rejected')} className="rounded bg-rose-600 px-2 py-1 font-semibold text-white">Reject</button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Attendance Correction Requests</h3>
          <div className="space-y-2 text-xs">
            {correctionRequests.length === 0 ? (
              <p className="text-slate-500">No correction requests.</p>
            ) : (
              correctionRequests.map((c) => (
                <div key={String(c.id)} className="rounded-lg border border-slate-100 p-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">{String(c.customer_name)} • {formatDateIN(String(c.attendance_date))} ({String(c.meal_slot)})</div>
                    <div className="text-slate-500">Requested: {String(c.requested_status)} — {String(c.reason)}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={String(c.status)} />
                    {c.status === 'pending' && hasPermission('attendance.approve_requests') && (
                      <>
                        <button onClick={() => reviewCorrection(Number(c.id), 'approved')} className="rounded bg-emerald-600 px-2 py-1 font-semibold text-white">Approve</button>
                        <button onClick={() => reviewCorrection(Number(c.id), 'rejected')} className="rounded bg-rose-600 px-2 py-1 font-semibold text-white">Reject</button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <Modal open={extraOpen} title="Record Guest / Extra Meal" onClose={() => setExtraOpen(false)}>
        <form onSubmit={logExtraMeal} className="space-y-3">
          <select value={extraKind} onChange={(e) => setExtraKind(e.target.value as typeof extraKind)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="guest_meal">Guest Meal</option>
            <option value="extra_meal">Extra Meal</option>
          </select>
          <input value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder="Guest / Customer Name" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <input required type="number" min={1} value={extraQty} onChange={(e) => setExtraQty(e.target.value)} placeholder="Quantity" className="rounded-xl border px-3 py-2 text-sm" />
            <input required type="number" min={0} value={extraPrice} onChange={(e) => setExtraPrice(e.target.value)} placeholder="Unit Price ₹" className="rounded-xl border px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Meal Sale</button>
        </form>
      </Modal>
    </AppShell>
  );
}
