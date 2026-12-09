import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, AlertTriangle, Calendar, IndianRupee, Users, Store, Sparkles } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR, monthStartIST, todayIST } from '../lib/api';
import { DashboardSkeleton, MetricBars, StatCard, StatusBadge, AlertBanner } from '../components/UI';

import { OwnerApprovalPanel } from '../components/ApprovalStatus';

export function OwnerDashboardPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [from, setFrom] = useState(monthStartIST());
  const [to, setTo] = useState(todayIST());
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState<Array<{ id: number; name: string }>>([]);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = async () => {
    if (!bizId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [brRes, dashRes] = await Promise.all([
        apiFetch<{ branches: Array<{ id: number; name: string }> }>(`/api/businesses/${bizId}/branches`),
        apiFetch<Record<string, unknown>>(
          `/api/businesses/${bizId}/dashboard?from=${from}&to=${to}${branchId ? `&branchId=${branchId}` : ''}`
        ),
      ]);
      setBranches(brRes.branches);
      setData(dashRes);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId, from, to, branchId]);

  if (!bizId) {
    return (
      <AppShell title="Owner Dashboard" breadcrumb="Getting Started">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-lg font-bold text-slate-900">No Mess Business Linked Yet</h2>
          <p className="mt-1 text-sm text-slate-500">Complete the guided onboarding wizard to register your mess or tiffin business.</p>
          <Link to="/onboarding" className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white">
            Start Business Setup <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </AppShell>
    );
  }

  const cust = (data?.customers as Record<string, number>) || {};
  const mkt = (data?.marketplace as Record<string, number>) || {};
  const sub = (data?.saasSubscription as Record<string, unknown>) || {};
  const headcount = (data?.mealHeadcount as Array<{ meal_slot: string; cnt: number }>) || [];
  const lowStock = (data?.lowStockAlerts as Array<Record<string, unknown>>) || [];
  const renewals = (data?.upcomingRenewals as Array<Record<string, unknown>>) || [];
  const announcements = (data?.latestAnnouncements as Array<Record<string, unknown>>) || [];

  return (
    <AppShell title="Business Overview" breadcrumb={`${activeBusiness.business_name} • ${activeBusiness.approval_status.toUpperCase()}`}>
      {hasPermission('marketplace.manage') && <OwnerApprovalPanel businessId={activeBusiness.business_id} />}
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />

      {/* Filters + Quick Actions */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5" />
          <span className="text-slate-400">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5" />
          {branches.length > 1 && (
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5">
              <option value="">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/app/billing" className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
            + Record Payment
          </Link>
          <Link to="/app/attendance" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800">
            Mark Attendance
          </Link>
          <Link to="/app/menus" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            Publish Menu
          </Link>
        </div>
      </div>

      {loading ? (
        <DashboardSkeleton />
      ) : (
        <div className="space-y-6">
          {headcount.length > 0 && <MetricBars title="Today’s attendance by meal" values={headcount.map((meal) => ({ label: meal.meal_slot, value: meal.cnt }))} />}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Today's Collections"
              value={formatINR(Number(data?.todayCollections || 0))}
              subtext={`Period collected: ${formatINR(Number(data?.periodCollections || 0))}`}
              tone="teal"
            />
            <StatCard
              label="Pending Customer Dues"
              value={formatINR(Number(data?.pendingCustomerDues || 0))}
              subtext="Unpaid / partial / overdue invoices"
              tone="rose"
            />
            <StatCard
              label="Today's Attendance"
              value={Number(data?.todayAttendance || 0)}
              subtext={headcount.length ? headcount.map((h) => `${h.meal_slot}: ${h.cnt}`).join(' • ') : 'No meals marked yet'}
              tone="indigo"
            />
            <StatCard
              label="Active Customers"
              value={cust.active || 0}
              subtext={`+${cust.newInPeriod || 0} new • ${cust.discontinued || 0} discontinued`}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Period Expenses"
              value={formatINR(Number(data?.periodExpenses || 0))}
              subtext={`Supplier dues: ${formatINR(Number(data?.supplierDues || 0))}`}
            />
            <StatCard
              label="Est. Cash Profit"
              value={formatINR(Number(data?.estimatedProfitCash || 0))}
              subtext="Collected cash minus paid expenses"
              tone={Number(data?.estimatedProfitCash || 0) >= 0 ? 'teal' : 'rose'}
            />
            <StatCard
              label="Marketplace Leads"
              value={mkt.totalEnquiries || 0}
              subtext={`${mkt.openEnquiries || 0} open • ${mkt.conversions || 0} converted • Acq. payable: ${formatINR(mkt.acquisitionFeesPayable || 0)}`}
              tone="amber"
            />
            <StatCard
              label="SaaS Plan"
              value={String(sub.plan_name || 'Trial')}
              subtext={`Status: ${String(sub.status || '-')} • Ends ${formatDateIN(String(sub.current_period_end || ''))}`}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {/* Low Stock Alerts */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-amber-600" /> Low-Stock Alerts
                </h2>
                <Link to="/app/inventory" className="text-xs font-semibold text-teal-700 hover:underline">Manage →</Link>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {lowStock.length === 0 ? (
                  <p className="text-slate-500">All inventory items are above threshold.</p>
                ) : (
                  lowStock.map((it) => (
                    <div key={String(it.id)} className="flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                      <span className="font-semibold">{String(it.name)}</span>
                      <span>{String(it.current_stock)} {String(it.unit)} (min {String(it.low_stock_threshold)})</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Upcoming Renewals */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-teal-700" /> Upcoming Renewals (7d)
                </h2>
                <Link to="/app/customers" className="text-xs font-semibold text-teal-700 hover:underline">Customers →</Link>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {renewals.length === 0 ? (
                  <p className="text-slate-500">No subscriptions expiring in the next 7 days.</p>
                ) : (
                  renewals.map((r) => (
                    <div key={String(r.id)} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2">
                      <div>
                        <div className="font-semibold text-slate-800">{String(r.full_name)}</div>
                        <div className="text-slate-500">{String(r.plan_name)}</div>
                      </div>
                      <span className="font-medium text-amber-700">{formatDateIN(String(r.end_date))}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Latest Announcements & Compliance */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Store className="h-4 w-4 text-indigo-600" /> Latest Announcements
                </h2>
                <Link to="/app/menus" className="text-xs font-semibold text-teal-700 hover:underline">Post →</Link>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {announcements.length === 0 ? (
                  <p className="text-slate-500">No announcements posted yet.</p>
                ) : (
                  announcements.map((a) => (
                    <div key={String(a.id)} className="rounded-lg bg-slate-50 px-3 py-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800">{String(a.title)}</span>
                        <StatusBadge status={String(a.category)} />
                      </div>
                      <div className="text-slate-500 mt-0.5">{formatDateIN(String(a.created_at))}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4 text-xs">
            <Link to="/app/accounting" className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5 font-semibold text-slate-700 hover:border-teal-400">
              <span className="flex items-center gap-2"><IndianRupee className="h-4 w-4 text-teal-700" /> P&L & Cash Flow</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/app/customers" className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5 font-semibold text-slate-700 hover:border-teal-400">
              <span className="flex items-center gap-2"><Users className="h-4 w-4 text-teal-700" /> Meal Plans & CSV</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/app/marketplace" className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5 font-semibold text-slate-700 hover:border-teal-400">
              <span className="flex items-center gap-2"><Store className="h-4 w-4 text-teal-700" /> Acquisition Fees</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link to="/app/subscription" className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3.5 font-semibold text-slate-700 hover:border-teal-400">
              <span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-teal-700" /> Upgrade & Export</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      )}
    </AppShell>
  );
}
