import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Check, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiFetch, formatINR } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { magnetic } from './FoodMotion';

interface Plan {
  id: number;
  name: string;
  description: string;
  monthly_price: number;
  annual_price: number;
  trial_days: number;
  customer_limit: number;
  features: string[];
}
interface Policy {
  activeModel: string;
  oneTimeFeeInr: number;
  monthlyActivePerCustomerInr: number;
}

export function useOwnerDestination() {
  const { user } = useAuth();
  return user?.role === 'owner' || user?.role === 'super_admin' ? '/onboarding' : '/register';
}

export function SoftwarePricing() {
  const [data, setData] = useState<{ plans: Plan[]; acquisitionPolicy: Policy | null }>();
  const [yearly, setYearly] = useState(false);
  const [error, setError] = useState(false);
  const ownerDestination = useOwnerDestination();
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<NonNullable<typeof data>>('/api/marketplace/plans-public', { signal: controller.signal }).then(setData)
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);
  const annualAvailable = Boolean(data?.plans.length && data.plans.every((plan) => plan.annual_price > 0));
  const annual = yearly && annualAvailable;
  const policy = data?.acquisitionPolicy;
  return <section id="pricing" className="food-shell food-section">
    <div className="food-section-heading pricing-heading">
      <div><p className="food-kicker">Software pricing</p><h2>A plan for every kitchen.</h2>
        <p>Manage customers, fees and daily service from one place.</p></div>
      {annualAvailable && <div className="food-segment" aria-label="Billing period">
        <button type="button" aria-pressed={!annual} onClick={() => setYearly(false)}>Monthly</button>
        <button type="button" aria-pressed={annual} onClick={() => setYearly(true)}>Annual</button>
      </div>}
    </div>
    {!data && <p role="status">{error ? 'Pricing is temporarily unavailable.' : 'Loading software plans…'}</p>}
    <div className="food-grid">
      {data?.plans.map((plan) => <article className="food-price" key={plan.id}>
        <h3>{plan.name}</h3><p>{plan.description}</p>
        <div className="price-number" key={String(annual)}>{formatINR(annual ? plan.annual_price : plan.monthly_price)} <small>/ {annual ? 'year' : 'month'}</small></div>
        <ul>{plan.features.map((feature) => <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>)}</ul>
        <Link to={ownerDestination} className="food-button food-button--dark" {...magnetic}>{plan.trial_days > 0 ? `Start ${plan.trial_days}-day free trial` : 'Get Started'} <ArrowUpRight size={17} /></Link>
      </article>)}
    </div>
    {policy && <div className="food-policy"><ShieldCheck aria-hidden="true" />
      <div><strong>Marketplace acquisition fees</strong><p>Listing views and unconverted enquiries are free. {policy.activeModel === 'monthly_active_20'
        ? `${formatINR(policy.monthlyActivePerCustomerInr)} per qualifying active customer per month.`
        : `A one-time ${formatINR(policy.oneTimeFeeInr)} fee applies when a qualifying new marketplace customer joins and pays.`} Software subscriptions are billed separately.</p></div>
    </div>}
  </section>;
}
