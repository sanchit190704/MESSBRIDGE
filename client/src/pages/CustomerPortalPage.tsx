import { WhatsAppReceipt } from '../components/WhatsAppReceipt';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, QrCode, Calendar, FileText } from 'lucide-react';
import { SimpleRoleLayout } from '../components/Layout';
import { apiFetch, formatDateIN, formatINR, todayIST } from '../lib/api';
import { AlertBanner, LoadingState, StatCard, StatusBadge } from '../components/UI';

import { useAuth } from '../context/AuthContext';
import { BookingDashboard } from '../components/Bookings';

export function CustomerPortalPage() {
  const { user } = useAuth();
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Leave request
  const [reqType, setReqType] = useState<'leave' | 'meal_pause'>('leave');
  const [startDate, setStartDate] = useState(todayIST());
  const [endDate, setEndDate] = useState(todayIST());
  const [reason, setReason] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/portal/dashboard');
      setData(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const profiles = (data?.customerProfiles as Array<Record<string, unknown>>) || [];
  const primaryProfile = profiles[0] || null;
  const subscriptions = (data?.subscriptions as Array<Record<string, unknown>>) || [];
  const today = todayIST();
  const activePlan = subscriptions.find(s => s.status === 'active' && String(s.start_date) <= today && String(s.end_date) >= today && s.customer_id === primaryProfile?.id);
  const daysLeft = activePlan ? Math.round((Date.parse(String(activePlan.end_date)) - Date.parse(today)) / 86400000) : 0;
  const invoices = (data?.invoices as Array<Record<string, unknown>>) || [];
  const payments = (data?.payments as Array<Record<string, unknown>>) || [];
  const menus = (data?.menus as Array<Record<string, unknown>>) || [];
  const attendance = (data?.attendance as Array<Record<string, unknown>>) || [];
  const announcements = (data?.announcements as Array<Record<string, unknown>>) || [];
  const enquiries = (data?.enquiries as Array<Record<string, unknown>>) || [];

  const submitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryProfile) return;
    setErr('');
    try {
      await apiFetch('/api/portal/leave-request', {
        method: 'POST',
        body: JSON.stringify({
          customerId: Number(primaryProfile.id),
          requestType: reqType,
          startDate,
          endDate,
          mealSlots: ['lunch', 'dinner'],
          reason,
        }),
      });
      setReason('');
      setMsg('Leave / meal-pause request submitted to mess owner.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const selfCheckIn = async (mealSlot: string) => {
    if (!primaryProfile) return;
    setErr('');
    try {
      await apiFetch('/api/portal/self-checkin', {
        method: 'POST',
        body: JSON.stringify({ customerId: Number(primaryProfile.id), mealSlot }),
      });
      setMsg(`Checked in for ${mealSlot}!`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const requestPrivacy = async (requestType: 'account_deletion') => {
    await apiFetch('/api/auth/privacy-request', {
      method: 'POST',
      body: JSON.stringify({ requestType, notes: 'Customer requested account deletion via portal' }),
    });
    setMsg('Account deletion request logged for review.');
  };

  return (
    <SimpleRoleLayout title="My Mess & Student Portal" roleLabel="Customer">
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      {user?.role === 'customer' && <BookingDashboard />}
      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Current Mess"
              value={primaryProfile ? String(primaryProfile.business_name) : 'Not Enrolled'}
              subtext={primaryProfile ? `${String(primaryProfile.customer_code)} • ${String(primaryProfile.locality)}` : 'Browse marketplace to join'}
              tone="teal"
            />
            <StatCard
              label="Active Meal Plan"
              value={activePlan ? String(activePlan.plan_name) : 'None'}
              subtext={activePlan ? `${daysLeft === 0 ? "Ends today" : daysLeft + " days left"} · ${formatDateIN(String(activePlan.end_date))}` : '-'}
            />
            <StatCard
              label="Outstanding Balance"
              value={formatINR(Number(data?.outstandingBalance || 0))}
              tone={Number(data?.outstandingBalance || 0) > 0 ? 'rose' : 'default'}
            />
            <StatCard
              label="Marketplace Enquiries"
              value={enquiries.length}
              subtext="Active & historical enquiries"
              tone="indigo"
            />
          </div>

          {primaryProfile && (
            <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <QrCode className="h-5 w-5 text-teal-700" />
                <div>
                  <div className="font-bold text-slate-900">Your Dining QR Token</div>
                  <code className="text-teal-900 font-semibold">{String(primaryProfile.qr_token)}</code>
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={() => selfCheckIn('lunch')} className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white">Self Check-In (Lunch)</button>
                <button onClick={() => selfCheckIn('dinner')} className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white">Self Check-In (Dinner)</button>
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Menus & Announcements */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900">Daily & Weekly Mess Menu</h2>
              {menus.length === 0 ? (
                <p className="text-xs text-slate-500">No menus published yet.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {menus.map((m) => {
                    const items: Array<{ name: string }> = JSON.parse(String(m.items_json || '[]'));
                    return (
                      <div key={String(m.id)} className="rounded-xl bg-slate-50 p-3">
                        <div className="font-bold uppercase text-teal-800">{formatDateIN(String(m.menu_date))} • {String(m.meal_slot)}</div>
                        <div className="mt-1 text-slate-700">{items.map((i) => i.name).join(', ')}</div>
                      </div>
                    );
                  })}
                </div>
              )}

              {announcements.length > 0 && (
                <div className="border-t pt-3">
                  <h3 className="text-xs font-bold uppercase text-slate-500 mb-2">Announcements</h3>
                  {announcements.map((a) => (
                    <div key={String(a.id)} className="mb-2 rounded-lg border p-2.5 text-xs">
                      <div className="font-bold">{String(a.title)}</div>
                      <div className="text-slate-600">{String(a.message)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Leave / Meal-Pause Form */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-teal-700" /> Submit Leave / Meal-Pause Request
              </h2>
              {primaryProfile ? (
                <form onSubmit={submitLeave} className="space-y-3 text-xs">
                  <select value={reqType} onChange={(e) => setReqType(e.target.value as typeof reqType)} className="w-full rounded-xl border px-3 py-2">
                    <option value="leave">Planned Leave</option>
                    <option value="meal_pause">Temporary Meal Pause</option>
                  </select>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="rounded-xl border px-3 py-2" />
                    <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="rounded-xl border px-3 py-2" />
                  </div>
                  <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (e.g. Travelling home)" className="w-full rounded-xl border px-3 py-2" />
                  <button type="submit" className="w-full rounded-xl bg-teal-700 py-2 font-semibold text-white">Submit Request</button>
                </form>
              ) : (
                <Link to="/" className="inline-block text-xs font-semibold text-teal-700 underline">Discover and join a Nagpur mess →</Link>
              )}

              <div className="border-t pt-3">
                <h3 className="text-xs font-bold uppercase text-slate-500 mb-2">Recent Attendance</h3>
                <div className="space-y-1.5 text-xs max-h-40 overflow-y-auto">
                  {attendance.map((at) => (
                    <div key={String(at.id)} className="flex justify-between">
                      <span>{formatDateIN(String(at.attendance_date))} • {String(at.meal_slot)}</span>
                      <StatusBadge status={String(at.status)} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Invoices, Receipts & Enquiries */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">My Invoices & Payment Receipts</h2>
              <div className="space-y-2 text-xs">
                {invoices.map((i) => (
                  <div key={String(i.id)} className="flex items-center justify-between border-b pb-2">
                    <div>
                      <div className="font-bold">{String(i.invoice_number)}</div>
                      <div className="text-slate-500">Due: {formatINR(Number(i.balance_due))} / {formatINR(Number(i.total_amount))}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={String(i.status)} />
                      <a href={`/api/portal/invoices/${i.id}/pdf`} target="_blank" rel="noreferrer" className="text-teal-700 font-semibold">PDF</a>
                    </div>
                  </div>
                ))}
                {payments.map((p) => (
                  <div key={String(p.id)} className="flex items-center justify-between border-b pb-2">
                    <div>
                      <div className="font-semibold">Receipt {String(p.receipt_number)}</div>
                      <div className="text-slate-500">{formatDateIN(String(p.paid_at))} • {String(p.payment_method).toUpperCase()}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold">{formatINR(Number(p.amount))}</span>
                      <WhatsAppReceipt payment={p} business={String(p.business_name)} />
                      <a href={`/api/portal/payments/${p.id}/receipt/pdf`} target="_blank" rel="noreferrer" className="text-teal-700 font-semibold inline-flex items-center gap-0.5">
                        <FileText className="h-3 w-3" /> Receipt
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900">My Marketplace Enquiries</h2>
              <div className="space-y-2 text-xs">
                {enquiries.map((e) => (
                  <div key={String(e.id)} className="flex items-center justify-between border-b pb-2">
                    <div>
                      <Link to={`/mess/${String(e.business_slug)}`} className="font-bold text-teal-800 hover:underline">{String(e.business_name)}</Link>
                      <div className="text-slate-500">{String(e.enquiry_code)} • {String(e.enquiry_type).replace('_', ' ')}</div>
                    </div>
                    <StatusBadge status={String(e.status)} />
                  </div>
                ))}
              </div>

              <div className="border-t pt-3 flex flex-wrap gap-2 text-xs">
                <a href="/api/auth/my-data-export" className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 font-semibold">
                  <Download className="h-3.5 w-3.5" /> Export My Data
                </a>
                <button onClick={() => requestPrivacy('account_deletion')} className="rounded-lg border border-rose-200 px-3 py-1.5 font-semibold text-rose-700">
                  Request Account Deletion
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </SimpleRoleLayout>
  );
}
