import React, { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { PublicLayout } from './Layout';
import { SubscriptionPayment } from './SubscriptionPayment';
import { useAuth } from '../context/AuthContext';
import { apiFetch, formatINR } from '../lib/api';

export function packQuery(params: URLSearchParams) {
  const plan = params.get('plan');
  const cycle = params.get('cycle');
  return plan && /^[a-zA-Z0-9_-]{1,64}$/.test(plan) && (cycle === 'annual' || cycle === 'monthly')
    ? '?' + new URLSearchParams({ plan, cycle }).toString() : '';
}

type Plan = { code:string; name:string; annual_price:number; monthly_price:number };
export function PackCheckout() {
  const [params] = useSearchParams();
  const query = packQuery(params);
  const { user, loading, activeBusiness, hasPermission, refreshAuth } = useAuth();
  const [plan,setPlan] = useState<Plan>();
  const [invoice,setInvoice] = useState<Record<string,unknown>>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [done,setDone] = useState(false);
  const code = params.get('plan'), cycle = params.get('cycle');
  useEffect(()=>{
    let current = true;
    apiFetch<{plans:Plan[]}>('/api/marketplace/plans-public').then(({plans})=>{
      if (!current) return;
      const choice = plans.find(p=>p.code===code);
      setPlan(choice);
      if (!choice) setError('This pack is no longer available.');
    }).catch(e=>{if(current)setError(e.message)});
    return ()=>{current=false};
  },[code]);
  if (!query) return <Navigate to="/#pricing" replace />;
  if (loading) return <PublicLayout>Checking your session…</PublicLayout>;
  if (!user) return <Navigate to={'/login'+query} replace />;
  const businessId=activeBusiness?.business_id;
  const owner=user.role==='owner' || user.role==='super_admin' || (user.role==='staff' && hasPermission('settings.manage'));
  async function startPayment() {
    if (busy || !businessId) return;
    setBusy(true); setError('');
    try {
      const result=await apiFetch<{invoice:Record<string,unknown>}>('/api/businesses/'+businessId+'/saas-subscription/change',{
        method:'POST',body:JSON.stringify({planCode:code,billingCycle:cycle})
      });
      setInvoice(result.invoice); await refreshAuth();
    } catch(e){setError((e as Error).message)} finally{setBusy(false)}
  }
  return <PublicLayout><section className="mx-auto my-10 max-w-lg space-y-4 rounded-2xl border bg-white p-6">
    <h1 className="text-2xl font-bold">Subscription checkout</h1>
    {plan && <p>{plan.name} · {cycle === 'annual' ? 'Annual' : 'Monthly'} · <strong>{formatINR(cycle==='annual'?plan.annual_price:plan.monthly_price)}</strong></p>}
    {error && <p role="alert">{error}</p>}
    {!owner ? <p>Sign in with a mess owner account to pay for this pack. <Link className="underline" to={'/login'+query}>Sign in</Link></p>
     : !businessId ? <><p>Add your business details so the invoice can be issued in its name.</p><Link className="font-semibold text-teal-800" to={'/onboarding'+query}>Add business details</Link></>
     : done ? <p>Payment reference submitted for verification. <Link to="/app/subscription" className="underline">View invoice</Link></p>
     : invoice ? <SubscriptionPayment expanded invoice={invoice} payments={[]} bizId={businessId} reload={()=>setDone(true)} />
     : plan && <><p>Invoice for {activeBusiness?.business_name}</p><button className="rounded-xl bg-teal-700 px-4 py-2 text-white" disabled={busy} onClick={startPayment}>Continue to UPI payment</button></>}
  </section></PublicLayout>;
}
