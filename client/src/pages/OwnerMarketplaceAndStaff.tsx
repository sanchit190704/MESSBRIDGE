import { SubscriptionPayment } from '../components/SubscriptionPayment';
import React, { useEffect, useState } from 'react';
import { PaymentMethodField, type ManualPaymentMethod } from '../components/PaymentMethodField';
import { Download, Plus, Shield, Store } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatusBadge } from '../components/UI';

import { BookingDashboard } from '../components/Bookings';
import { LocationFields, type Address } from '../components/LocationFields';
import { ApprovalStatus } from '../components/ApprovalStatus';

export function OwnerMarketplacePage() {
  const { activeBusiness, refreshAuth, user } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [tab, setTab] = useState<'enquiries' | 'fees' | 'listing' | 'bookings'>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested === 'bookings' && user?.role === 'owner') return 'bookings';
    return requested === 'listing' ? 'listing' : 'enquiries';
  });
  const [enquiries, setEnquiries] = useState<Array<Record<string, unknown>>>([]);
  const [fees, setFees] = useState<Array<Record<string, unknown>>>([]);
  const [policy, setPolicy] = useState<Record<string, unknown> | null>(null);
  const [business, setBusiness] = useState<Record<string, unknown>>({});
  const [location, setLocation] = useState<Address | null>(null);
  const [savingListing, setSavingListing] = useState(false);
  const [listing, setListing] = useState<Record<string, unknown> | null>(null);
  const [mealPlans, setMealPlans] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Listing edit
  const [headline, setHeadline] = useState('');
  const [highlights, setHighlights] = useState('');
  const [timings, setTimings] = useState('');
  const [isPublished, setIsPublished] = useState(false);
  const [isAccepting, setIsAccepting] = useState(true);
  const [trialAvail, setTrialAvail] = useState(true);
  const [trialPrice, setTrialPrice] = useState('100');

  // Convert enquiry modal
  const [convertEnq, setConvertEnq] = useState<Record<string, unknown> | null>(null);
  const [convPlanId, setConvPlanId] = useState('');
  const [convPayAmt, setConvPayAmt] = useState('0');
  const [convPayMethod, setConvPayMethod] = useState<ManualPaymentMethod>('upi');

  // Dispute fee modal
  const [disputeFee, setDisputeFee] = useState<Record<string, unknown> | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [eRes, fRes, mRes, pRes] = await Promise.all([
        apiFetch<{ enquiries: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/enquiries`),
        apiFetch<{ fees: Array<Record<string, unknown>>; activePolicy: Record<string, unknown> }>(`/api/businesses/${bizId}/acquisition-fees`),
        apiFetch<{ listing: Record<string, unknown>; business: Record<string, unknown> }>(`/api/businesses/${bizId}/marketplace`),
        apiFetch<{ mealPlans: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/meal-plans/list`),
      ]);
      setEnquiries(eRes.enquiries);
      setFees(fRes.fees);
      setPolicy(fRes.activePolicy);
      setListing(mRes.listing);
      setBusiness(mRes.business);
      const b = mRes.business;
      setLocation({ address: String(b.address ?? ''), locality: String(b.locality ?? ''), city: String(b.city ?? ''),
        state: String(b.state ?? ''), pinCode: String(b.pin_code ?? ''),
        latitude: b.latitude == null ? null : Number(b.latitude), longitude: b.longitude == null ? null : Number(b.longitude) });
      setMealPlans(pRes.mealPlans);
      if (mRes.listing) {
        setHeadline(String(mRes.listing.headline || ''));
        setHighlights((mRes.listing.highlights as string[]).join('\n'));
        setTimings(String(mRes.listing.service_timings || ''));
        setIsPublished(Boolean(mRes.listing.is_published));
        setIsAccepting(Boolean(mRes.listing.is_accepting_customers));
        setTrialAvail(Boolean(mRes.listing.trial_available));
        setTrialPrice(String(mRes.listing.trial_price || 0));
      }
      if (pRes.mealPlans[0] && !convPlanId) setConvPlanId(String(pRes.mealPlans[0].id));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId]);

  const updateEnqStatus = async (enqId: number, status: string) => {
    if (!bizId) return;
    await apiFetch(`/api/businesses/${bizId}/enquiries/${enqId}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
    setMsg(`Enquiry status updated to ${status}.`);
    load();
  };

  const submitConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || !convertEnq) return;
    setErr('');
    try {
      const res = await apiFetch<{ acquisitionFee?: { verification_status: string; final_amount: number } }>(
        `/api/businesses/${bizId}/enquiries/${convertEnq.id}/convert`,
        {
          method: 'POST',
          body: JSON.stringify({
            mealPlanId: Number(convPlanId),
            firstPaymentAmount: Number(convPayAmt),
            paymentMethod: convPayMethod,
          }),
        }
      );
      setConvertEnq(null);
      setMsg(
        `Customer enrolled! Acquisition Fee status: ${res.acquisitionFee?.verification_status || 'processed'} (${formatINR(
          res.acquisitionFee?.final_amount || 0
        )}).`
      );
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const submitDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || !disputeFee) return;
    try {
      await apiFetch(`/api/businesses/${bizId}/acquisition-fees/${disputeFee.id}/dispute`, {
        method: 'POST',
        body: JSON.stringify({ reason: disputeReason }),
      });
      setDisputeFee(null);
      setDisputeReason('');
      setMsg('Acquisition fee disputed and routed to Super Admin review queue.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const saveListing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || savingListing) return;
    const submitForReview = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'submit';
    setSavingListing(true);
    setErr('');
    try {
      if (location && user?.role === 'owner') {
        await apiFetch(`/api/businesses/${bizId}/settings`, { method: 'PUT', body: JSON.stringify(location) });
      }
      await apiFetch(`/api/businesses/${bizId}/marketplace`, {
        method: 'PUT',
        body: JSON.stringify({
          headline,
          highlights: highlights.split('\n').map((line) => line.trim()).filter(Boolean),
          serviceTimings: timings,
          isPublished,
          isAcceptingCustomers: isAccepting,
          trialAvailable: trialAvail,
          trialPrice: Number(trialPrice),
        }),
      });
      if (submitForReview) {
        await apiFetch(`/api/businesses/${bizId}/marketplace/submit`, { method: 'POST' });
        await refreshAuth();
      }
      setMsg(submitForReview ? 'Listing submitted for review.' : 'Marketplace listing updated.');
      if (!submitForReview) await refreshAuth();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSavingListing(false);
    }
  };

  return (
    <AppShell title="Marketplace Leads & Acquisition Fees" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl bg-slate-200/70 p-1 text-xs font-semibold">
          <button onClick={() => setTab('enquiries')} className={`rounded-lg px-3 py-1.5 ${tab === 'enquiries' ? 'bg-white shadow-xs' : 'text-slate-600'}`}>
            Enquiries & Trials ({enquiries.length})
          </button>
          {user?.role === 'owner' && <button onClick={() => setTab('bookings')} className={`rounded-lg px-3 py-1.5 ${tab === 'bookings' ? 'bg-white shadow-xs' : 'text-slate-600'}`}>Bookings</button>}
          <button onClick={() => setTab('fees')} className={`rounded-lg px-3 py-1.5 ${tab === 'fees' ? 'bg-white shadow-xs' : 'text-slate-600'}`}>
            Acquisition Fee Ledger ({fees.length})
          </button>
          <button onClick={() => setTab('listing')} className={`rounded-lg px-3 py-1.5 ${tab === 'listing' ? 'bg-white shadow-xs' : 'text-slate-600'}`}>
            Public Listing Settings
          </button>
        </div>

        {bizId && tab === 'fees' && (
          <div className="flex gap-2">
            <a href={`/api/businesses/${bizId}/acquisition-fees/statement?format=csv`} className="inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold">
              <Download className="h-3.5 w-3.5" /> CSV
            </a>
            <a href={`/api/businesses/${bizId}/acquisition-fees/statement?format=pdf`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold">
              <Download className="h-3.5 w-3.5" /> Statement PDF
            </a>
          </div>
        )}
      </div>

      {loading ? (
        <LoadingState />
      ) : tab === 'enquiries' ? (
        <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="p-3">Enquiry ID</th>
                <th className="p-3">Lead</th>
                <th className="p-3">Type & Source</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {enquiries.map((e) => (
                <tr key={String(e.id)}>
                  <td className="p-3 font-bold">
                    {String(e.enquiry_code)}
                    {Boolean(e.is_duplicate) && <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px]">DUP</span>}
                  </td>
                  <td className="p-3">
                    <div className="font-semibold">{String(e.customer_name)}</div>
                    <div className="text-slate-500">{String(e.customer_phone)}</div>
                  </td>
                  <td className="p-3">
                    <div className="capitalize">{String(e.enquiry_type).replace('_', ' ')}</div>
                    <div className="text-slate-400">Window until {formatDateIN(String(e.attribution_expires_at))}</div>
                  </td>
                  <td className="p-3"><StatusBadge status={String(e.status)} /></td>
                  <td className="p-3 text-right space-x-1.5">
                    {e.status !== 'converted' && (
                      <>
                        <button onClick={() => updateEnqStatus(Number(e.id), 'contacted')} className="rounded border px-2 py-1">Contacted</button>
                        <button onClick={() => updateEnqStatus(Number(e.id), 'trial_completed')} className="rounded border px-2 py-1">Trial Done</button>
                        <button onClick={() => setConvertEnq(e)} className="rounded bg-teal-700 px-2 py-1 font-semibold text-white">Convert</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'fees' ? (
        <div className="space-y-4">
          {policy && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
              <strong>Active Acquisition Policy ({String(policy.activeModel)}):</strong> {String(policy.disclosureText)} (Separate from SaaS Subscription!)
            </div>
          )}
          <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 uppercase text-slate-600">
                <tr>
                  <th className="p-3">Fee No</th>
                  <th className="p-3">Customer / Enquiry</th>
                  <th className="p-3">Verification</th>
                  <th className="p-3 text-right">Fee Amount</th>
                  <th className="p-3">Payment</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fees.map((f) => (
                  <tr key={String(f.id)}>
                    <td className="p-3 font-bold">{String(f.fee_number)}</td>
                    <td className="p-3">
                      <div className="font-semibold">{String(f.customer_name)}</div>
                      <div className="text-slate-400">{String(f.enquiry_code || '-')}</div>
                    </td>
                    <td className="p-3"><StatusBadge status={String(f.verification_status)} /></td>
                    <td className="p-3 text-right font-bold tabular-nums">{formatINR(Number(f.final_amount))}</td>
                    <td className="p-3"><StatusBadge status={String(f.payment_status)} /></td>
                    <td className="p-3 text-right">
                      {f.verification_status === 'verified_payable' && (
                        <button onClick={() => setDisputeFee(f)} className="text-rose-600 font-semibold hover:underline">Dispute</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'bookings' && bizId ? <BookingDashboard key={bizId} businessId={bizId} /> : (
        <form onSubmit={saveListing} className="max-w-xl rounded-2xl border border-slate-200 bg-white p-6 space-y-4 text-sm">
          <ApprovalStatus business={business} listing={listing} />
          {location && user?.role === 'owner' && <LocationFields value={location} onChange={setLocation} />}
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Store className="h-4 w-4 text-teal-700" /> Views on your listing: <strong>{String(listing?.views_count || 0)}</strong> (always free)
          </div>
          <div>
            <label htmlFor="ownermarketplaceandstaff-field-1" className="block text-xs font-medium text-slate-700">Marketplace Headline</label>
            <input id="ownermarketplaceandstaff-field-1" required minLength={3} maxLength={180} value={headline} onChange={(e) => setHeadline(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2" />
          </div>
          <label className="block text-xs font-medium text-slate-700">Facilities (one per line)
            <textarea rows={3} value={highlights} onChange={(e) => setHighlights(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2" />
          </label>
          <div>
            <label htmlFor="ownermarketplaceandstaff-field-2" className="block text-xs font-medium text-slate-700">Service Timings</label>
            <input id="ownermarketplaceandstaff-field-2" value={timings} onChange={(e) => setTimings(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" disabled={business.approval_status !== 'approved'} checked={isPublished} onChange={(e) => setIsPublished(e.target.checked)} /> Published on Marketplace
            </label>
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={isAccepting} onChange={(e) => setIsAccepting(e.target.checked)} /> Accepting New Customers
            </label>
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={trialAvail} onChange={(e) => setTrialAvail(e.target.checked)} /> Trial Meals Available
            </label>
            <input type="number" value={trialPrice} onChange={(e) => setTrialPrice(e.target.value)} placeholder="Trial Price ₹" className="rounded-xl border px-3 py-1.5 text-xs" />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={savingListing} className="rounded-xl bg-teal-700 px-5 py-2 text-xs font-semibold text-white">Save Listing</button>
            {(['pending', 'rejected'].includes(String(business.approval_status))) && (!listing?.submitted_at || business.approval_status === 'rejected') &&
              <button type="submit" value="submit" disabled={savingListing} className="rounded-xl border px-5 py-2 text-xs font-semibold">Save and Submit for Review</button>}
          </div>
        </form>
      )}

      <Modal open={Boolean(convertEnq)} title={`Convert Enquiry ${String(convertEnq?.enquiry_code || '')}`} onClose={() => setConvertEnq(null)}>
        <form onSubmit={submitConversion} className="space-y-3">
          <select value={convPlanId} onChange={(e) => setConvPlanId(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm">
            {mealPlans.map((p) => (
              <option key={String(p.id)} value={String(p.id)}>{String(p.name)} ({formatINR(Number(p.price))})</option>
            ))}
          </select>
          <div>
            <label htmlFor="ownermarketplaceandstaff-field-3" className="block text-xs font-medium text-slate-700">First Payment Received (₹) — required for verified acquisition</label>
            <input id="ownermarketplaceandstaff-field-3" required type="number" min={0} value={convPayAmt} onChange={(e) => setConvPayAmt(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
          </div>
          {Number(convPayAmt) > 0 && (
            <PaymentMethodField label="First payment method" value={convPayMethod} onChange={setConvPayMethod} />
          )}
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Confirm Conversion & Enroll Customer</button>
        </form>
      </Modal>

      <Modal open={Boolean(disputeFee)} title={`Dispute Acquisition Fee ${String(disputeFee?.fee_number || '')}`} onClose={() => setDisputeFee(null)}>
        <form onSubmit={submitDispute} className="space-y-3">
          <textarea required rows={3} value={disputeReason} onChange={(e) => setDisputeReason(e.target.value)} placeholder="Explain why this fee should be reversed (e.g., existing offline customer, cancelled before paying)..." className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-semibold text-white">Submit Dispute</button>
        </form>
      </Modal>
    </AppShell>
  );
}

export function StaffBranchesPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [branches, setBranches] = useState<Array<Record<string, unknown>>>([]);
  const [staff, setStaff] = useState<Array<Record<string, unknown>>>([]);
  const [allPerms, setAllPerms] = useState<string[]>([]);
  const [presets, setPresets] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Add Staff
  const [staffOpen, setStaffOpen] = useState(false);
  const [stName, setStName] = useState('');
  const [stPhone, setStPhone] = useState('');
  const [stEmail, setStEmail] = useState('');
  const [stPwd, setStPwd] = useState('Staff@12345');
  const [stRole, setStRole] = useState<'attendance_manager' | 'accountant' | 'kitchen_manager' | 'branch_manager' | 'general_staff'>('attendance_manager');
  const [stBranchId, setStBranchId] = useState('');

  // Add Branch
  const [brOpen, setBrOpen] = useState(false);
  const [brName, setBrName] = useState('');
  const [brCode, setBrCode] = useState('');
  const [brAddr, setBrAddr] = useState('');
  const [brLoc, setBrLoc] = useState('');
  const [brPin, setBrPin] = useState('440010');

  // Edit Permissions modal
  const [editMember, setEditMember] = useState<Record<string, unknown> | null>(null);
  const [editPerms, setEditPerms] = useState<string[]>([]);

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const brRes = await apiFetch<{ branches: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/branches`);
      setBranches(brRes.branches);
      if (hasPermission('staff.manage')) {
        const stRes = await apiFetch<{
          staff: Array<Record<string, unknown>>;
          availablePermissions: string[];
          rolePresets: Record<string, string[]>;
        }>(`/api/businesses/${bizId}/staff`);
        setStaff(stRes.staff);
        setAllPerms(stRes.availablePermissions);
        setPresets(stRes.rolePresets);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId]);

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/staff`, {
        method: 'POST',
        body: JSON.stringify({
          fullName: stName,
          phone: stPhone,
          email: stEmail,
          password: stPwd,
          staffRole: stRole,
          branchId: stBranchId ? Number(stBranchId) : null,
          permissions: presets[stRole],
        }),
      });
      setStaffOpen(false);
      setStName('');
      setStPhone('');
      setMsg('Staff account created with role permissions.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const addBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/branches`, {
        method: 'POST',
        body: JSON.stringify({ name: brName, code: brCode, address: brAddr, locality: brLoc, pinCode: brPin }),
      });
      setBrOpen(false);
      setMsg('Branch created.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const savePermissions = async () => {
    if (!bizId || !editMember) return;
    await apiFetch(`/api/businesses/${bizId}/staff/${editMember.id}`, {
      method: 'PUT',
      body: JSON.stringify({ permissions: editPerms }),
    });
    setEditMember(null);
    setMsg('Granular permissions updated.');
    load();
  };

  return (
    <AppShell title="Staff Permissions & Branches" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-2xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Team & Granular Permissions</h2>
              {hasPermission('staff.manage') && (
                <button onClick={() => setStaffOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">
                  <Plus className="h-3.5 w-3.5" /> Add Staff
                </button>
              )}
            </div>
            <div className="space-y-2.5 text-xs">
              {staff.map((m) => (
                <div key={String(m.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 p-3">
                  <div>
                    <div className="font-bold text-slate-900">{String(m.full_name)} ({String(m.staff_role).replace('_', ' ')})</div>
                    <div className="text-slate-500">{String(m.phone)} • Branch: {String(m.branch_name || 'All Branches')}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={String(m.status)} />
                    {m.staff_role !== 'owner' && (
                      <button
                        onClick={() => {
                          setEditMember(m);
                          setEditPerms((m.permissions as string[]) || []);
                        }}
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2.5 py-1 font-semibold text-slate-700"
                      >
                        <Shield className="h-3 w-3" /> Permissions ({(m.permissions as string[]).length})
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Branches ({branches.length})</h2>
              {hasPermission('settings.manage') && (
                <button onClick={() => setBrOpen(true)} className="rounded-lg border px-2.5 py-1 text-xs font-semibold">+ Add Branch</button>
              )}
            </div>
            <div className="space-y-2 text-xs">
              {branches.map((b) => (
                <div key={String(b.id)} className="rounded-xl border border-slate-100 p-3">
                  <div className="font-bold text-slate-900">{String(b.name)} ({String(b.code)})</div>
                  <div className="text-slate-500">{String(b.address)}, {String(b.locality)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <Modal open={staffOpen} title="Add Staff Member" onClose={() => setStaffOpen(false)}>
        <form onSubmit={addStaff} className="space-y-3">
          <input required value={stName} onChange={(e) => setStName(e.target.value)} placeholder="Full Name" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required value={stPhone} onChange={(e) => setStPhone(e.target.value)} placeholder="Phone" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input type="email" value={stEmail} onChange={(e) => setStEmail(e.target.value)} placeholder="Email (optional)" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required minLength={8} value={stPwd} onChange={(e) => setStPwd(e.target.value)} placeholder="Initial Password" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <select value={stRole} onChange={(e) => setStRole(e.target.value as typeof stRole)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="attendance_manager">Attendance Manager (no financial access)</option>
            <option value="accountant">Accountant</option>
            <option value="kitchen_manager">Kitchen Manager</option>
            <option value="branch_manager">Branch Manager</option>
            <option value="general_staff">General Staff</option>
          </select>
          <select value={stBranchId} onChange={(e) => setStBranchId(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="">All Branches</option>
            {branches.map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.name)}</option>)}
          </select>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Create Staff Account</button>
        </form>
      </Modal>

      <Modal open={brOpen} title="Add New Branch" onClose={() => setBrOpen(false)}>
        <form onSubmit={addBranch} className="space-y-3">
          <input required value={brName} onChange={(e) => setBrName(e.target.value)} placeholder="Branch Name" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required value={brCode} onChange={(e) => setBrCode(e.target.value)} placeholder="Branch Code (e.g. SADAR-02)" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required value={brAddr} onChange={(e) => setBrAddr(e.target.value)} placeholder="Address" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <div className="grid grid-cols-2 gap-2">
            <input required value={brLoc} onChange={(e) => setBrLoc(e.target.value)} placeholder="Locality" className="rounded-xl border px-3 py-2 text-sm" />
            <input required value={brPin} onChange={(e) => setBrPin(e.target.value)} placeholder="PIN Code" className="rounded-xl border px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Branch</button>
        </form>
      </Modal>

      <Modal open={Boolean(editMember)} title={`Permissions: ${String(editMember?.full_name || '')}`} onClose={() => setEditMember(null)}>
        <div className="grid grid-cols-2 gap-2 text-xs max-h-72 overflow-y-auto">
          {allPerms.map((p) => (
            <label key={p} className="flex items-center gap-2 rounded border p-2">
              <input
                type="checkbox"
                checked={editPerms.includes(p)}
                onChange={(e) => setEditPerms((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))}
              />
              <span>{p}</span>
            </label>
          ))}
        </div>
        <button onClick={savePermissions} className="mt-4 w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Permissions</button>
      </Modal>
    </AppShell>
  );
}

export function SaasSubscriptionPage() {
  const { activeBusiness, refreshAuth, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const res = await apiFetch<Record<string, unknown>>(`/api/businesses/${bizId}/saas-subscription`);
      setData(res);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId]);

  const [checkout, setCheckout] = useState<Record<string, unknown> | null>(null);
  const [booking,setBooking] = useState(false);
  const changePlan = async (planCode: string, billingCycle: 'monthly' | 'annual') => {
    if (!bizId || booking) return;
    setBooking(true);
    setErr('');
    try {
      const result = await apiFetch<{invoice:Record<string, unknown>}>(`/api/businesses/${bizId}/saas-subscription/change`, {
        method: 'POST',
        body: JSON.stringify({ planCode, billingCycle }),
      });
      setCheckout(result.invoice);
      await refreshAuth();
      setMsg(`Switched to ${planCode} (${billingCycle}) and generated SaaS invoice.`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
    finally { setBooking(false); }
  };

  const requestCancel = async () => {
    if (!bizId || !confirm('Request subscription cancellation? Your financial records and exports remain accessible.')) return;
    await apiFetch(`/api/businesses/${bizId}/saas-subscription/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Owner requested cancellation' }),
    });
    setMsg('Cancellation requested.');
    load();
  };

  const sub = (data?.currentSubscription as Record<string, unknown>) || {};
  const usage = (data?.usage as Record<string, number>) || {};
  const plans = (data?.availablePlans as Array<Record<string, unknown>>) || [];
  const invoices = (data?.invoices as Array<Record<string, unknown>>) || [];

  return (
    <AppShell title="SaaS Subscription & Data Export" breadcrumb={activeBusiness?.business_name}>
      <Modal open={Boolean(checkout)} title="Pay for your subscription" onClose={()=>setCheckout(null)}>
        {checkout && bizId && <SubscriptionPayment expanded invoice={checkout} payments={[]} bizId={bizId} reload={()=>{setCheckout(null);setMsg("Payment reference submitted for verification.");load();}} />}
      </Modal>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">{String(sub.name || 'Plan')}</h2>
                <StatusBadge status={String(sub.status || 'trial')} />
              </div>
              <div className="mt-1 text-xs text-slate-600">
                Customers: <strong>{usage.customers}/{String(sub.customer_limit)}</strong> • Staff: <strong>{usage.staff}/{String(sub.staff_limit)}</strong> • Branches: <strong>{usage.branches}/{String(sub.branch_limit)}</strong>
              </div>
              <div className="mt-1 text-xs text-slate-400">Period ends: {formatDateIN(String(sub.current_period_end))}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {bizId && (
                <a href={`/api/businesses/${bizId}/export-all`} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
                  <Download className="h-3.5 w-3.5" /> Export All Business Data (JSON)
                </a>
              )}
              <button onClick={requestCancel} className="rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700">
                Request Cancellation
              </button>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {plans.map((p) => (
              <div key={String(p.id)} className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
                <div>
                  <div className="font-bold text-slate-900">{String(p.name)}</div>
                  <div className="mt-1 text-2xl font-extrabold text-teal-800">{formatINR(Number(p.monthly_price))}/mo</div>
                  <div className="text-xs text-slate-500">Annual: {formatINR(Number(p.annual_price))}/yr</div>
                  <div className="mt-2 text-xs text-slate-600">
                    {String(p.customer_limit)} customers • {String(p.staff_limit)} staff • {String(p.branch_limit)} branches
                  </div>
                </div>
                <div className="mt-4 flex gap-2">
                  <button disabled={booking} onClick={() => changePlan(String(p.code), 'monthly')} className="flex-1 rounded-lg bg-teal-700 py-2 text-xs font-semibold text-white">
                    Book monthly pack
                  </button>
                  <button disabled={booking} onClick={() => changePlan(String(p.code), 'annual')} className="rounded-lg border px-3 py-2 text-xs font-semibold">
                    Book annual pack
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">SaaS Billing Invoices (Separate from Customer Billing)</h3>
            <div className="space-y-2 text-xs">
              {invoices.map((i) => (
                <div key={String(i.id)} className="flex items-center justify-between border-b pb-2">
                  <div>
                    <span className="font-bold">{String(i.invoice_number)}</span> • {String(i.notes || i.invoice_type)}
                    {bizId && hasPermission('settings.manage') && <SubscriptionPayment bizId={bizId} invoice={i} payments={(data?.payments as Array<Record<string, unknown>>) || []} reload={load} />}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold tabular-nums">{formatINR(Number(i.total_amount))}</span>
                    <StatusBadge status={String(i.status)} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
