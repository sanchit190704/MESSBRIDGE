import { WhatsAppReceipt } from '../components/WhatsAppReceipt';
import React, { useEffect, useState } from 'react';
import { PaymentMethodField, type ManualPaymentMethod } from '../components/PaymentMethodField';
import { Download, Plus, CheckCircle2, RotateCcw } from 'lucide-react';
import { AppShell } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatDateIN, formatINR } from '../lib/api';
import { AlertBanner, LoadingState, Modal, StatusBadge } from '../components/UI';

export function BillingPage() {
  const { activeBusiness, hasPermission } = useAuth();
  const bizId = activeBusiness?.business_id;
  const [tab, setTab] = useState<'invoices' | 'payments' | 'reports'>('invoices');
  const [invoices, setInvoices] = useState<Array<Record<string, unknown>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [collectionReport, setCollectionReport] = useState<{ byDay: Array<Record<string, unknown>>; byMethod: Array<Record<string, unknown>> } | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Record Payment Modal
  const [payOpen, setPayOpen] = useState(false);
  const [payCustId, setPayCustId] = useState('');
  const [payInvId, setPayInvId] = useState('');
  const [payAmt, setPayAmt] = useState('');
  const [payMethod, setPayMethod] = useState<ManualPaymentMethod>('cash');
  const [payRef, setPayRef] = useState('');
  const [isAdvance, setIsAdvance] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);

  // Refund Modal
  const [refundPay, setRefundPay] = useState<Record<string, unknown> | null>(null);
  const [refundAmt, setRefundAmt] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<ManualPaymentMethod>('upi');

  const load = async () => {
    if (!bizId) return;
    setLoading(true);
    try {
      const [invRes, payRes, custRes] = await Promise.all([
        apiFetch<{ invoices: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/invoices?status=${statusFilter}`),
        apiFetch<{ payments: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/payments`),
        apiFetch<{ customers: Array<Record<string, unknown>> }>(`/api/businesses/${bizId}/customers?limit=100`),
      ]);
      setInvoices(invRes.invoices);
      setPayments(payRes.payments);
      setCustomers(custRes.customers);
      if (hasPermission('reports.financial')) {
        const rep = await apiFetch<{ byDay: Array<Record<string, unknown>>; byMethod: Array<Record<string, unknown>> }>(
          `/api/businesses/${bizId}/collections/report`
        );
        setCollectionReport(rep);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [bizId, statusFilter]);

  const openPayForInvoice = (inv: Record<string, unknown>) => {
    setPayCustId(String(inv.customer_id));
    setPayInvId(String(inv.id));
    setPayAmt(String(inv.balance_due));
    setIsAdvance(false);
    setMarkFailed(false);
    setPayOpen(true);
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          customerId: Number(payCustId),
          invoiceId: payInvId ? Number(payInvId) : null,
          amount: Number(payAmt),
          paymentMethod: payMethod,
          isAdvance,
          markAsFailed: markFailed,
          transactionRef: payRef,
        }),
      });
      setPayOpen(false);
      setPayRef('');
      setMsg(markFailed ? 'Failed payment attempt logged.' : 'Payment recorded manually (distinct from gateway-verified online payments).');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const reconcile = async (paymentId: number) => {
    if (!bizId) return;
    await apiFetch(`/api/businesses/${bizId}/payments/${paymentId}/reconcile`, { method: 'POST' });
    setMsg('Payment marked as reconciled.');
    load();
  };

  const submitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || !refundPay) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/payments/${refundPay.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(refundAmt), reason: refundReason, refundMethod }),
      });
      setRefundPay(null);
      setMsg('Refund recorded and ledger updated.');
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <AppShell title="Billing, Dues & Receipts" breadcrumb={activeBusiness?.business_name}>
      <AlertBanner type="error" message={err} onClose={() => setErr('')} />
      <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl bg-slate-200/70 p-1 text-xs font-semibold">
          <button onClick={() => setTab('invoices')} className={`rounded-lg px-3 py-1.5 ${tab === 'invoices' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>
            Invoices & Dues
          </button>
          <button onClick={() => setTab('payments')} className={`rounded-lg px-3 py-1.5 ${tab === 'payments' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>
            Payments & Receipts
          </button>
          <button onClick={() => setTab('reports')} className={`rounded-lg px-3 py-1.5 ${tab === 'reports' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}>
            Collection Reports
          </button>
        </div>

        <div className="flex gap-2">
          {tab === 'invoices' && (
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
              <option value="all">All Invoices</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
              <option value="overdue">Overdue</option>
            </select>
          )}
          {hasPermission('billing.record_payment') && (
            <button
              onClick={() => {
                setPayCustId(customers[0] ? String(customers[0].id) : '');
                setPayInvId('');
                setPayAmt('');
                setPayOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Record Payment
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : tab === 'invoices' ? (
        <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="p-3">Invoice</th>
                <th className="p-3">Customer</th>
                <th className="p-3">Period / Due</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-right">Balance Due</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => (
                <tr key={String(inv.id)} className="hover:bg-slate-50">
                  <td className="p-3 font-bold text-slate-900">{String(inv.invoice_number)}</td>
                  <td className="p-3">
                    <div className="font-medium text-slate-800">{String(inv.customer_name)}</div>
                    <div className="text-slate-500">{String(inv.customer_code)}</div>
                  </td>
                  <td className="p-3 text-slate-600">
                    {formatDateIN(String(inv.billing_period_start))} → {formatDateIN(String(inv.billing_period_end))}
                    <div className="text-[11px] text-slate-400">Due: {formatDateIN(String(inv.due_date))}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums">{formatINR(Number(inv.total_amount))}</td>
                  <td className="p-3 text-right font-bold tabular-nums text-rose-700">{formatINR(Number(inv.balance_due))}</td>
                  <td className="p-3"><StatusBadge status={String(inv.status)} /></td>
                  <td className="p-3 text-right space-x-2">
                    <a href={`/api/businesses/${bizId}/invoices/${inv.id}/pdf`} target="_blank" rel="noreferrer" className="text-slate-600 hover:underline">
                      PDF
                    </a>
                    {Number(inv.balance_due) > 0 && hasPermission('billing.record_payment') && (
                      <button onClick={() => openPayForInvoice(inv)} className="rounded bg-teal-50 px-2 py-1 font-semibold text-teal-800">
                        Collect
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'payments' ? (
        <div tabIndex={0} role="region" aria-label="Scrollable data table" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-slate-50 uppercase text-slate-600">
              <tr>
                <th className="p-3">Receipt</th>
                <th className="p-3">Customer</th>
                <th className="p-3">Method & Verification</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Date</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={String(p.id)} className="hover:bg-slate-50">
                  <td className="p-3">
                    <div className="font-bold text-slate-900">{String(p.receipt_number)}</div>
                    {Boolean(p.invoice_number) && <div className="text-slate-400">{String(p.invoice_number)}</div>}
                  </td>
                  <td className="p-3">{String(p.customer_name)}</td>
                  <td className="p-3 space-y-1">
                    <div className="uppercase font-semibold text-slate-700">{String(p.payment_method)}</div>
                    <StatusBadge status={String(p.verification_status)} />
                  </td>
                  <td className="p-3 text-right font-bold tabular-nums">{formatINR(Number(p.amount))}</td>
                  <td className="p-3 text-slate-600">{formatDateIN(String(p.paid_at))}</td>
                  <td className="p-3 text-right space-x-2">
                    <a href={`/api/businesses/${bizId}/payments/${p.id}/receipt/pdf`} target="_blank" rel="noreferrer" className="text-teal-700 font-semibold hover:underline">
                      Receipt PDF
                    </a>
                    <WhatsAppReceipt payment={p} phone={String(p.customer_phone || '')} business={activeBusiness?.business_name || 'MessBridge'} />
                    {!p.reconciled && hasPermission('billing.record_payment') && (
                      <button onClick={() => reconcile(Number(p.id))} className="text-slate-600 hover:underline inline-flex items-center gap-0.5">
                        <CheckCircle2 className="h-3 w-3" /> Reconcile
                      </button>
                    )}
                    {hasPermission('billing.refund') && p.verification_status !== 'refunded' && p.verification_status !== 'failed' && (
                      <button
                        onClick={() => {
                          setRefundPay(p);
                          setRefundAmt(String(p.amount));
                          setRefundReason('');
                          setRefundMethod(p.payment_method === 'cash' || p.payment_method === 'bank_transfer' ? p.payment_method : 'upi');
                        }}
                        className="text-rose-600 hover:underline inline-flex items-center gap-0.5"
                      >
                        <RotateCcw className="h-3 w-3" /> Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            {bizId && (
              <a href={`/api/businesses/${bizId}/collections/report?format=csv`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">
                <Download className="h-3.5 w-3.5" /> Export Collections CSV
              </a>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900 mb-3">Daily Collections</h3>
              <div className="space-y-2 text-xs">
                {(collectionReport?.byDay || []).map((d) => (
                  <div key={String(d.date)} className="flex justify-between border-b pb-1.5">
                    <span>{formatDateIN(String(d.date))} ({String(d.tx_count)} tx)</span>
                    <span className="font-bold tabular-nums">{formatINR(Number(d.collected_amount))}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-sm font-bold text-slate-900 mb-3">By Method & Verification</h3>
              <div className="space-y-2 text-xs">
                {(collectionReport?.byMethod || []).map((m, i) => (
                  <div key={i} className="flex justify-between border-b pb-1.5">
                    <span className="uppercase">{String(m.payment_method)} ({String(m.verification_status)})</span>
                    <span className="font-bold tabular-nums">{formatINR(Number(m.total))}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      <Modal open={payOpen} title="Record Customer Payment" onClose={() => setPayOpen(false)}>
        <form onSubmit={submitPayment} className="space-y-3">
          <div className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
            Manual entries (Cash / UPI / Bank) are recorded as <strong>Recorded Manual</strong> and never labeled as gateway-verified.
          </div>
          <div>
            <label htmlFor="billing-field-1" className="block text-xs font-medium text-slate-700">Customer</label>
            <select id="billing-field-1" value={payCustId} onChange={(e) => setPayCustId(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
              {customers.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>{String(c.full_name)} ({String(c.customer_code)})</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="billing-field-2" className="block text-xs font-medium text-slate-700">Amount (₹)</label>
              <input id="billing-field-2" required type="number" step="0.01" value={payAmt} onChange={(e) => setPayAmt(e.target.value)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="billing-field-3" className="block text-xs font-medium text-slate-700">Method</label>
              <select id="billing-field-3" value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className="mt-1 w-full rounded-xl border px-3 py-2 text-sm">
                <option value="cash">Cash</option>
                <option value="upi">UPI (Manual)</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>
            </div>
          </div>
          <input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="UTR / Receipt / Reference No." className="w-full rounded-xl border px-3 py-2 text-sm" />
          <div className="flex gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={isAdvance} onChange={(e) => setIsAdvance(e.target.checked)} /> Advance Payment
            </label>
            <label className="inline-flex items-center gap-1.5 text-rose-700">
              <input type="checkbox" checked={markFailed} onChange={(e) => setMarkFailed(e.target.checked)} /> Record Failed Attempt
            </label>
          </div>
          <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save Payment Record</button>
        </form>
      </Modal>

      {/* Refund Modal */}
      <Modal open={Boolean(refundPay)} title={`Record Refund for ${String(refundPay?.receipt_number || '')}`} onClose={() => setRefundPay(null)}>
        <form onSubmit={submitRefund} className="space-y-3">
          <input required type="number" step="0.01" value={refundAmt} onChange={(e) => setRefundAmt(e.target.value)} placeholder="Refund amount ₹" className="w-full rounded-xl border px-3 py-2 text-sm" />
          <textarea required rows={3} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Mandatory refund reason..." className="w-full rounded-xl border px-3 py-2 text-sm" />
          <PaymentMethodField label="Refund method" value={refundMethod} onChange={setRefundMethod} />
          <p className="text-xs text-slate-600">Record the refund after returning the money to the customer.</p>
          <button type="submit" className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-semibold text-white">Record Refund</button>
        </form>
      </Modal>
    </AppShell>
  );
}
