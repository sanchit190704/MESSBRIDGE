import { QRCodeSVG } from 'qrcode.react';
import React, { useEffect, useState } from 'react';
import { apiFetch, formatINR } from '../lib/api';

type Row = Record<string, unknown>;
export function SubscriptionPayment({ invoice, payments, bizId, reload, expanded = false }: {
  invoice: Row; payments: Row[]; bizId: number; reload: () => void; expanded?: boolean;
}) {
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const balance = Math.round((Number(invoice.total_amount) - Number(invoice.paid_amount)) * 100) / 100;
  if (invoice.invoice_type !== 'subscription' || !['unpaid','partial','overdue'].includes(String(invoice.status)) || balance <= 0) return null;
  const last = payments.find(p => p.saas_invoice_id === invoice.id && p.payment_method === 'upi');
  if (last?.status === 'pending') return <p className="mt-2">Pending verification · UPI reference {String(last.reference_no)}</p>;
  const upiUri = 'upi://pay?' + new URLSearchParams({
    pa: 'psanchit92-2@okaxis', pn: 'Sanchit Patil', am: balance.toFixed(2), cu: 'INR',
  }).toString().replace(/\+/g, '%20');
  const paymentCard = <div className="min-w-0 space-y-4">
    <div className="rounded-2xl bg-gradient-to-br from-teal-950 via-teal-900 to-emerald-800 px-4 py-5 text-center text-white">
      <div className="text-3xl font-bold tracking-tight tabular-nums">{formatINR(balance)}</div>
      <p className="mt-1 text-sm text-teal-100">Scan with your UPI app</p>
      <div className="mx-auto my-4 w-fit max-w-full overflow-hidden rounded-xl bg-white shadow-lg">
        <QRCodeSVG value={upiUri} size={184} marginSize={4} level="M" role="img"
          className="block h-auto max-w-full" title={'Scan to pay Sanchit Patil ' + formatINR(balance)} />
      </div>
      <p className="text-sm font-semibold">Sanchit Patil</p>
      <p className="break-all text-xs text-teal-100">psanchit92-2@okaxis</p>
    </div>
    {last?.status === 'failed' && <p>The previous reference was declined. Check the transfer before submitting again.</p>}
    <form className="space-y-3" onSubmit={async e => {
      e.preventDefault(); if (busy) return; setBusy(true); setError('');
      try { await apiFetch('/api/businesses/' + bizId + '/saas-invoices/' + invoice.id + '/upi', {method:'POST', body:JSON.stringify({reference})}); reload(); }
      catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      <label>UPI transaction reference<input className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-teal-700" inputMode="numeric" pattern="[0-9]{12}" maxLength={12} required placeholder="12 digits" value={reference} onChange={e=>setReference(e.target.value)} /></label>
      <button disabled={busy} className="w-full rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{busy ? "Submitting…" : "Submit for verification"}</button>
    </form>{error && <p role="alert">{error}</p>}
  </div>;
  if (expanded) return paymentCard;
  return <details className="mt-2"><summary className="mb-2 cursor-pointer font-semibold text-teal-800">Pay {formatINR(balance)} by UPI</summary>{paymentCard}</details>;
}

export function PaymentReview() {
  const [payments,setPayments] = useState<Row[]>([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const load = async () => setPayments((await apiFetch<{payments:Row[]}>('/api/admin/subscription-payments/pending')).payments);
  useEffect(()=>{ load().catch(e=>setError(e.message)); },[]);
  async function review(id:number,decision:'confirm'|'reject') {
    if (!window.confirm(decision === 'confirm' ? 'Confirm you received the listed amount with this exact reference?' : 'Reject this payment reference?')) return;
    setBusy(true); setError('');
    try { await apiFetch('/api/admin/subscription-payments/' + id + '/review',{method:'POST',body:JSON.stringify({decision})}); await load(); }
    catch(e){setError((e as Error).message);} finally{setBusy(false);}
  }
  return <section className="col-span-full rounded-2xl border bg-white p-5">
    <h2 className="font-bold">Subscription payments awaiting verification</h2>
    {error && <p role="alert">{error}</p>}{!payments.length && !error && <p>No pending references.</p>}
    {payments.map(p=><div key={Number(p.id)} className="mt-3 flex flex-wrap items-center gap-3 border-t pt-2 text-sm">
      <span>{String(p.business)} · {String(p.invoice_number)} · {formatINR(Number(p.amount))} · UPI {String(p.reference_no)}</span>
      <button disabled={busy} onClick={()=>review(Number(p.id),'confirm')} className="rounded bg-teal-700 px-3 py-2 text-white">Confirm receipt</button>
      <button disabled={busy} onClick={()=>review(Number(p.id),'reject')} className="rounded border px-3 py-2">Reject</button>
    </div>)}
  </section>;
}
