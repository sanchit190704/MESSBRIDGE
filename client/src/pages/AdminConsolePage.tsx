import { PaymentReview } from '../components/SubscriptionPayment';
import React, { useEffect, useState } from 'react';
import { Download, HardDriveDownload } from 'lucide-react';
import { SimpleRoleLayout } from '../components/Layout';
import { apiFetch, formatDateIN, formatINR } from '../lib/api';
import { AlertBanner, DashboardSkeleton, MetricBars, Modal, StatCard, StatusBadge } from '../components/UI';

export function AdminConsolePage() {
  const [tab, setTab] = useState<'overview' | 'businesses' | 'plans' | 'acquisition' | 'moderation' | 'security'>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'approvals' ? 'businesses' : 'overview');
  type RecordRow = Record<string, unknown>;
  const [decision, setDecision] = useState<{ id: number; status: string; label: string; changes?: boolean } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [details, setDetails] = useState<{ business: RecordRow; plans: RecordRow[]; documents: RecordRow[]; decisions: RecordRow[] } | null>(null);
  const [dash, setDash] = useState<Record<string, unknown> | null>(null);
  const [businesses, setBusinesses] = useState<Array<Record<string, unknown>>>([]);
  const [docs, setDocs] = useState<Array<Record<string, unknown>>>([]);
  const [plans, setPlans] = useState<Array<Record<string, unknown>>>([]);
  const [policy, setPolicy] = useState<Record<string, unknown> | null>(null);
  const [acqFees, setAcqFees] = useState<Array<Record<string, unknown>>>([]);
  const [reviews, setReviews] = useState<Array<Record<string, unknown>>>([]);
  const [complaints, setComplaints] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [securityEvents, setSecurityEvents] = useState<Array<Record<string, unknown>>>([]);
  const [privacyRequests, setPrivacyRequests] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Resolve fee modal
  const [resolveFee, setResolveFee] = useState<Record<string, unknown> | null>(null);
  const [resStatus, setResStatus] = useState('reversed');
  const [resAdj, setResAdj] = useState('0');
  const [resReason, setResReason] = useState('');

  // Edit plan modal
  const [editPlan, setEditPlan] = useState<Record<string, unknown> | null>(null);
  const [planMonthly, setPlanMonthly] = useState('');
  const [planCustLimit, setPlanCustLimit] = useState('');

  // System announcement
  const [annTitle, setAnnTitle] = useState('');
  const [annMsg, setAnnMsg] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [dRes, bRes, pRes, polRes, fRes, mRes, lRes] = await Promise.all([
        apiFetch<Record<string, unknown>>('/api/admin/dashboard'),
        apiFetch<{ businesses: Array<Record<string, unknown>>; documents: Array<Record<string, unknown>> }>('/api/admin/businesses'),
        apiFetch<{ plans: Array<Record<string, unknown>> }>('/api/admin/plans'),
        apiFetch<{ policy: Record<string, unknown> }>('/api/admin/acquisition-policy'),
        apiFetch<{ fees: Array<Record<string, unknown>> }>('/api/admin/acquisition-fees'),
        apiFetch<{ reviews: Array<Record<string, unknown>>; complaints: Array<Record<string, unknown>> }>('/api/admin/moderation'),
        apiFetch<{ auditLogs: Array<Record<string, unknown>>; securityEvents: Array<Record<string, unknown>>; privacyRequests: Array<Record<string, unknown>> }>('/api/admin/audit-logs'),
      ]);
      setDash(dRes);
      setBusinesses(bRes.businesses);
      setDocs(bRes.documents);
      setPlans(pRes.plans);
      setPolicy(polRes.policy);
      setAcqFees(fRes.fees);
      setReviews(mRes.reviews);
      setComplaints(mRes.complaints);
      setAuditLogs(lRes.auditLogs);
      setSecurityEvents(lRes.securityEvents);
      setPrivacyRequests(lRes.privacyRequests);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateBizStatus = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!decision || reviewing) return;
    const reason = String(new FormData(e.currentTarget).get('reason') || '').trim();
    const { id: bizId, status: approvalStatus, changes } = decision;
    setReviewing(true);
    setErr('');
    try {
      await apiFetch(`/api/admin/businesses/${bizId}/status`, {
        method: 'POST',
        body: JSON.stringify({ approvalStatus, verifiedBadge: approvalStatus === 'approved' ? true : undefined, reason: reason || undefined, requestChanges: changes }),
      });
      setDecision(null);
      setMsg(`Business #${bizId} updated to ${approvalStatus}.`);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setReviewing(false);
    }
  };

  const viewDetails = async (id: number) => {
    setErr('');
    try {
      setDetails(await apiFetch<NonNullable<typeof details>>(`/api/admin/businesses/${id}/details`));
    } catch (error) {
      setErr((error as Error).message);
    }
  };

  const switchPolicyModel = async (activeModel: 'one_time_100' | 'monthly_active_20') => {
    if (!policy) return;
    await apiFetch('/api/admin/acquisition-policy', {
      method: 'PUT',
      body: JSON.stringify({ ...policy, activeModel }),
    });
    setMsg(`Active acquisition fee policy switched to ${activeModel}. Only one model is active at a time.`);
    load();
  };

  const submitFeeResolution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveFee) return;
    setErr('');
    try {
      await apiFetch(`/api/admin/acquisition-fees/${resolveFee.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          verificationStatus: resStatus,
          adjustmentAmount: Number(resAdj || 0),
          reason: resReason,
        }),
      });
      setResolveFee(null);
      setResReason('');
      setMsg('Acquisition fee resolved and logged in audit trail.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const savePlanEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPlan) return;
    await apiFetch(`/api/admin/plans/${editPlan.id}`, {
      method: 'PUT',
      body: JSON.stringify({ monthlyPrice: Number(planMonthly), customerLimit: Number(planCustLimit) }),
    });
    setEditPlan(null);
    setMsg('SaaS plan updated.');
    load();
  };

  const triggerBackup = async () => {
    const res = await apiFetch<{ fileName: string }>('/api/admin/backup', { method: 'POST' });
    setMsg(`SQLite backup snapshot created: ${res.fileName}`);
  };

  const postSystemAnn = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({ title: annTitle, message: annMsg, targetRole: 'all' }),
    });
    setAnnTitle('');
    setAnnMsg('');
    setMsg('System announcement published.');
  };

  const sw = (dash?.softwareSubscriptions as Record<string, unknown>) || {};
  const mkt = (dash?.marketplaceAcquisition as Record<string, unknown>) || {};
  const ops = (dash?.platformOperations as Record<string, unknown>) || {};

  return (
    <SimpleRoleLayout title="Platform Control & Financial Console" roleLabel="Super Admin">
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <Modal open={Boolean(decision)} title={decision?.label || ''} onClose={() => { if (!reviewing) setDecision(null); }}>
        {decision && <form onSubmit={updateBizStatus} className="space-y-3 text-sm">
          <p>{decision.label} {String(businesses.find((row) => row.id === decision.id)?.name || '')}?</p>
          <AlertBanner type="error" message={err} onClose={() => setErr('')} />
          {['rejected', 'suspended'].includes(decision.status) && <label className="block">Reason<textarea name="reason" required minLength={3} maxLength={400} className="mt-1 w-full rounded-lg border p-2" /></label>}
          <button disabled={reviewing} className="rounded-lg bg-teal-700 px-4 py-2 text-white">{reviewing ? 'Saving…' : 'Confirm'}</button>
        </form>}
      </Modal>
      <Modal open={Boolean(details)} title={String(details?.business.name || 'Mess details')} onClose={() => setDetails(null)}>
        {details && <div className="space-y-4 text-sm">
          <StatusBadge status={String(details.business.approval_status)} />
          <p>{details.business.is_published ? 'Published' : 'Unpublished'} · {String(details.business.category)}</p>
          <p>{String(details.business.owner_name)} · {String(details.business.owner_phone || '')} · {String(details.business.owner_email || '')}</p>
          <p>Mess contact {String(details.business.phone)} · {String(details.business.email)}</p>
          <p>{String(details.business.address)}, {String(details.business.locality)}, {String(details.business.city)}, {String(details.business.state)} {String(details.business.pin_code)}</p>
          {details.business.latitude != null && details.business.longitude != null && <a className="text-teal-800 underline" target="_blank" rel="noreferrer"
            href={`https://www.openstreetmap.org/?mlat=${Number(details.business.latitude)}&mlon=${Number(details.business.longitude)}`}>Map · {String(details.business.latitude)}, {String(details.business.longitude)}</a>}
          <p>Registered {formatDateIN(String(details.business.created_at))} · Submitted {details.business.submitted_at ? formatDateIN(String(details.business.submitted_at)) : '—'}</p>
          <p>{String(details.business.description || '')}</p>
          <p>{String(details.business.service_timings || Object.entries(JSON.parse(String(details.business.operating_hours_json || '{}'))).map(([meal, hours]) => `${meal} ${hours}`).join(' · '))}</p>
          <p>{(JSON.parse(String(details.business.highlights_json || '[]')) as string[]).join(' · ')}</p>
          <div className="grid gap-2 sm:grid-cols-2">{(JSON.parse(String(details.business.photos_json || '[]')) as string[]).map((src) => <img key={src} src={src} alt="Mess photograph" className="rounded-lg" />)}</div>
          <section><h4 className="font-semibold">Meal plans</h4>
            {details.plans.map((plan) => <p key={String(plan.id)}>{String(plan.name)} · {formatINR(Number(plan.price))} · {String(plan.duration_days)} days</p>)}
          </section>
          <section><h4 className="font-semibold">Verification documents</h4>
            {details.documents.length === 0 && <p>No documents submitted.</p>}
            {details.documents.map((doc) => <a key={String(doc.id)} className="block text-teal-800 underline" href={`/api/admin/documents/${doc.id}/download`}>{String(doc.file_name)} ({String(doc.doc_type)})</a>)}
          </section>
          <section><h4 className="font-semibold">Previous approval decisions</h4>
            {details.decisions.length === 0 && <p>No decisions recorded.</p>}
            {details.decisions.map((entry) => <p key={`${entry.created_at}-${entry.action}`}>
              {formatDateIN(String(entry.created_at))} · {String(entry.admin_name || 'Administrator')} · {String(entry.action).replace('admin.business_', '').replaceAll('_', ' ')}
              {entry.reason ? ` · ${entry.reason}` : ''}
            </p>)}
          </section>
        </div>}
      </Modal>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1 text-xs font-semibold">
          {(['overview', 'businesses', 'plans', 'acquisition', 'moderation', 'security'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-3 py-1.5 capitalize ${tab === t ? 'bg-white shadow-xs' : 'text-slate-600'}`}>
              {t === 'businesses' ? 'Mess Approvals' : t}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <a href="/api/admin/reports/export" className="inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold">
            <Download className="h-3.5 w-3.5" /> Export Platform CSV
          </a>
          <button onClick={triggerBackup} className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
            <HardDriveDownload className="h-3.5 w-3.5" /> Backup DB
          </button>
        </div>
      </div>

      {loading ? (
        <DashboardSkeleton />
      ) : tab === 'overview' ? (
        <div className="space-y-6">
          <MetricBars title="Mess approvals" values={[
            { label: 'Approved', value: Number(ops.approvedBusinesses || 0) },
            { label: 'Awaiting review', value: Number(ops.pendingVerification || 0) },
            { label: 'Rejected', value: Number(ops.rejectedBusinesses || 0) },
            { label: 'Suspended', value: Number(ops.suspendedAccounts || 0) },
          ]} />
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-teal-800 mb-2">1. Software Subscriptions Revenue Stream</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="MRR / ARR" value={formatINR(Number(sw.mrr || 0))} subtext={`ARR: ${formatINR(Number(sw.arr || 0))}`} tone="teal" />
              <StatCard label="Active / Trial Subs" value={`${String(sw.activePaidSubscriptions || 0)} / ${String(sw.trialSubscriptions || 0)}`} subtext={`Total businesses: ${String(sw.totalBusinesses || 0)}`} />
              <StatCard label="SaaS Collected vs Invoiced" value={formatINR(Number(sw.collectedTotal || 0))} subtext={`Invoiced: ${formatINR(Number(sw.invoicedTotal || 0))}`} />
              <StatCard label="Failed / Refunds" value={`${formatINR(Number(sw.failedPayments || 0))} / ${formatINR(Number(sw.refunds || 0))}`} tone="rose" />
            </div>
          </div>

          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-indigo-800 mb-2">2. Marketplace Acquisition Revenue Stream (Separate)</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Enquiries / Verified Joins" value={`${String(mkt.totalEnquiries || 0)} / ${String(mkt.verifiedAcquisitions || 0)}`} subtext={`Conversion rate: ${String(mkt.conversionRatePercent || 0)}%`} tone="indigo" />
              <StatCard label="Acquisition Fees Accrued" value={formatINR(Number(mkt.feesAccrued || 0))} subtext={`Collected: ${formatINR(Number(mkt.feesCollected || 0))}`} />
              <StatCard label="Pending Acquisition Fees" value={formatINR(Number(mkt.feesPending || 0))} tone="amber" />
              <StatCard label="Disputed / Reversed" value={`${formatINR(Number(mkt.feesDisputed || 0))} / ${formatINR(Number(mkt.feesReversed || 0))}`} tone="rose" />
            </div>
          </div>

          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">3. Platform Operations</h2>
            <div className="grid gap-4 sm:grid-cols-4">
              <StatCard label="Registered messes" value={Number(sw.totalBusinesses || 0)} />
              <StatCard label="Approved messes" value={Number(ops.approvedBusinesses || 0)} />
              <StatCard label="Rejected messes" value={Number(ops.rejectedBusinesses || 0)} />
              <StatCard label="Suspended messes" value={Number(ops.suspendedAccounts || 0)} />
              <StatCard label="Published listings" value={Number(ops.publishedListings || 0)} />
              <StatCard label="Total customers" value={Number(ops.totalCustomers || 0)} />
              <StatCard label="Total bookings" value={Number(ops.totalBookings || 0)} />
              <StatCard label="Platform revenue collected" value={formatINR(Number(ops.platformRevenue || 0))} />
              <StatCard label="Pending Business Approvals" value={Number(ops.pendingVerification || 0)} tone={Number(ops.pendingVerification || 0) > 0 ? 'amber' : 'default'} />
              <StatCard label="Reviews Awaiting Moderation" value={Number(ops.reviewsAwaitingModeration || 0)} />
              <StatCard label="Open Complaints" value={Number(ops.openComplaints || 0)} />
              <StatCard label="Open Support Tickets" value={Number(ops.openSupportTickets || 0)} />
            </div>
          </div>

          <form onSubmit={postSystemAnn} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 max-w-xl">
            <div className="text-xs font-bold text-slate-800">Broadcast System Announcement</div>
            <input required value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Title" className="w-full rounded-lg border px-3 py-1.5 text-xs" />
            <input required value={annMsg} onChange={(e) => setAnnMsg(e.target.value)} placeholder="Message for all users" className="w-full rounded-lg border px-3 py-1.5 text-xs" />
            <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">Publish</button>
          </form>
        </div>
      ) : tab === 'businesses' ? (
        <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="p-3">Business</th>
                <th className="p-3">Owner</th>
                <th className="p-3">SaaS Plan</th>
                <th className="p-3">Registered / Submitted</th>
                <th className="p-3">Docs</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {businesses.map((b) => {
                const bizDocs = docs.filter((d) => d.business_id === b.id);
                return (
                  <tr key={String(b.id)}>
                    <td className="p-3">
                      <div className="font-bold text-slate-900">#{String(b.id)} {String(b.name)}</div><div>{String(b.category)}</div>
                      <div className="text-slate-500">{String(b.locality)}, {String(b.city)} • {String(b.customer_count)} customers</div>
                    </td>
                    <td className="p-3">{String(b.owner_name)}<div className="text-slate-400">{String(b.owner_phone)}<br />{String(b.owner_email || '')}</div></td>
                    <td className="p-3">{String(b.plan_name || '-')} ({String(b.subscription_status || '-')})</td>
                    <td className="p-3">{formatDateIN(String(b.created_at))}<br />{b.submitted_at ? formatDateIN(String(b.submitted_at)) : 'Awaiting submission'}</td>
                    <td className="p-3">
                      {bizDocs.map((d) => (
                        <a key={String(d.id)} href={`/api/admin/documents/${d.id}/download`} target="_blank" rel="noreferrer" className="block text-teal-700 underline">
                          {String(d.doc_type)}
                        </a>
                      ))}
                    </td>
                    <td className="p-3"><StatusBadge status={String(b.approval_status)} /><div className="mt-1">{b.is_published ? 'Published' : 'Unpublished'}</div></td>
                    <td className="p-3 text-right space-x-1">
                      <button onClick={() => viewDetails(Number(b.id))} className="rounded border px-2 py-1 font-semibold">View Details</button>
                      {b.approval_status === 'pending' && Boolean(b.submitted_at) && <>
                        <button onClick={() => setDecision({ id: Number(b.id), status: 'approved', label: 'Approve' })} className="rounded bg-emerald-700 px-2 py-1 font-semibold text-white">Approve</button>
                        <button onClick={() => setDecision({ id: Number(b.id), status: 'rejected', label: 'Reject' })} className="rounded bg-rose-700 px-2 py-1 font-semibold text-white">Reject</button>
                        <button onClick={() => setDecision({ id: Number(b.id), status: 'rejected', label: 'Request Changes', changes: true })} className="rounded border px-2 py-1">Request Changes</button>
                      </>}
                      {b.approval_status === 'approved' && <button onClick={() => setDecision({ id: Number(b.id), status: 'suspended', label: 'Suspend' })} className="rounded border px-2 py-1">Suspend</button>}
                      {['suspended', 'deactivated'].includes(String(b.approval_status)) && <button onClick={() => setDecision({ id: Number(b.id), status: 'approved', label: 'Reactivate' })} className="rounded border px-2 py-1">Reactivate</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : tab === 'plans' ? (
        <div className="grid gap-4 md:grid-cols-3">
          <PaymentReview />
          {plans.map((p) => (
            <div key={String(p.id)} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2 text-xs">
              <div className="font-bold text-base text-slate-900">{String(p.name)} ({String(p.code)})</div>
              <div className="text-lg font-extrabold text-teal-800">{formatINR(Number(p.monthly_price))}/mo</div>
              <div>Limits: {String(p.customer_limit)} customers • {String(p.staff_limit)} staff • {String(p.branch_limit)} branches</div>
              <button
                onClick={() => {
                  setEditPlan(p);
                  setPlanMonthly(String(p.monthly_price));
                  setPlanCustLimit(String(p.customer_limit));
                }}
                className="rounded-lg border px-3 py-1.5 font-semibold"
              >
                Edit Pricing & Limits
              </button>
            </div>
          ))}
        </div>
      ) : tab === 'acquisition' ? (
        <div className="space-y-4">
          {policy && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-xs space-y-2">
              <div className="font-bold text-indigo-900">Active Marketplace Acquisition Pricing Policy (Only one model active at a time)</div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => switchPolicyModel('one_time_100')}
                  className={`rounded-lg px-3 py-1.5 font-semibold ${policy.activeModel === 'one_time_100' ? 'bg-indigo-700 text-white' : 'bg-white border'}`}
                >
                  Default: ₹100 One-Time per Verified Customer
                </button>
                <button
                  onClick={() => switchPolicyModel('monthly_active_20')}
                  className={`rounded-lg px-3 py-1.5 font-semibold ${policy.activeModel === 'monthly_active_20' ? 'bg-indigo-700 text-white' : 'bg-white border'}`}
                >
                  Alternative Test Model: ₹20/Active Customer/Month
                </button>
              </div>
            </div>
          )}

          <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 uppercase text-slate-600">
                <tr>
                  <th className="p-3">Fee No</th>
                  <th className="p-3">Business & Customer</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Amount</th>
                  <th className="p-3">Dispute / Notes</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {acqFees.map((f) => (
                  <tr key={String(f.id)}>
                    <td className="p-3 font-bold">{String(f.fee_number)}</td>
                    <td className="p-3">{String(f.business_name)} • {String(f.customer_name)}</td>
                    <td className="p-3"><StatusBadge status={String(f.verification_status)} /></td>
                    <td className="p-3 text-right font-bold">{formatINR(Number(f.final_amount))}</td>
                    <td className="p-3 text-slate-500">{String(f.dispute_reason || f.admin_resolution_notes || '-')}</td>
                    <td className="p-3 text-right">
                      <button onClick={() => setResolveFee(f)} className="rounded bg-slate-900 px-2.5 py-1 font-semibold text-white">Adjust / Resolve</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'moderation' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
            <h3 className="font-bold text-sm">Reviews Moderation</h3>
            {reviews.map((r) => (
              <div key={String(r.id)} className="border rounded-lg p-3 space-y-1">
                <div className="flex justify-between">
                  <strong>{String(r.business_name)} — {String(r.title)} ({String(r.rating)}★)</strong>
                  <StatusBadge status={String(r.moderation_status)} />
                </div>
                <p className="text-slate-600">{String(r.comment)}</p>
                <div className="flex gap-2 pt-1">
                  <button onClick={() => apiFetch(`/api/admin/reviews/${r.id}/moderate`, { method: 'POST', body: JSON.stringify({ status: 'approved' }) }).then(load)} className="rounded bg-emerald-600 px-2 py-1 text-white">Approve</button>
                  <button onClick={() => apiFetch(`/api/admin/reviews/${r.id}/moderate`, { method: 'POST', body: JSON.stringify({ status: 'rejected' }) }).then(load)} className="rounded bg-rose-600 px-2 py-1 text-white">Reject</button>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
            <h3 className="font-bold text-sm">Complaints Queue</h3>
            {complaints.map((c) => (
              <div key={String(c.id)} className="border rounded-lg p-3 space-y-1">
                <div className="flex justify-between">
                  <strong>{String(c.complaint_code)} — {String(c.title)}</strong>
                  <StatusBadge status={String(c.status)} />
                </div>
                <p className="text-slate-600">{String(c.description)}</p>
                <button onClick={() => apiFetch(`/api/admin/complaints/${c.id}/resolve`, { method: 'POST', body: JSON.stringify({ status: 'resolved', resolutionNotes: 'Reviewed and resolved by Admin' }) }).then(load)} className="rounded bg-teal-700 px-2 py-1 text-white">Mark Resolved</button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs">
            <h3 className="font-bold text-sm mb-2">Privacy & Data Requests</h3>
            {privacyRequests.map((pr) => (
              <div key={String(pr.id)} className="flex items-center justify-between border-b py-2">
                <span>{String(pr.user_name)} — {String(pr.request_type)}</span>
                <div className="flex items-center gap-2">
                  <StatusBadge status={String(pr.status)} />
                  {pr.status === 'pending' && (
                    <button onClick={() => apiFetch(`/api/admin/privacy-requests/${pr.id}/handle`, { method: 'POST', body: JSON.stringify({ status: 'completed' }) }).then(load)} className="rounded bg-teal-700 px-2 py-1 text-white">Complete</button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs max-h-80 overflow-y-auto">
              <h3 className="font-bold text-sm mb-2">Audit Logs</h3>
              {auditLogs.map((a) => (
                <div key={String(a.id)} className="border-b py-1.5">
                  <span className="font-semibold">{String(a.action)}</span> by {String(a.actor_name || 'System')} ({formatDateIN(String(a.created_at))})
                </div>
              ))}
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs max-h-80 overflow-y-auto">
              <h3 className="font-bold text-sm mb-2">Security Events</h3>
              {securityEvents.map((s) => (
                <div key={String(s.id)} className="border-b py-1.5 flex justify-between">
                  <span>{String(s.event_type)} ({String(s.ip_address || '-')})</span>
                  <StatusBadge status={String(s.severity)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <Modal open={Boolean(resolveFee)} title={`Resolve Acquisition Fee ${String(resolveFee?.fee_number || '')}`} onClose={() => setResolveFee(null)}>
        <form onSubmit={submitFeeResolution} className="space-y-3">
          <select value={resStatus} onChange={(e) => setResStatus(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="reversed">Reversed (₹0)</option>
            <option value="waived">Waived (₹0)</option>
            <option value="verified_payable">Verified Payable</option>
            <option value="excluded_existing_customer">Excluded: Existing Customer</option>
          </select>
          <input type="number" value={resAdj} onChange={(e) => setResAdj(e.target.value)} placeholder="Adjustment ₹ (if payable)" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <textarea required rows={3} value={resReason} onChange={(e) => setResReason(e.target.value)} placeholder="Mandatory audit reason (min 5 chars)..." className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white">Save Resolution</button>
        </form>
      </Modal>

      <Modal open={Boolean(editPlan)} title={`Edit Plan: ${String(editPlan?.name || '')}`} onClose={() => setEditPlan(null)}>
        <form onSubmit={savePlanEdit} className="space-y-3">
          <input required type="number" value={planMonthly} onChange={(e) => setPlanMonthly(e.target.value)} placeholder="Monthly Price ₹" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required type="number" value={planCustLimit} onChange={(e) => setPlanCustLimit(e.target.value)} placeholder="Customer Limit" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Update Plan</button>
        </form>
      </Modal>
    </SimpleRoleLayout>
  );
}
