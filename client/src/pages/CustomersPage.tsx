import React, { useEffect, useState } from 'react';
import { Search, Plus, Upload, Download, FileText } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR, todayIST } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatusBadge } from '../components/UI';

export function CustomersPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [mealPlans, setMealPlans] = useState<Array<Record<string, unknown>>>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [detailCust, setDetailCust] = useState<Record<string, unknown> | null>(null);
  const [detailData, setDetailData] = useState<Record<string, unknown> | null>(null);

  // New customer form
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [dietary, setDietary] = useState('veg');

  // Assign subscription form
  const [subCustId, setSubCustId] = useState<number | null>(null);
  const [subPlanId, setSubPlanId] = useState('');
  const [subStartDate, setSubStartDate] = useState(todayIST());
  const [subProrate, setSubProrate] = useState(false);
  const [subDiscount, setSubDiscount] = useState('0');

  // New meal plan form
  const [newPlanName, setNewPlanName] = useState('');
  const [newPlanType, setNewPlanType] = useState('monthly');
  const [newPlanDays, setNewPlanDays] = useState('30');
  const [newPlanPrice, setNewPlanPrice] = useState('3000');
  const [newPlanDeposit, setNewPlanDeposit] = useState('500');
  const [newPlanMeals, setNewPlanMeals] = useState<string[]>(['lunch', 'dinner']);

  // CSV import
  const [csvText, setCsvText] = useState('full_name,phone,email,address,dietary_preference\nVikram Rao,9823012345,vikram@example.local,Dharampeth Nagpur,veg');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [cRes, pRes] = await Promise.all([
        apiFetch<{ customers: Array<Record<string, unknown>> }>(
          `/api/businesses/${bizId}/customers?search=${encodeURIComponent(search)}&status=${statusFilter}`
        ),
        apiFetch<{ mealPlans: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/meal-plans/list`),
      ]);
      setCustomers(cRes.customers);
      setMealPlans(pRes.mealPlans);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId, statusFilter]);

  const createCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/customers`, {
        method: 'POST',
        body: JSON.stringify({ fullName, phone, email, address, dietaryPreference: dietary }),
      });
      setAddOpen(false);
      setFullName('');
      setPhone('');
      setEmail('');
      setAddress('');
      setMsg('Customer registered successfully.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const assignPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || !subCustId || !subPlanId) return;
    setErr('');
    try {
      const res = await apiFetch<{ invoice?: { invoice_number: string; total_amount: number } }>(`/api/businesses/${bizId}/subscriptions`, {
        method: 'POST',
        body: JSON.stringify({
          customerId: subCustId,
          mealPlanId: Number(subPlanId),
          startDate: subStartDate,
          prorate: subProrate,
          discountAmount: Number(subDiscount || 0),
          generateInvoice: true,
        }),
      });
      setSubCustId(null);
      setMsg(
        `Plan assigned!${res.invoice ? ` Invoice ${res.invoice.invoice_number} (${formatINR(res.invoice.total_amount)}) generated.` : ''}`
      );
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const createMealPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/meal-plans`, {
        method: 'POST',
        body: JSON.stringify({
          name: newPlanName,
          planType: newPlanType,
          durationDays: Number(newPlanDays),
          mealsIncluded: newPlanMeals,
          price: Number(newPlanPrice),
          depositAmount: Number(newPlanDeposit),
          isTrial: newPlanType === 'trial',
        }),
      });
      setNewPlanName('');
      setMsg('Meal plan created.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const importCsv = async () => {
    if (!bizId) return;
    setErr('');
    try {
      const res = await apiFetch<{ importedCount: number; invalidCount: number; invalidRows: Array<{ row: number; reason: string }> }>(
        `/api/businesses/${bizId}/customers/import/csv`,
        { method: 'POST', body: JSON.stringify({ csvText }) }
      );
      setMsg(`Imported ${res.importedCount} customer(s). Invalid rows: ${res.invalidCount}${res.invalidRows.length ? ' — ' + res.invalidRows.map((r) => `Row ${r.row}: ${r.reason}`).join('; ') : ''}`);
      setCsvOpen(false);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const runBulk = async (action: 'activate' | 'pause' | 'archive') => {
    if (!bizId || selectedIds.length === 0) return;
    try {
      await apiFetch(`/api/businesses/${bizId}/customers/bulk-action`, {
        method: 'POST',
        body: JSON.stringify({ customerIds: selectedIds, action }),
      });
      setSelectedIds([]);
      setMsg(`Bulk action "${action}" applied.`);
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const openDetails = async (cust: Record<string, unknown>) => {
    if (!bizId) return;
    setDetailCust(cust);
    const res = await apiFetch<Record<string, unknown>>(`/api/businesses/${bizId}/customers/${cust.id}`);
    setDetailData(res);
  };

  return (
    <AppShell title="Customers & Meal Plans" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      {/* Action Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5">
            <Search className="h-4 w-4 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone, ID..." className="text-xs outline-none" />
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="overdue">Overdue</option>
            <option value="discontinued">Discontinued</option>
            <option value="archived">Archived</option>
          </select>
          <button type="submit" className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">Filter</button>
        </form>

        <div className="flex flex-wrap gap-2">
          {hasPermission('plans.manage') && (
            <button onClick={() => setPlanOpen(true)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              Meal Plans ({mealPlans.length})
            </button>
          )}
          {hasPermission('customers.manage') && (
            <>
              <button onClick={() => setCsvOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5" /> Import CSV
              </button>
              <button onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800">
                <Plus className="h-3.5 w-3.5" /> Add Customer
              </button>
            </>
          )}
          {hasPermission('customers.export') && bizId && (
            <a href={`/api/businesses/${bizId}/customers/export/csv`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </a>
          )}
        </div>
      </div>

      {selectedIds.length > 0 && hasPermission('customers.manage') && (
        <div className="mb-3 flex items-center gap-2 rounded-lg bg-teal-50 px-3 py-2 text-xs">
          <span className="font-semibold text-teal-900">{selectedIds.length} selected:</span>
          <button onClick={() => runBulk('activate')} className="rounded bg-white px-2 py-1 border font-medium">Activate</button>
          <button onClick={() => runBulk('pause')} className="rounded bg-white px-2 py-1 border font-medium">Pause</button>
          <button onClick={() => runBulk('archive')} className="rounded bg-white px-2 py-1 border font-medium text-rose-700">Archive</button>
        </div>
      )}

      {/* Customer Table */}
      <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        {loading ? (
          <LoadingState />
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 uppercase">
              <tr>
                <th className="p-3 w-8"></th>
                <th className="p-3">Customer</th>
                <th className="p-3">Current Plan</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Due Balance</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr key={String(c.id)} className="hover:bg-slate-50">
                  <td className="p-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(Number(c.id))}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, Number(c.id)] : prev.filter((id) => id !== Number(c.id))
                        )
                      }
                    />
                  </td>
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{String(c.full_name)}</div>
                    <div className="text-slate-500">{String(c.customer_code)} • {String(c.phone)} • {String(c.branch_name)}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-medium text-slate-800">{String(c.current_plan_name || 'No active plan')}</div>
                    {Boolean(c.current_plan_end_date) && (
                      <div className="text-slate-400">Ends {formatDateIN(String(c.current_plan_end_date))}</div>
                    )}
                  </td>
                  <td className="p-3"><StatusBadge status={String(c.status)} /></td>
                  <td className="p-3 text-right font-bold tabular-nums text-slate-900">
                    {formatINR(Number(c.outstanding_balance || 0))}
                  </td>
                  <td className="p-3 text-right space-x-2">
                    <button onClick={() => openDetails(c)} className="text-teal-700 font-semibold hover:underline">View</button>
                    {hasPermission('customers.manage') && (
                      <button
                        onClick={() => {
                          setSubCustId(Number(c.id));
                          setSubPlanId(mealPlans[0] ? String(mealPlans[0].id) : '');
                        }}
                        className="rounded bg-teal-50 px-2 py-1 font-semibold text-teal-800 hover:bg-teal-100"
                      >
                        Assign Plan
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Add Customer Modal */}
      <Modal open={addOpen} title="Register New Customer" onClose={() => setAddOpen(false)}>
        <form onSubmit={createCustomer} className="space-y-3">
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full Name *" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile Number *" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email (optional)" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Hostel / PG / Local Address" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          <select value={dietary} onChange={(e) => setDietary(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
            <option value="veg">Veg</option>
            <option value="jain">Jain</option>
            <option value="egg">Egg</option>
            <option value="veg_nonveg">Veg & Non-Veg</option>
          </select>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Customer</button>
        </form>
      </Modal>

      {/* Assign Meal Plan Modal */}
      <Modal open={subCustId !== null} title="Assign Meal Plan & Generate Invoice" onClose={() => setSubCustId(null)}>
        <form onSubmit={assignPlan} className="space-y-3">
          <div>
            <label htmlFor="customers-field-1" className="block text-xs font-medium text-slate-700">Select Meal Plan</label>
            <select id="customers-field-1" value={subPlanId} onChange={(e) => setSubPlanId(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
              {mealPlans.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.name)} — {formatINR(Number(p.price))} ({String(p.duration_days)}d)
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="customers-field-2" className="block text-xs font-medium text-slate-700">Start Date</label>
              <input id="customers-field-2" type="date" value={subStartDate} onChange={(e) => setSubStartDate(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="customers-field-3" className="block text-xs font-medium text-slate-700">Discount (₹)</label>
              <input id="customers-field-3" type="number" min={0} value={subDiscount} onChange={(e) => setSubDiscount(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={subProrate} onChange={(e) => setSubProrate(e.target.checked)} />
            Prorate price if custom shorter duration
          </label>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Activate Subscription & Create Invoice</button>
        </form>
      </Modal>

      {/* Manage Meal Plans Modal */}
      <Modal open={planOpen} title="Meal Plans" onClose={() => setPlanOpen(false)}>
        <div className="space-y-4">
          <div className="space-y-2 max-h-52 overflow-y-auto">
            {mealPlans.map((p) => (
              <div key={String(p.id)} className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-xs">
                <div>
                  <div className="font-bold text-slate-800">{String(p.name)}</div>
                  <div className="text-slate-500">{String(p.plan_type)} • {String(p.duration_days)} days</div>
                </div>
                <div className="font-bold text-teal-800">{formatINR(Number(p.price))}</div>
              </div>
            ))}
          </div>
          <form onSubmit={createMealPlan} className="border-t pt-3 space-y-2.5">
            <div className="text-xs font-bold text-slate-800">Create New Meal Plan</div>
            <input required value={newPlanName} onChange={(e) => setNewPlanName(e.target.value)} placeholder="Plan Name (e.g. Monthly Dinner Only)" className="w-full rounded-lg border px-3 py-1.5 text-xs" />
            <div className="grid grid-cols-2 gap-2">
              <select value={newPlanType} onChange={(e) => setNewPlanType(e.target.value)} className="rounded-lg border px-2 py-1.5 text-xs">
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="daily">Daily</option>
                <option value="trial">Trial</option>
                <option value="custom">Custom</option>
              </select>
              <input type="number" value={newPlanDays} onChange={(e) => setNewPlanDays(e.target.value)} placeholder="Duration days" className="rounded-lg border px-2 py-1.5 text-xs" />
              <input type="number" value={newPlanPrice} onChange={(e) => setNewPlanPrice(e.target.value)} placeholder="Price ₹" className="rounded-lg border px-2 py-1.5 text-xs" />
              <input type="number" value={newPlanDeposit} onChange={(e) => setNewPlanDeposit(e.target.value)} placeholder="Deposit ₹" className="rounded-lg border px-2 py-1.5 text-xs" />
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              {['breakfast', 'lunch', 'snacks', 'dinner'].map((m) => (
                <label key={m} className="inline-flex items-center gap-1 capitalize">
                  <input
                    type="checkbox"
                    checked={newPlanMeals.includes(m)}
                    onChange={(e) =>
                      setNewPlanMeals((prev) => (e.target.checked ? [...prev, m] : prev.filter((x) => x !== m)))
                    }
                  />
                  {m}
                </label>
              ))}
            </div>
            <button type="submit" className="w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white">Add Meal Plan</button>
          </form>
        </div>
      </Modal>

      {/* CSV Import Modal */}
      <Modal open={csvOpen} title="Import Customers via CSV" onClose={() => setCsvOpen(false)}>
        <div className="space-y-3">
          <p className="text-xs text-slate-500">Required headers: <code>full_name,phone</code>. Optional: <code>email,address,dietary_preference,joining_date</code>.</p>
          <textarea rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs" />
          <button onClick={importCsv} className="w-full rounded-xl bg-teal-700 py-2 text-sm font-semibold text-white">Validate & Import</button>
        </div>
      </Modal>

      {/* Customer Detail Modal */}
      <Modal open={Boolean(detailCust)} title={`${String(detailCust?.full_name || '')} (${String(detailCust?.customer_code || '')})`} onClose={() => setDetailCust(null)}>
        {detailData ? (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3">
              <div>
                <div>Phone: <strong>{String(detailCust?.phone)}</strong></div>
                <div>QR Token: <code className="bg-white px-1.5 py-0.5 rounded border">{String(detailCust?.qr_token)}</code></div>
              </div>
              {bizId && (
                <a
                  href={`/api/businesses/${bizId}/customers/${detailCust?.id}/statement/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white"
                >
                  <FileText className="h-3.5 w-3.5" /> Statement PDF
                </a>
              )}
            </div>
            <div>
              <div className="font-bold text-slate-800 mb-1">Subscriptions</div>
              {(detailData.subscriptions as Array<Record<string, unknown>>).map((s) => (
                <div key={String(s.id)} className="flex items-center justify-between border-b py-1.5">
                  <span>{String(s.plan_name)} ({formatDateIN(String(s.start_date))} → {formatDateIN(String(s.end_date))})</span>
                  <StatusBadge status={String(s.status)} />
                </div>
              ))}
            </div>
            <div>
              <div className="font-bold text-slate-800 mb-1">Recent Invoices</div>
              {(detailData.invoices as Array<Record<string, unknown>>).map((i) => (
                <div key={String(i.id)} className="flex items-center justify-between border-b py-1.5">
                  <span>{String(i.invoice_number)} — Total {formatINR(Number(i.total_amount))}</span>
                  <span>Due: <strong>{formatINR(Number(i.balance_due))}</strong></span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <LoadingState />
        )}
      </Modal>
    </AppShell>
  );
}
