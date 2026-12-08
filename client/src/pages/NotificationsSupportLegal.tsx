import React, { useEffect, useState } from 'react';
import { SimpleRoleLayout, PublicLayout } from '../components/Layout';
import { apiFetch, formatDateIN } from '../lib/api';
import { AlertBanner, LoadingState, StatusBadge } from '../components/UI';

export function NotificationsPage() {
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [channels, setChannels] = useState<Record<string, boolean>>({});
  const [prefs, setPrefs] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [nRes, pRes] = await Promise.all([
        apiFetch<{ notifications: Array<Record<string, unknown>>; channelsConfigured: Record<string, boolean> }>('/api/notifications'),
        apiFetch<{ preferences: Record<string, number> }>('/api/notifications/preferences'),
      ]);
      setNotifications(nRes.notifications);
      setChannels(nRes.channelsConfigured);
      setPrefs(pRes.preferences);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const togglePref = async (key: string, val: boolean) => {
    await apiFetch('/api/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify({ [key]: val }),
    });
    setMsg('Notification preference updated.');
    load();
  };

  return (
    <SimpleRoleLayout title="Notifications & Delivery Preferences" roleLabel="Inbox">
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4 text-xs flex flex-wrap gap-4 items-center justify-between">
        <div>
          <strong>Configured Channels:</strong> In-App (Active) • Email SMTP ({channels.emailSmtp ? 'Active' : 'Not configured in .env'}) • WhatsApp ({channels.whatsapp ? 'Active' : 'Not configured'})
        </div>
        <button onClick={() => apiFetch('/api/notifications/read-all', { method: 'POST' }).then(load)} className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white">
          Mark All Read
        </button>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-2.5">
            {notifications.length === 0 ? (
              <div className="rounded-2xl border bg-white p-6 text-sm text-slate-500">No notifications yet.</div>
            ) : (
              notifications.map((n) => (
                <div key={String(n.id)} className={`rounded-xl border p-4 text-xs ${n.is_read ? 'bg-white border-slate-200' : 'bg-teal-50/40 border-teal-200'}`}>
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">{String(n.title)}</span>
                    <span className="text-slate-400">{formatDateIN(String(n.created_at))}</span>
                  </div>
                  <p className="mt-1 text-slate-600">{String(n.body)}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(n.deliveries as Array<{ channel: string; status: string }>).map((d, i) => (
                      <span key={i} className="rounded bg-slate-100 px-2 py-0.5 text-[10px]">
                        {d.channel}: {d.status}
                      </span>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-xs h-fit">
            <h2 className="font-bold text-sm text-slate-900">Preferences</h2>
            {[
              ['inAppEnabled', 'in_app_enabled', 'In-App Notifications'],
              ['emailEnabled', 'email_enabled', 'Email Notifications (when SMTP configured)'],
              ['feeReminders', 'fee_reminders', 'Fee Due & Renewal Reminders'],
              ['menuUpdates', 'menu_updates', 'Menu & Holiday Notices'],
            ].map(([apiField, dbField, label]) => (
              <label key={apiField} className="flex items-center justify-between border-b pb-2">
                <span>{label}</span>
                <input type="checkbox" checked={Boolean(prefs[dbField])} onChange={(e) => togglePref(apiField, e.target.checked)} />
              </label>
            ))}
          </div>
        </div>
      )}
    </SimpleRoleLayout>
  );
}

export function SupportPage() {
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('billing');
  const [message, setMessage] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => {
    apiFetch<{ tickets: Array<Record<string, unknown>> }>('/api/support/tickets')
      .then((d) => setTickets(d.tickets))
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify({ subject, category, priority: 'medium', message }),
    });
    setSubject('');
    setMessage('');
    setMsg('Support ticket submitted.');
    load();
  };

  return (
    <SimpleRoleLayout title="Support Tickets" roleLabel="Help">
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />
      <div className="grid gap-6 lg:grid-cols-2">
        <form onSubmit={createTicket} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-xs h-fit">
          <h2 className="text-sm font-bold text-slate-900">Open a Support Ticket</h2>
          <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="w-full rounded-xl border px-3 py-2" />
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border px-3 py-2">
            <option value="billing">Billing / Subscription</option>
            <option value="acquisition_fee">Marketplace Acquisition Fee</option>
            <option value="technical">Technical Issue</option>
            <option value="account">Account / Privacy</option>
          </select>
          <textarea required rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Describe your issue..." className="w-full rounded-xl border px-3 py-2" />
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2 font-semibold text-white">Submit Ticket</button>
        </form>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2 text-xs">
          <h2 className="text-sm font-bold text-slate-900">Your Tickets</h2>
          {tickets.map((t) => (
            <div key={String(t.id)} className="flex items-center justify-between border-b pb-2">
              <div>
                <div className="font-bold">{String(t.ticket_code)} — {String(t.subject)}</div>
                <div className="text-slate-400">{String(t.category)} • {formatDateIN(String(t.created_at))}</div>
              </div>
              <StatusBadge status={String(t.status)} />
            </div>
          ))}
        </div>
      </div>
    </SimpleRoleLayout>
  );
}

export function PrivacyPolicyPage() {
  return (
    <PublicLayout>
      <div className="mx-auto max-w-3xl px-4 py-10 space-y-4 text-sm text-slate-700">
        <h1 className="text-2xl font-bold text-slate-900">Privacy Policy</h1>
        <p>MessBridge collects only the minimum personal information necessary to operate mess subscriptions, billing receipts, attendance tracking, and marketplace enquiries.</p>
        <p>Business verification documents and private financial ledgers are strictly isolated by business ID and never exposed publicly. Users may export or request deletion of their personal data anytime from their account portal.</p>
      </div>
    </PublicLayout>
  );
}

export function TermsPage() {
  return (
    <PublicLayout>
      <div className="mx-auto max-w-3xl px-4 py-10 space-y-4 text-sm text-slate-700">
        <h1 className="text-2xl font-bold text-slate-900">Terms of Service</h1>
        <p>Mess owners manage their own customer billing and meal operations. Software subscription plans (Starter ₹299/mo, Business ₹799/mo, Multi-Branch Pro ₹1,499/mo) are separate from marketplace acquisition fees.</p>
        <p>Marketplace acquisition fees (₹100 one-time per verified new paying customer under the active policy) apply only to eligible, verified conversions within the attribution window. Listing views and unverified enquiries are free.</p>
      </div>
    </PublicLayout>
  );
}
