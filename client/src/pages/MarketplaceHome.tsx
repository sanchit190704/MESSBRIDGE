import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, MapPin, Star, CheckCircle2, Heart, Scale, Navigation, Utensils, Shield } from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { apiFetch, formatINR } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { LoadingState, EmptyState, Modal, StatusBadge } from '../components/UI';

interface Listing {
  id: number;
  name: string;
  slug: string;
  category: string;
  description: string;
  locality: string;
  city: string;
  pin_code: string;
  verified_badge: boolean;
  is_accepting_customers: boolean;
  headline: string;
  highlights: string[];
  starting_price: number;
  meal_types: string[];
  dietary_tags: string[];
  service_timings: string;
  trial_available: boolean;
  trial_price: number;
  avg_rating: number;
  review_count: number;
  distance_km: number | null;
}

export function MarketplaceHome() {
  const { user } = useAuth();
  const [listings, setListings] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [locality, setLocality] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [mealType, setMealType] = useState('all');
  const [dietary, setDietary] = useState('all');
  const [maxPrice, setMaxPrice] = useState('');
  const [trialOnly, setTrialOnly] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState('relevance');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [favIds, setFavIds] = useState<Set<number>>(new Set());
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareData, setCompareData] = useState<Array<Record<string, unknown>>>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [plansPublic, setPlansPublic] = useState<Array<Record<string, unknown>>>([]);

  const fetchListings = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (locality) params.set('locality', locality);
      if (pinCode) params.set('pinCode', pinCode);
      if (mealType !== 'all') params.set('mealType', mealType);
      if (dietary !== 'all') params.set('dietary', dietary);
      if (maxPrice) params.set('maxPrice', maxPrice);
      if (trialOnly) params.set('trialOnly', 'true');
      if (verifiedOnly) params.set('verifiedOnly', 'true');
      params.set('sort', sort);
      if (coords) {
        params.set('lat', String(coords.lat));
        params.set('lng', String(coords.lng));
      }
      const res = await apiFetch<{ listings: Listing[] }>(`/api/marketplace/listings?${params.toString()}`);
      setListings(res.listings);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchListings();
  }, [mealType, dietary, trialOnly, verifiedOnly, sort, coords]);

  useEffect(() => {
    apiFetch<{ plans: Array<Record<string, unknown>> }>('/api/marketplace/plans-public')
      .then((d) => setPlansPublic(d.plans))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) {
      setFavIds(new Set());
      return;
    }
    apiFetch<{ favourites: Array<{ id: number }> }>('/api/marketplace/favourites')
      .then((d) => setFavIds(new Set(d.favourites.map((f) => f.id))))
      .catch(() => {});
  }, [user]);

  const toggleFav = async (bizId: number) => {
    if (!user) return;
    if (favIds.has(bizId)) {
      await apiFetch(`/api/marketplace/favourites/${bizId}`, { method: 'DELETE' });
      const next = new Set(favIds);
      next.delete(bizId);
      setFavIds(next);
    } else {
      await apiFetch(`/api/marketplace/favourites/${bizId}`, { method: 'POST' });
      setFavIds(new Set(favIds).add(bizId));
    }
  };

  const toggleCompare = (bizId: number) => {
    setCompareIds((prev) =>
      prev.includes(bizId) ? prev.filter((id) => id !== bizId) : prev.length < 3 ? [...prev, bizId] : prev
    );
  };

  const openCompare = async () => {
    const res = await apiFetch<{ comparison: Array<Record<string, unknown>> }>('/api/marketplace/compare', {
      method: 'POST',
      body: JSON.stringify({ businessIds: compareIds }),
    });
    setCompareData(res.comparison);
    setCompareOpen(true);
  };

  const requestLocation = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      setSort('distance');
    });
  };

  return (
    <PublicLayout>
      {/* Hero & Search */}
      <section className="bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-800 text-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:py-14">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">
              <MapPin className="h-3.5 w-3.5" /> Nagpur, Maharashtra • Verified Mess & Tiffin Marketplace
            </span>
            <h1 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">
              Find Hygienic Messes, Hostel Dining & Tiffin Services Near You
            </h1>
            <p className="mt-2 text-sm sm:text-base text-teal-100">
              Compare monthly meal plans in ₹ INR, check daily menus, book trial meals, and enquire directly with zero hidden fees.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchListings();
            }}
            className="mt-6 grid gap-2.5 rounded-2xl bg-white p-3 text-slate-900 shadow-lg sm:grid-cols-12"
          >
            <div className="sm:col-span-4 flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
              <Search className="h-4 w-4 text-slate-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search mess name, VNIT, hostel..."
                className="w-full text-sm outline-none"
              />
            </div>
            <div className="sm:col-span-3 flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
              <MapPin className="h-4 w-4 text-slate-400" />
              <input
                value={locality}
                onChange={(e) => setLocality(e.target.value)}
                placeholder="Locality (Dharampeth, Manish Nagar)"
                className="w-full text-sm outline-none"
              />
            </div>
            <div className="sm:col-span-2 rounded-xl border border-slate-200 px-3 py-2">
              <input
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value)}
                placeholder="PIN (440010)"
                className="w-full text-sm outline-none"
              />
            </div>
            <div className="sm:col-span-3 flex gap-2">
              <button
                type="submit"
                className="flex-1 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Search
              </button>
              <button
                type="button"
                onClick={requestLocation}
                title="Find nearby messes"
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-3 py-2 text-slate-700 hover:bg-slate-50"
              >
                <Navigation className="h-4 w-4" />
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Filters & Results */}
      <section className="mx-auto max-w-7xl px-4 py-6">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <select value={mealType} onChange={(e) => setMealType(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium">
            <option value="all">All Meals</option>
            <option value="breakfast">Breakfast</option>
            <option value="lunch">Lunch</option>
            <option value="snacks">Snacks</option>
            <option value="dinner">Dinner</option>
          </select>
          <select value={dietary} onChange={(e) => setDietary(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium">
            <option value="all">All Dietary</option>
            <option value="veg">Pure Veg</option>
            <option value="jain">Jain</option>
            <option value="egg">Egg</option>
            <option value="veg_nonveg">Veg & Non-Veg</option>
          </select>
          <input
            type="number"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            placeholder="Max ₹/mo"
            className="w-28 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
          />
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 px-2">
            <input type="checkbox" checked={trialOnly} onChange={(e) => setTrialOnly(e.target.checked)} /> Trial Available
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 px-2">
            <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} /> Verified Only
          </label>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-xs text-slate-500">Sort:</span>
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium">
              <option value="relevance">Relevance</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating">Top Rated</option>
              {coords && <option value="distance">Nearest First</option>}
            </select>
          </div>
        </div>

        {compareIds.length > 0 && (
          <div className="mt-4 flex items-center justify-between rounded-xl border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm">
            <span className="font-medium text-teal-900">
              {compareIds.length} mess(es) selected for comparison (max 3)
            </span>
            <div className="flex gap-2">
              <button onClick={() => setCompareIds([])} className="text-xs font-medium text-slate-600 hover:underline">
                Clear
              </button>
              <button onClick={openCompare} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white">
                <Scale className="h-3.5 w-3.5" /> Compare Plans
              </button>
            </div>
          </div>
        )}

        <div className="mt-6">
          {loading ? (
            <LoadingState message="Finding messes in Nagpur..." />
          ) : listings.length === 0 ? (
            <EmptyState
              title="No matching messes found"
              description="Try clearing locality/price filters or search across all of Nagpur."
            />
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {listings.map((item) => (
                <div key={item.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                          {item.category.replace('_', ' ')}
                        </span>
                        {item.verified_badge && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" /> Verified
                          </span>
                        )}
                      </div>
                      <h2 className="mt-2 text-lg font-bold text-slate-900">{item.name}</h2>
                      <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0" /> {item.locality}, {item.city} - {item.pin_code}
                        {item.distance_km !== null && <span className="font-semibold text-teal-700">({item.distance_km} km)</span>}
                      </p>
                    </div>
                    {user && (
                      <button
                        onClick={() => toggleFav(item.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                        aria-label="Save favourite"
                      >
                        <Heart className={`h-4 w-4 ${favIds.has(item.id) ? 'fill-rose-500 text-rose-500' : ''}`} />
                      </button>
                    )}
                  </div>

                  <p className="mt-3 text-sm text-slate-600 line-clamp-2">{item.headline || item.description}</p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {item.dietary_tags.map((d) => (
                      <span key={d} className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 uppercase">
                        {d.replace('_', '/')}
                      </span>
                    ))}
                    {item.meal_types.map((m) => (
                      <span key={m} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 capitalize">
                        {m}
                      </span>
                    ))}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                    <div>
                      <div className="text-[11px] text-slate-500">Plans starting at</div>
                      <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                        {formatINR(item.starting_price)}<span className="text-xs font-normal text-slate-500">/mo</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">
                        <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" /> {item.avg_rating || 'New'}
                        <span className="font-normal text-amber-700">({item.review_count})</span>
                      </div>
                      {item.trial_available && (
                        <div className="mt-1 text-[11px] font-semibold text-teal-700">
                          Trial: {formatINR(item.trial_price)}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center gap-2">
                    <Link
                      to={`/mess/${item.slug}`}
                      className="flex-1 rounded-xl bg-teal-700 px-3 py-2 text-center text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      View Plans & Menu
                    </Link>
                    <button
                      onClick={() => toggleCompare(item.id)}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                        compareIds.includes(item.id)
                          ? 'border-teal-600 bg-teal-50 text-teal-800'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {compareIds.includes(item.id) ? 'Selected' : 'Compare'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* For Mess Owners SaaS Pricing */}
      {plansPublic.length > 0 && (
        <section className="border-t border-slate-200 bg-white py-12">
          <div className="mx-auto max-w-7xl px-4">
            <div className="text-center max-w-2xl mx-auto">
              <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800">
                <Utensils className="h-3.5 w-3.5" /> For Mess, Hostel & Tiffin Owners
              </span>
              <h2 className="mt-2 text-2xl font-bold text-slate-900">Simple Software Plans + Pay-Only-On-Conversion Marketplace</h2>
              <p className="mt-1 text-sm text-slate-600">
                Manage billing, attendance, menus, inventory, and accounting in one place. Software subscription and verified marketplace acquisition fees are completely separate.
              </p>
            </div>

            <div className="mt-8 grid gap-5 md:grid-cols-3">
              {plansPublic.map((p) => (
                <div key={String(p.id)} className="flex flex-col rounded-2xl border border-slate-200 p-6">
                  <div className="text-lg font-bold text-slate-900">{String(p.name)}</div>
                  <p className="mt-1 text-xs text-slate-500">{String(p.description)}</p>
                  <div className="mt-4 text-3xl font-extrabold text-slate-900 tabular-nums">
                    {formatINR(Number(p.monthly_price))}<span className="text-sm font-normal text-slate-500">/month</span>
                  </div>
                  <div className="mt-1 text-xs text-teal-700 font-medium">
                    Up to {String(p.customer_limit)} customers • {String(p.staff_limit)} staff • {String(p.branch_limit)} branch(es)
                  </div>
                  <ul className="mt-4 flex-1 space-y-2 text-xs text-slate-600">
                    {(p.features as string[]).map((f, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-teal-600 shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Link
                    to="/register"
                    className="mt-6 rounded-xl bg-slate-900 px-4 py-2.5 text-center text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Start {String(p.trial_days)}-Day Free Trial
                  </Link>
                </div>
              ))}
            </div>

            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 flex items-start gap-2">
              <Shield className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" />
              <span>
                <strong>Transparent Acquisition Policy:</strong> Listing views and customer enquiries are free. A one-time ₹100 acquisition fee applies only when a verified new customer from the marketplace joins and pays (existing customers, duplicates, and cancelled joins are excluded).
              </span>
            </div>
          </div>
        </section>
      )}

      <Modal open={compareOpen} title="Compare Messes Side-by-Side" onClose={() => setCompareOpen(false)}>
        <div className="space-y-4">
          {compareData.map((b) => (
            <div key={String(b.id)} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold text-slate-900">{String(b.name)}</div>
                  <div className="text-xs text-slate-500">{String(b.locality)}, {String(b.city)}</div>
                </div>
                <StatusBadge status={b.is_accepting_customers ? 'active' : 'paused'} />
              </div>
              <div className="mt-2 text-xs text-slate-600">
                Starting: <strong>{formatINR(Number(b.starting_price))}</strong> • Timings: {String(b.service_timings)}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(b.plans as Array<Record<string, unknown>>).map((pl) => (
                  <span key={String(pl.id)} className="rounded bg-slate-100 px-2 py-1 text-[11px]">
                    {String(pl.name)}: <strong>{formatINR(Number(pl.price))}</strong>
                  </span>
                ))}
              </div>
              <Link to={`/mess/${String(b.slug)}`} className="mt-3 inline-block text-xs font-semibold text-teal-700 hover:underline">
                Open Full Profile →
              </Link>
            </div>
          ))}
        </div>
      </Modal>
    </PublicLayout>
  );
}
