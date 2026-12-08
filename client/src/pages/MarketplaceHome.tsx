import React, { useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Search, MapPin, Star, CheckCircle2, Heart, Scale, Navigation, Grid2X2, List, ArrowUpRight } from 'lucide-react';
import { PublicLayout } from '../components/Layout';
import { apiFetch, formatINR } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { AlertBanner, EmptyState, Modal, StatusBadge } from '../components/UI';
import { magnetic, pointerDepth, resetDepth, SkeletonCards } from '../components/FoodMotion';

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
  starting_price: number;
  meal_types: string[];
  dietary_tags: string[];
  trial_available: boolean;
  trial_price: number;
  avg_rating: number;
  review_count: number;
  distance_km: number | null;
  photos: string[];
}

const categories = [['all','All kitchens'], ['mess','Messes'], ['tiffin','Tiffin services'], ['hostel_mess','Hostel messes'], ['pg_mess','PG dining'], ['canteen','Canteens']];
const initialSearch = { q: '', locality: '', pinCode: '' };

function ListingPhoto({ item }: { item: Listing }) {
  const [failed, setFailed] = useState(false);
  const source = failed ? '' : item.photos?.[0];
  return <Link className="food-card-media" to={`/mess/${item.slug}`} aria-label={`View ${item.name}${source ? '' : ' · Illustrative photo'}`}>
    <img src={source || '/food/thali-small.webp'} width="520" height="347" loading="lazy" decoding="async"
      alt={source ? `Photo from ${item.name}` : ''} onError={source ? () => setFailed(true) : undefined} />
    {!source && <small>Illustrative photo</small>}
  </Link>;
}

export function MarketplaceHome() {
  const { user } = useAuth();
  const [listings, setListings] = useState<Listing[]>([]);
  const [knownLocalities, setKnownLocalities] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [listingError, setListingError] = useState('');
  const [draft, setDraft] = useState(initialSearch);
  const [query, setQuery] = useState(initialSearch);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [mealType, setMealType] = useState('all');
  const [dietary, setDietary] = useState('all');
  const [category, setCategory] = useState('all');
  const [maxPrice, setMaxPrice] = useState('');
  const [trialOnly, setTrialOnly] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState('relevance');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [refresh, setRefresh] = useState(0);
  const [favIds, setFavIds] = useState<Set<number>>(new Set());
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareData, setCompareData] = useState<Array<Record<string, unknown>>>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setListingError('');
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value.trim()));
      Object.entries({ mealType, dietary, category, maxPrice, sort, trialOnly: String(trialOnly), verifiedOnly: String(verifiedOnly) })
        .forEach(([key, value]) => { if (value) params.set(key, value); });
      if (coords) { params.set('lat', String(coords.lat)); params.set('lng', String(coords.lng)); }
      try {
        const data = await apiFetch<{ listings: Listing[] }>(`/api/marketplace/listings?${params}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setListings(data.listings);
        setKnownLocalities((current) => [...new Set([...current, ...data.listings.map(({ locality }) => locality)])].sort());
      } catch (error) {
        if (controller.signal.aborted) return;
        setListings([]);
        setListingError((error as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, maxPrice ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, mealType, dietary, category, maxPrice, sort, trialOnly, verifiedOnly, coords, refresh]);

  useEffect(() => {
    const focus = () => setRefresh((value) => value + 1);
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, []);

  useEffect(() => {
    setFavIds(new Set());
    if (!user) return;
    const controller = new AbortController();
    apiFetch<{ favourites: Array<{ id: number }> }>('/api/marketplace/favourites', { signal: controller.signal })
      .then(({ favourites }) => { if (!controller.signal.aborted) setFavIds(new Set(favourites.map(({ id }) => id))); })
      .catch(() => {});
    return () => controller.abort();
  }, [user]);

  const toggleFav = async (bizId: number) => {
    const saved = favIds.has(bizId);
    try {
      await apiFetch(`/api/marketplace/favourites/${bizId}`, { method: saved ? 'DELETE' : 'POST' });
      setFavIds((current) => {
        const next = new Set(current);
        if (saved) next.delete(bizId);
        else next.add(bizId);
        return next;
      });
    } catch (error) { setListingError((error as Error).message); }
  };

  const toggleCompare = (id: number) => setCompareIds((current) =>
    current.includes(id) ? current.filter((value) => value !== id) : current.length < 3 ? [...current, id] : current);

  const openCompare = async () => {
    try {
      const data = await apiFetch<{ comparison: Array<Record<string, unknown>> }>('/api/marketplace/compare', {
        method: 'POST', body: JSON.stringify({ businessIds: compareIds }),
      });
      setCompareData(data.comparison);
      setCompareOpen(true);
    } catch (error) { setListingError((error as Error).message); }
  };

  const requestLocation = () => {
    if (!navigator.geolocation) { setListingError('Location is unavailable. Search by locality or PIN code.'); return; }
    navigator.geolocation.getCurrentPosition(({ coords: position }) => {
      setQuery({ ...draft });
      setCoords({ lat: position.latitude, lng: position.longitude });
      setSort('distance');
    }, () => setListingError('Location could not be accessed. Search by locality or PIN code.'), { timeout: 8000 });
  };

  const suggestions = knownLocalities.filter((name) => name.toLowerCase().includes(draft.locality.trim().toLowerCase())).slice(0, 6);
  const clear = () => {
    setDraft(initialSearch); setQuery(initialSearch); setMealType('all'); setDietary('all'); setCategory('all');
    setMaxPrice(''); setTrialOnly(false); setVerifiedOnly(false); setSort('relevance'); setCoords(null);
  };

  return (<PublicLayout>
    <section className="food-discover-banner">
      <div className="food-shell">
        <p className="food-kicker"><MapPin className="mr-1 inline" size={15} /> Nagpur, Maharashtra</p>
        <h1>Find your next favourite meal.</h1>
        <p>Explore Nagpur’s messes, tiffins and hostel kitchens. Compare plans and book direct.</p>
        <form className="food-search" onSubmit={(event) => { event.preventDefault(); setSuggestOpen(false); setQuery({ ...draft }); }}>
          <label><Search size={18} /><input aria-label="Search by mess name" placeholder="Mess name or keyword" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} /></label>
          <div className="search-part" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSuggestOpen(false); }}>
            <MapPin size={18} /><input aria-label="Locality" placeholder="Locality" value={draft.locality}
              onFocus={() => setSuggestOpen(true)} onChange={(e) => { setDraft({ ...draft, locality: e.target.value }); setSuggestOpen(true); }}
              onKeyDown={(e) => { if (e.key === 'Escape') setSuggestOpen(false); }} />
            {suggestOpen && suggestions.length > 0 && <ul className="search-options" aria-label="Suggested localities">
              {suggestions.map((name) => <li key={name}><button type="button" onClick={() => {
                const selected = { ...draft, locality: name }; setDraft(selected); setQuery(selected); setSuggestOpen(false);
              }}>{name}</button></li>)}
            </ul>}
          </div>
          <label><input aria-label="PIN code" placeholder="PIN code" inputMode="numeric" maxLength={6} value={draft.pinCode}
            onChange={(e) => setDraft({ ...draft, pinCode: e.target.value.replace(/[^0-9]/g, '') })} /></label>
          <div className="food-search-buttons flex gap-1.5">
            <button type="submit" className="food-button food-button--dark"><Search size={16} /> Search</button>
            <button type="button" className="food-icon-button" onClick={requestLocation} aria-label="Find nearby messes"><Navigation size={19} /></button>
          </div>
        </form>
      </div>
    </section>
    <section className="food-shell food-results">
      <AlertBanner type="error" message={listingError} onClose={() => setListingError('')} />
      <div className="food-filters">
        <div className="food-filter-chips" aria-label="Kitchen type">
          {categories.map(([key, label]) => <button type="button" key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>{label}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select aria-label="Meal type" value={mealType} onChange={(e) => setMealType(e.target.value)}>
            <option value="all">All meals</option><option value="breakfast">Breakfast</option><option value="lunch">Lunch</option><option value="snacks">Snacks</option><option value="dinner">Dinner</option>
          </select>
          <select aria-label="Dietary preference" value={dietary} onChange={(e) => setDietary(e.target.value)}>
            <option value="all">All diets</option><option value="veg">Pure veg</option><option value="jain">Jain</option><option value="egg">Egg</option><option value="veg_nonveg">Veg & non-veg</option>
          </select>
          <input type="number" min={0} step={100} aria-label="Maximum monthly price in rupees" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="Max ₹/mo" className="w-28" />
          <label className="inline-flex min-h-10 items-center gap-1.5 px-1"><input type="checkbox" checked={trialOnly} onChange={(e) => setTrialOnly(e.target.checked)} /> Trial available</label>
          <label className="inline-flex min-h-10 items-center gap-1.5 px-1"><input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} /> Verified only</label>
          <select aria-label="Sort results" value={sort} onChange={(e) => setSort(e.target.value)} className="sm:ml-auto">
            <option value="relevance">Relevance</option><option value="price_asc">Lowest price</option><option value="price_desc">Highest price</option>
            <option value="rating">Top rated</option>{coords && <option value="distance">Nearest first</option>}
          </select>
        </div>
      </div>
      <div className="my-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold" aria-live="polite">{loading ? 'Finding messes…' : `${listings.length} ${listings.length === 1 ? 'mess' : 'messes'} found`}</h2>
        <div className="food-segment" aria-label="Result layout">
          <button type="button" aria-pressed={view === 'grid'} aria-label="Grid" onClick={() => setView('grid')}><Grid2X2 size={16} /></button>
          <button type="button" aria-pressed={view === 'list'} aria-label="List" onClick={() => setView('list')}><List size={16} /></button>
        </div>
      </div>
      {compareIds.length > 0 && <div className="food-policy mb-4 flex flex-wrap items-center">
        <span>{compareIds.length} of 3 messes selected</span><button className="underline" onClick={() => setCompareIds([])}>Clear</button>
        <button className="food-button food-button--dark" onClick={openCompare}><Scale size={16} /> Compare Plans</button>
      </div>}
      {loading ? <SkeletonCards /> : listings.length === 0 ? <EmptyState title="No matching messes" description="Try another locality or clear the filters."
        action={<button type="button" onClick={clear} className="food-button food-button--light">Clear filters</button>} /> :
        <div key={view} className={`food-grid${view === 'list' ? ' food-grid--list' : ''}`}>
          {listings.map((item, index) => <article key={item.id} className="food-card" style={{ '--card-order': Math.min(index, 8) } as CSSProperties} onPointerMove={pointerDepth} onPointerLeave={resetDepth}>
            <ListingPhoto item={item} />
            <div className="food-card-body">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap gap-1 text-xs font-medium capitalize text-stone-600">
                    <span>{item.category.replaceAll('_', ' ')}</span>
                    {item.verified_badge && <span className="inline-flex items-center gap-0.5 text-green-800"><CheckCircle2 size={14} /> Verified</span>}
                  </div>
                  <h3 className="food-card-title"><Link to={`/mess/${item.slug}`}>{item.name}</Link></h3>
                  <p className="mt-1 flex items-center gap-1 text-xs text-stone-600"><MapPin size={14} className="shrink-0" /> {item.locality}, {item.city}
                    {item.distance_km != null && ` · ${item.distance_km} km`}</p>
                </div>
                {user && <button type="button" className="food-icon-button" aria-label={`Favourite ${item.name}`} aria-pressed={favIds.has(item.id)}
                  onClick={() => toggleFav(item.id)}><Heart size={19} fill={favIds.has(item.id) ? 'currentColor' : 'none'} /></button>}
              </div>
              <p className="my-2 line-clamp-2 text-sm text-stone-700">{item.headline || item.description}</p>
              <p className="flex flex-wrap gap-1 text-xs capitalize text-stone-700">
                {[...item.dietary_tags, ...item.meal_types].map((tag) => <span key={tag} className="rounded bg-orange-50 px-1.5 py-1">{tag.replaceAll('_', ' ')}</span>)}
              </p>
              <div className="mt-3 mb-1 flex items-center justify-between border-t border-orange-100 pt-2 text-sm">
                <div>{item.starting_price > 0 ? <>From <strong>{formatINR(item.starting_price)}</strong></> : 'View prices'}
                  {item.trial_available && <small className="ml-1 text-stone-600">Trial {formatINR(item.trial_price)}</small>}</div>
                <span className="flex items-center gap-0.5"><Star size={14} className="fill-amber-500 text-amber-700" /> {item.avg_rating || 'New'} ({item.review_count})</span>
              </div>
              <div className="food-card-actions">
                <Link to={`/mess/${item.slug}#meal-plans`} className="food-button food-button--dark" {...magnetic}>{item.is_accepting_customers ? 'Book Plan' : 'View Plans'} <ArrowUpRight size={13} /></Link>
                <Link to={`/mess/${item.slug}#mess-enquiry`} className="food-button food-button--light" {...magnetic}>Send Enquiry</Link>
                <button type="button" aria-pressed={compareIds.includes(item.id)} disabled={compareIds.length === 3 && !compareIds.includes(item.id)}
                  onClick={() => toggleCompare(item.id)} className="food-button food-button--light">{compareIds.includes(item.id) ? 'Selected' : 'Compare'}</button>
              </div>
            </div>
          </article>)}
        </div>}
    </section>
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
