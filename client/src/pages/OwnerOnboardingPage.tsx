import { LocationFields, type Address } from '../components/LocationFields';
import React, { useState } from 'react';
import { packQuery } from '../components/PackCheckout';
import { Navigate, useSearchParams, useNavigate } from 'react-router-dom';
import { HelpCircle } from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, todayIST } from '../lib/api';
import { AlertBanner } from '../components/UI';

export function OwnerOnboardingPage() {
  const { activeBusiness, refreshAuth, setActiveBusinessId } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const checkoutQuery = packQuery(params);
  const [step, setStep] = useState<number>(activeBusiness ? Math.min(4, Math.max(2, activeBusiness.onboarding_step || 2)) : 1);
  const [bizId, setBizId] = useState<number | null>(activeBusiness?.business_id ?? null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Step 1: Business Registration
  const [working, setWorking] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<'mess' | 'hostel_mess' | 'pg_mess' | 'tiffin' | 'canteen'>('mess');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState<Address>({ address: '', locality: '', city: 'Nagpur', state: 'Maharashtra', pinCode: '', latitude: null, longitude: null });
  const [description, setDescription] = useState('');
  const [planCode, setPlanCode] = useState(checkoutQuery ? params.get('plan')! : 'business');
  const [acceptPolicy, setAcceptPolicy] = useState(false);

  // Step 2: Meal Plan
  const [planName, setPlanName] = useState('Monthly Veg Lunch + Dinner');
  const [planPrice, setPlanPrice] = useState('3000');
  const [deposit, setDeposit] = useState('500');

  // Step 3: Billing & Menu
  const [billingDay, setBillingDay] = useState('1');
  const [dueDays, setDueDays] = useState('5');
  const [menuItemsText, setMenuItemsText] = useState('Phulka Chapati, Dal Tadka, Jeera Rice, Paneer Sabzi');


  const createBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (working) return;
    setWorking(true);
    setErr('');
    try {
      const res = await apiFetch<{ id: number; message: string }>('/api/businesses/register', {
        method: 'POST',
        body: JSON.stringify({
          name,
          category,
          phone,
          email,
          ...location,
          description,
          planCode,
          acceptTerms: true,
          acceptAcquisitionPolicy: acceptPolicy,
        }),
      });
      setBizId(res.id);
      setActiveBusinessId(res.id);
      await refreshAuth();
      setMsg(res.message);
      if (checkoutQuery) navigate('/checkout' + checkoutQuery, {replace:true});
      else setStep(2);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setWorking(false);
    }
  };

  const createFirstPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/meal-plans`, {
        method: 'POST',
        body: JSON.stringify({
          name: planName,
          planType: 'monthly',
          durationDays: 30,
          mealsIncluded: ['lunch', 'dinner'],
          dietaryType: 'veg',
          price: Number(planPrice),
          depositAmount: Number(deposit),
          allowProration: true,
        }),
      });
      setMsg('First meal plan created!');
      setStep(3);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const saveBillingAndMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bizId || working) return;
    setWorking(true);
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/settings`, {
        method: 'PUT',
        body: JSON.stringify({
          billingCycleDay: Number(billingDay),
          defaultDueDays: Number(dueDays),
        }),
      });
      const items = menuItemsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name, description: '', dietary: 'veg' as const, allergens: [] }));
      if (items.length > 0) {
        await apiFetch(`/api/businesses/${bizId}/menus`, {
          method: 'POST',
          body: JSON.stringify({
            menuDate: todayIST(),
            mealSlot: 'lunch',
            items,
            isPublished: true,
            publicVisible: true,
          }),
        });
      }
      await finishSetup();
    } catch (e) {
      setErr((e as Error).message);
    } finally { setWorking(false); }
  };

  const finishSetup = async () => {
    if (!bizId) return;
    await apiFetch(`/api/businesses/${bizId}/settings`, {
      method: 'PUT', body: JSON.stringify({ onboardingCompleted: true, onboardingStep: 5 }),
    });
    await refreshAuth();
    navigate('/app', { replace: true });
  };

  if (activeBusiness?.onboarding_completed) return <Navigate to="/app" replace />;

  return (
    <PublicLayout>
      <div className="mx-auto max-w-3xl px-4 py-8">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">Guided Business Setup Wizard</h1>
              <p className="text-xs text-slate-500">Step {Math.min(step, 3)} of 3</p>
            </div>
            <div className="flex gap-1.5">
              {[1, 2, 3].map((s) => (
                <span key={s} className={`h-2.5 w-8 rounded-full ${step >= s ? 'bg-teal-600' : 'bg-slate-200'}`} />
              ))}
            </div>
          </div>

          <div className="mt-4">
            <AlertBanner type="error" message={err} onClose={() => setErr('')} />
            <AlertBanner type="success" message={msg} onClose={() => setMsg('')} />
          </div>

          {step === 1 && (
            <form onSubmit={createBusiness} className="space-y-4">
              <div className="rounded-xl bg-teal-50 p-3 text-xs text-teal-900 flex items-start gap-2">
                <HelpCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>Your business starts with a 14-day free trial. Super Admin verifies new listings before public marketplace display.</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="owneronboarding-field-1" className="block text-xs font-medium text-slate-700">Business Name *</label>
                  <input id="owneronboarding-field-1" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sai Krupa Mess" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="owneronboarding-field-2" className="block text-xs font-medium text-slate-700">Category *</label>
                  <select id="owneronboarding-field-2" value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="mess">Mess</option>
                    <option value="hostel_mess">Hostel Food Service</option>
                    <option value="pg_mess">PG Mess</option>
                    <option value="tiffin">Tiffin Service</option>
                    <option value="canteen">Canteen</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="owneronboarding-field-3" className="block text-xs font-medium text-slate-700">Business Phone *</label>
                  <input id="owneronboarding-field-3" required value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="owneronboarding-field-4" className="block text-xs font-medium text-slate-700">Business Email *</label>
                  <input id="owneronboarding-field-4" required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div className="sm:col-span-2"><LocationFields value={location} onChange={setLocation} /></div>
              </div>
              <div>
                <label htmlFor="owneronboarding-field-5" className="block text-xs font-medium text-slate-700">Description</label>
                <textarea id="owneronboarding-field-5" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <div>
                <label htmlFor="owneronboarding-field-6" className="block text-xs font-medium text-slate-700">Choose SaaS Plan (14-day Trial)</label>
                <select disabled={Boolean(checkoutQuery)} id="owneronboarding-field-6" value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                  <option value="business">Business — ₹799/month (150 customers)</option>
                  <option value="growth_multi">Multi-Branch Pro — ₹1,499/month (350 customers, 5 branches)</option>
                </select>
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" required checked={acceptPolicy} onChange={(e) => setAcceptPolicy(e.target.checked)} className="mt-0.5" />
                <span>I acknowledge the separate Marketplace Acquisition Fee Policy (₹100 one-time per verified new paying marketplace conversion; views & enquiries are free).</span>
              </label>
              <button type="submit" disabled={working} className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                Save Business & Continue
              </button>
            </form>
          )}

          {step === 2 && (
            <form onSubmit={createFirstPlan} className="space-y-4">
              <h2 className="text-base font-bold text-slate-900">Add Your First Meal Plan</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <label htmlFor="owneronboarding-field-7" className="block text-xs font-medium text-slate-700">Plan Name</label>
                  <input id="owneronboarding-field-7" required value={planName} onChange={(e) => setPlanName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="owneronboarding-field-8" className="block text-xs font-medium text-slate-700">Monthly Price (₹)</label>
                  <input id="owneronboarding-field-8" required type="number" value={planPrice} onChange={(e) => setPlanPrice(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="owneronboarding-field-9" className="block text-xs font-medium text-slate-700">Refundable Deposit (₹)</label>
                  <input id="owneronboarding-field-9" required type="number" value={deposit} onChange={(e) => setDeposit(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setStep(3)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm">Skip</button>
                <button type="submit" className="flex-1 rounded-xl bg-teal-700 py-2 text-sm font-semibold text-white">Create Plan & Next</button>
              </div>
            </form>
          )}

          {step === 3 && (
            <form onSubmit={saveBillingAndMenu} className="space-y-4">
              <h2 className="text-base font-bold text-slate-900">Configure Billing Cycle & First Menu</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="owneronboarding-field-10" className="block text-xs font-medium text-slate-700">Monthly Billing Day (1-28)</label>
                  <input id="owneronboarding-field-10" type="number" min={1} max={28} value={billingDay} onChange={(e) => setBillingDay(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label htmlFor="owneronboarding-field-11" className="block text-xs font-medium text-slate-700">Invoice Due Days</label>
                  <input id="owneronboarding-field-11" type="number" min={1} max={30} value={dueDays} onChange={(e) => setDueDays(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label htmlFor="owneronboarding-field-12" className="block text-xs font-medium text-slate-700">Today’s Lunch Menu Items (comma-separated)</label>
                <input id="owneronboarding-field-12" value={menuItemsText} onChange={(e) => setMenuItemsText(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white" disabled={working}>Finish setup & open dashboard</button>
            </form>
          )}

          {step === 4 && (
            <button type="button" disabled={working} className="rounded-xl bg-teal-700 px-4 py-2 text-white" onClick={async () => {
              setWorking(true); setErr('');
              try { await finishSetup(); } catch (error) { setErr((error as Error).message); }
              finally { setWorking(false); }
            }}>Open owner dashboard</button>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}
