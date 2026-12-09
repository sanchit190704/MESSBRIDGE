import React, { useEffect, useState } from 'react';
import { Plus, Download } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR, monthStartIST, todayIST } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatCard, StatusBadge } from '../components/UI';

export function AccountingPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [from, setFrom] = useState(monthStartIST());
  const [to, setTo] = useState(todayIST());
  const [summary, setSummary] = useState<Record<string, number> | null>(null);
  const [entries, setEntries] = useState<Array<Record<string, unknown>>>([]);
  const [expenses, setExpenses] = useState<Array<Record<string, unknown>>>([]);
  const [categories, setCategories] = useState<Array<Record<string, unknown>>>([]);
  const [suppliers, setSuppliers] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const [expOpen, setExpOpen] = useState(false);
  const [catId, setCatId] = useState('');
  const [supId, setSupId] = useState('');
  const [expDate, setExpDate] = useState(todayIST());
  const [expAmt, setExpAmt] = useState('');
  const [expMethod, setExpMethod] = useState<'cash' | 'upi' | 'bank_transfer' | 'credit'>('upi');
  const [expDesc, setExpDesc] = useState('');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [expRes, catRes, supRes] = await Promise.all([
        apiFetch<{ expenses: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/expenses?from=${from}&to=${to}`),
        apiFetch<{ categories: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/expense-categories`),
        apiFetch<{ suppliers: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/suppliers`),
      ]);
      setExpenses(expRes.expenses);
      setCategories(catRes.categories);
      setSuppliers(supRes.suppliers);
      if (catRes.categories[0] && !catId) setCatId(String(catRes.categories[0].id));

      if (hasPermission('reports.financial')) {
        const acctRes = await apiFetch<{ summary: Record<string, number>; entries: Array<Record<string, unknown>> }>(
          `/api/businesses/${bizId}/accounting/summary?from=${from}&to=${to}`
        );
        setSummary(acctRes.summary);
        setEntries(acctRes.entries);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId, from, to]);

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/expenses`, {
        method: 'POST',
        body: JSON.stringify({
          categoryId: Number(catId),
          supplierId: supId ? Number(supId) : null,
          expenseDate: expDate,
          amount: Number(expAmt),
          paymentMethod: expMethod,
          description: expDesc,
        }),
      });
      setExpOpen(false);
      setExpAmt('');
      setExpDesc('');
      setMsg('Expense recorded in double-entry ledger (never double-counted with income).');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <AppShell title="Accounting, Expenses & P&L" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex items-center gap-2 text-xs">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border px-2.5 py-1.5" />
          <span>to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border px-2.5 py-1.5" />
        </div>
        <div className="flex flex-wrap gap-2">
          {bizId && hasPermission('reports.financial') && (
            <>
              <a href={`/api/businesses/${bizId}/accounting/export?format=csv&from=${from}&to=${to}`} className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold">
                <Download className="h-3.5 w-3.5" /> Ledger CSV
              </a>
              <a href={`/api/businesses/${bizId}/accounting/export?format=pdf&from=${from}&to=${to}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold">
                <Download className="h-3.5 w-3.5" /> Ledger PDF
              </a>
            </>
          )}
          {hasPermission('expenses.manage') && (
            <button onClick={() => setExpOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">
              <Plus className="h-3.5 w-3.5" /> Record Expense
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="space-y-6">
          {summary && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Collected Cash (Net)" value={formatINR(summary.netCollectedCash)} subtext={`Invoiced (Receivable): ${formatINR(summary.invoicedRevenue)}`} tone="teal" />
              <StatCard label="Outstanding Receivables" value={formatINR(summary.outstandingReceivables)} subtext={`Refunds: ${formatINR(summary.refundsProcessed)}`} tone="amber" />
              <StatCard label="Approved Expenses" value={formatINR(summary.totalApprovedExpenses)} subtext={`Paid: ${formatINR(summary.paidExpenses)} • Ingredients: ${formatINR(summary.ingredientExpenses)}`} tone="rose" />
              <StatCard label="Est. Cash Profit" value={formatINR(summary.estimatedCashProfit)} subtext={`Cost/Meal: ${formatINR(summary.costPerMeal)} (${summary.mealsServed} meals)`} tone="indigo" />
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Expenses</h3>
              <div className="space-y-2 text-xs max-h-80 overflow-y-auto">
                {expenses.map((ex) => (
                  <div key={String(ex.id)} className="flex items-center justify-between border-b pb-2">
                    <div>
                      <div className="font-semibold text-slate-800">{String(ex.description)}</div>
                      <div className="text-slate-500">{formatDateIN(String(ex.expense_date))} • {String(ex.category_name)} • {String(ex.payment_method)}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold tabular-nums">{formatINR(Number(ex.amount))}</div>
                      <StatusBadge status={String(ex.paid_status)} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Double-Entry Accounting Ledger</h3>
              <div className="space-y-2 text-xs max-h-80 overflow-y-auto">
                {entries.map((en) => (
                  <div key={String(en.id)} className="flex items-center justify-between border-b pb-2">
                    <div>
                      <div className="font-semibold text-slate-800">{String(en.debit_account)} → {String(en.credit_account)}</div>
                      <div className="text-slate-500">{formatDateIN(String(en.entry_date))} • {String(en.description)}</div>
                    </div>
                    <div className="font-bold tabular-nums">{formatINR(Number(en.amount))}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <Modal open={expOpen} title="Record Business Expense" onClose={() => setExpOpen(false)}>
        <form onSubmit={addExpense} className="space-y-3">
          <select value={catId} onChange={(e) => setCatId(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm">
            {categories.map((c) => (
              <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>
            ))}
          </select>
          <select value={supId} onChange={(e) => setSupId(e.target.value)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="">No Supplier / Direct</option>
            {suppliers.map((s) => (
              <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} className="rounded-xl border px-3 py-2 text-sm" />
            <input required type="number" step="0.01" value={expAmt} onChange={(e) => setExpAmt(e.target.value)} placeholder="Amount ₹ *" className="rounded-xl border px-3 py-2 text-sm" />
          </div>
          <select value={expMethod} onChange={(e) => setExpMethod(e.target.value as typeof expMethod)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="upi">UPI</option>
            <option value="cash">Cash</option>
            <option value="bank_transfer">Bank Transfer</option>
            <option value="credit">On Credit (adds to supplier payable)</option>
          </select>
          <input required value={expDesc} onChange={(e) => setExpDesc(e.target.value)} placeholder="Description (e.g. Fresh vegetables 20kg)" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Expense</button>
        </form>
      </Modal>
    </AppShell>
  );
}

export function InventoryPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [movements, setMovements] = useState<Array<Record<string, unknown>>>([]);
  const [suppliers, setSuppliers] = useState<Array<Record<string, unknown>>>([]);
  const [summary, setSummary] = useState<{ totalValuation: number; lowStockCount: number }>({ totalValuation: 0, lowStockCount: 0 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Modals
  const [itemOpen, setItemOpen] = useState(false);
  const [movItem, setMovItem] = useState<Record<string, unknown> | null>(null);
  const [supOpen, setSupOpen] = useState(false);

  // Forms
  const [iName, setIName] = useState('');
  const [iUnit, setIUnit] = useState<'kg' | 'g' | 'litre' | 'ml' | 'piece' | 'packet' | 'bag'>('kg');
  const [iOpenStock, setIOpenStock] = useState('0');
  const [iThreshold, setIThreshold] = useState('5');
  const [iCost, setICost] = useState('50');

  const [mType, setMType] = useState<'purchase' | 'consumption' | 'wastage' | 'adjustment'>('consumption');
  const [mQty, setMQty] = useState('');
  const [mReason, setMReason] = useState('');

  const [sName, setSName] = useState('');
  const [sPhone, setSPhone] = useState('');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [invRes, supRes] = await Promise.all([
        apiFetch<{ items: Array<Record<string, unknown>>; movements: Array<Record<string, unknown>>; summary: { totalValuation: number; lowStockCount: number } }>(
          `/api/businesses/${bizId}/inventory`
        ),
        apiFetch<{ suppliers: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/suppliers`),
      ]);
      setItems(invRes.items);
      setMovements(invRes.movements);
      setSummary(invRes.summary);
      setSuppliers(supRes.suppliers);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId]);

  const createItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/inventory`, {
        method: 'POST',
        body: JSON.stringify({
          name: iName,
          unit: iUnit,
          openingStock: Number(iOpenStock),
          lowStockThreshold: Number(iThreshold),
          avgUnitCost: Number(iCost),
        }),
      });
      setItemOpen(false);
      setIName('');
      setMsg('Inventory item created with opening stock movement.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const recordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || !movItem) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/inventory/${movItem.id}/movement`, {
        method: 'POST',
        body: JSON.stringify({ movementType: mType, quantity: Number(mQty), reason: mReason }),
      });
      setMovItem(null);
      setMQty('');
      setMReason('');
      setMsg('Stock movement recorded and inventory updated.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const createSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    try {
      await apiFetch(`/api/businesses/${bizId}/suppliers`, {
        method: 'POST',
        body: JSON.stringify({ name: sName, phone: sPhone }),
      });
      setSupOpen(false);
      setSName('');
      setSPhone('');
      setMsg('Supplier added.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <AppShell title="Inventory, Stock Movements & Suppliers" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatCard label="Stock Valuation" value={formatINR(summary.totalValuation)} tone="teal" />
        <StatCard label="Low-Stock Alerts" value={summary.lowStockCount} tone={summary.lowStockCount > 0 ? 'rose' : 'default'} />
        <StatCard label="Active Suppliers" value={suppliers.length} />
      </div>

      <div className="mb-4 flex flex-wrap justify-end gap-2">
        {hasPermission('suppliers.manage') && (
          <button onClick={() => setSupOpen(true)} className="rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold">
            + Add Supplier
          </button>
        )}
        {hasPermission('inventory.manage') && (
          <button onClick={() => setItemOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Add Inventory Item
          </button>
        )}
      </div>

      {loading ? (
        <LoadingState />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div tabIndex={0} role="region" aria-label="Scrollable data table" className="lg:col-span-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 uppercase text-slate-600">
                <tr>
                  <th className="p-3">Item</th>
                  <th className="p-3 text-right">Stock</th>
                  <th className="p-3 text-right">Avg Cost</th>
                  <th className="p-3 text-right">Value</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => (
                  <tr key={String(it.id)}>
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{String(it.name)}</div>
                      {Boolean(it.is_low_stock) && <span className="text-[10px] font-bold text-rose-600 uppercase">Low Stock (min {String(it.low_stock_threshold)})</span>}
                    </td>
                    <td className="p-3 text-right font-semibold">{String(it.current_stock)} {String(it.unit)}</td>
                    <td className="p-3 text-right">{formatINR(Number(it.avg_unit_cost))}</td>
                    <td className="p-3 text-right font-bold">{formatINR(Number(it.stock_value))}</td>
                    <td className="p-3 text-right">
                      {hasPermission('inventory.manage') && (
                        <button onClick={() => setMovItem(it)} className="rounded bg-teal-50 px-2 py-1 font-semibold text-teal-800">
                          Stock In/Out
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900 mb-2">Recent Stock Movements</h3>
              <div className="space-y-2 text-xs max-h-64 overflow-y-auto">
                {movements.map((m) => (
                  <div key={String(m.id)} className="border-b pb-1.5 flex justify-between">
                    <div>
                      <div className="font-semibold">{String(m.item_name)} ({String(m.movement_type)})</div>
                      <div className="text-slate-500">{String(m.reason)}</div>
                    </div>
                    <div className={`font-bold ${Number(m.quantity_delta) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {Number(m.quantity_delta) > 0 ? '+' : ''}{String(m.quantity_delta)} {String(m.unit)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900 mb-2">Suppliers</h3>
              <div className="space-y-2 text-xs">
                {suppliers.map((s) => (
                  <div key={String(s.id)} className="flex justify-between border-b pb-1.5">
                    <div>
                      <div className="font-semibold">{String(s.name)}</div>
                      <div className="text-slate-500">{String(s.phone)}</div>
                    </div>
                    <div className="font-bold text-rose-700">Due: {formatINR(Number(s.current_balance))}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <Modal open={itemOpen} title="Add Inventory Item" onClose={() => setItemOpen(false)}>
        <form onSubmit={createItem} className="space-y-3">
          <input required value={iName} onChange={(e) => setIName(e.target.value)} placeholder="Item Name (e.g. Toor Dal)" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <select value={iUnit} onChange={(e) => setIUnit(e.target.value as typeof iUnit)} className="rounded-xl border px-3 py-2 text-sm">
              {['kg', 'g', 'litre', 'ml', 'piece', 'packet', 'bag'].map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
            <input type="number" step="0.1" value={iOpenStock} onChange={(e) => setIOpenStock(e.target.value)} placeholder="Opening Stock" className="rounded-xl border px-3 py-2 text-sm" />
            <input type="number" step="0.1" value={iThreshold} onChange={(e) => setIThreshold(e.target.value)} placeholder="Low Stock Alert" className="rounded-xl border px-3 py-2 text-sm" />
            <input type="number" step="0.01" value={iCost} onChange={(e) => setICost(e.target.value)} placeholder="Unit Cost ₹" className="rounded-xl border px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Item</button>
        </form>
      </Modal>

      <Modal open={Boolean(movItem)} title={`Record Stock Movement: ${String(movItem?.name || '')}`} onClose={() => setMovItem(null)}>
        <form onSubmit={recordMovement} className="space-y-3">
          <select value={mType} onChange={(e) => setMType(e.target.value as typeof mType)} className="w-full rounded-xl border px-3 py-2 text-sm">
            <option value="purchase">Purchase (+)</option>
            <option value="consumption">Daily Kitchen Consumption (-)</option>
            <option value="wastage">Wastage / Spoilage (-)</option>
            <option value="adjustment">Manual Count Adjustment (+/-)</option>
          </select>
          <input required type="number" step="0.1" value={mQty} onChange={(e) => setMQty(e.target.value)} placeholder={`Quantity (${String(movItem?.unit || '')})`} className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required value={mReason} onChange={(e) => setMReason(e.target.value)} placeholder="Reason / Reference" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Record Movement</button>
        </form>
      </Modal>

      <Modal open={supOpen} title="Add Supplier" onClose={() => setSupOpen(false)}>
        <form onSubmit={createSupplier} className="space-y-3">
          <input required value={sName} onChange={(e) => setSName(e.target.value)} placeholder="Supplier Business Name" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <input required value={sPhone} onChange={(e) => setSPhone(e.target.value)} placeholder="Phone Number" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Supplier</button>
        </form>
      </Modal>
    </AppShell>
  );
}
