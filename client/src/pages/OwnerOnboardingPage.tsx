import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, HelpCircle } from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { apiFetch, todayIST } from '../lib/api';
import { AlertBanner } from '../components/UI';

export function OwnerOnboardingPage() {
  const { activeBusiness, refreshAuth, setActiveBusinessId } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<number>(activeBusiness ? Math.max(2, activeBusiness.onboarding_step || 2) : 1);
  const [bizId, setBizId] = useState<number | null>(activeBusiness?.business_id ?? null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  // Step 1: Business Registration
  const [name, setName] = useState('');
  const [category, setCategory] = useState<'mess' | 'hostel_mess' | 'pg_mess' | 'tiffin' | 'canteen'>('mess');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [locality, setLocality] = useState('Dharampeth');
  const [pinCode, setPinCode] = useState('440010');
  const [description, setDescription] = useState('');
  const [planCode, setPlanCode] = useState('starter');
  const [acceptPolicy, setAcceptPolicy] = useState(true);

  // Step 2: Meal Plan
  const [planName, setPlanName] = useState('Monthly Veg Lunch + Dinner');
  const [planPrice, setPlanPrice] = useState('3000');
  const [deposit, setDeposit] = useState('500');

  // Step 3: Billing & Menu
  const [billingDay, setBillingDay] = useState('1');
  const [dueDays, setDueDays] = useState('5');
  const [menuItemsText, setMenuItemsText] = useState('Phulka Chapati, Dal Tadka, Jeera Rice, Paneer Sabzi');

  // Step 4: Verification doc & CSV import
  const [csvText, setCsvText] = useState('full_name,phone,dietary_preference\nSample Student,9823099999,veg');

  const createBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiFetch<{ id: number; message: string }>('/api/businesses/register', {
        method: 'POST',
        body: JSON.stringify({
          name,
          category,
          phone,
          email,
          address,
          locality,
          city: 'Nagpur',
          state: 'Maharashtra',
          pinCode,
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
      setStep(2);
    } catch (e) {
      setErr((e as Error).message);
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
    if (!bizId) return;
    setErr('');
    try {
      await apiFetch(`/api/businesses/${bizId}/settings`, {
        method: 'PUT',
        body: JSON.stringify({
          billingCycleDay: Number(billingDay),
          defaultDueDays: Number(dueDays),
          onboardingStep: 4,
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
      setMsg('Billing cycle and today’s lunch menu saved!');
      setStep(4);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const uploadVerificationDoc = async (file: File) => {
    if (!bizId) return;
    const fd = new FormData();
    fd.append('document', file);
    fd.append('docType', 'fssai_or_shop_act');
    try {
      await apiFetch(`/api/businesses/${bizId}/documents`, { method: 'POST', body: fd });
      setMsg('Verification document uploaded securely (accessible only to you and Super Admin).');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const importAndFinish = async () => {
    if (!bizId) return;
    setErr('');
    try {
      if (csvText.trim()) {
        await apiFetch(`/api/businesses/${bizId}/customers/import/csv`, {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        });
      }
      await apiFetch(`/api/businesses/${bizId}/settings`, {
        method: 'PUT',
        body: JSON.stringify({ onboardingCompleted: true, onboardingStep: 5 }),
      });
      await refreshAuth();
      navigate('/app');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <PublicLayout>
      <div className="mx-auto max-w-3xl px-4 py-8">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">Guided Business Setup Wizard</h1>
              <p className="text-xs text-slate-500">Step {step} of 4 — Launch your Nagpur mess software & marketplace profile</p>
            </div>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4].map((s) => (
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
                  <label className="block text-xs font-medium text-slate-700">Business Name *</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sai Krupa Mess" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Category *</label>
                  <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="mess">Mess</option>
                    <option value="hostel_mess">Hostel Food Service</option>
                    <option value="pg_mess">PG Mess</option>
                    <option value="tiffin">Tiffin Service</option>
                    <option value="canteen">Canteen</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Business Phone *</label>
                  <input required value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Business Email *</label>
                  <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Street Address *</label>
                  <input required value={address} onChange={(e) => setAddress(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Nagpur Locality *</label>
                  <input required value={locality} onChange={(e) => setLocality(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">PIN Code *</label>
                  <input required value={pinCode} onChange={(e) => setPinCode(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Choose SaaS Plan (14-day Trial)</label>
                <select value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                  <option value="starter">Starter — ₹299/month (up to 100 customers)</option>
                  <option value="business">Business — ₹799/month (Inventory, P&L, 10 staff)</option>
                  <option value="growth_multi">Multi-Branch Pro — ₹1,499/month (5 branches)</option>
                </select>
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={acceptPolicy} onChange={(e) => setAcceptPolicy(e.target.checked)} className="mt-0.5" />
                <span>I acknowledge the separate Marketplace Acquisition Fee Policy (₹100 one-time per verified new paying marketplace conversion; views & enquiries are free).</span>
              </label>
              <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">
                Save Business & Continue
              </button>
            </form>
          )}

          {step === 2 && (
            <form onSubmit={createFirstPlan} className="space-y-4">
              <h2 className="text-base font-bold text-slate-900">Add Your First Meal Plan</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700">Plan Name</label>
                  <input required value={planName} onChange={(e) => setPlanName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Monthly Price (₹)</label>
                  <input required type="number" value={planPrice} onChange={(e) => setPlanPrice(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Refundable Deposit (₹)</label>
                  <input required type="number" value={deposit} onChange={(e) => setDeposit(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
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
                  <label className="block text-xs font-medium text-slate-700">Monthly Billing Day (1-28)</label>
                  <input type="number" min={1} max={28} value={billingDay} onChange={(e) => setBillingDay(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Invoice Due Days</label>
                  <input type="number" min={1} max={30} value={dueDays} onChange={(e) => setDueDays(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Today’s Lunch Menu Items (comma-separated)</label>
                <input value={menuItemsText} onChange={(e) => setMenuItemsText(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              </div>
              <button type="submit" className="w-full rounded-xl bg-teal-700 py-2.5 text-sm font-semibold text-white">Save & Continue</button>
            </form>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-slate-900">Upload Verification Document & Import Customers</h2>
              <div>
                <label className="block text-xs font-medium text-slate-700">FSSAI / Shop Act Document (Private — visible only to Super Admin)</label>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp"
                  onChange={(e) => e.target.files?.[0] && uploadVerificationDoc(e.target.files[0])}
                  className="mt-1 block w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Quick CSV Customer Import (optional)</label>
                <textarea rows={4} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 p-3 font-mono text-xs" />
              </div>
              <button onClick={importAndFinish} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 py-2.5 text-sm font-semibold text-white">
                <CheckCircle2 className="h-4 w-4" /> Finish Setup & Open Owner Dashboard
              </button>
            </div>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}
