import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

export interface Address {
  address: string;
  locality: string;
  city: string;
  state: string;
  pinCode: string;
  latitude: number | null;
  longitude: number | null;
}
type Suggestion = Address & { label: string };
const fields = [['city', 'City'], ['locality', 'Locality'], ['address', 'Street address'], ['state', 'State'], ['pinCode', 'PIN code']] as const;

export function LocationFields({ value, onChange }: { value: Address; onChange: (address: Address) => void }) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    setSuggestions([]);
    if (!open || value.locality.trim().length < 3) return;
    const controller = new AbortController();
    setStatus('Searching for addresses…');
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: value.locality, city: value.city });
        const result = await apiFetch<{ locations: Suggestion[] }>(`/api/geocoding?${params}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setSuggestions(result.locations);
        setStatus(result.locations.length ? '' : 'No suggestions found. Enter the address manually.');
      } catch (error) {
        if (!controller.signal.aborted) setStatus((error as Error).message);
      }
    }, 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, value.locality, value.city]);

  const select = ({ label: _label, ...location }: Suggestion) => {
    onChange({ ...location, address: location.address || value.address, locality: location.locality || value.locality,
      city: location.city || value.city, state: location.state || value.state,
      pinCode: /^[0-9]{6}$/.test(location.pinCode) ? location.pinCode : value.pinCode });
    setOpen(false);
    setStatus('');
  };

  const currentLocation = () => {
    setOpen(false);
    if (!navigator.geolocation) { setStatus('Geolocation is unavailable. Enter the address manually.'); return; }
    setLocating(true);
    setStatus('Finding your location…');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const { locations } = await apiFetch<{ locations: Suggestion[] }>(`/api/geocoding/reverse?lat=${coords.latitude}&lon=${coords.longitude}`);
        if (locations[0]) select({ ...locations[0], latitude: coords.latitude, longitude: coords.longitude });
        else setStatus('No address was found. Enter the address manually.');
      } catch (error) {
        setStatus((error as Error).message);
      } finally {
        setLocating(false);
      }
    }, () => { setLocating(false); setStatus('Location could not be accessed. Enter the address manually.'); }, { timeout: 10000 });
  };

  return <fieldset className="grid gap-3 sm:grid-cols-2" disabled={locating}>
    <legend className="mb-2 text-xs font-bold text-slate-700">Mess location</legend>
    {fields.map(([field, title]) => <div key={field} className="relative" onBlur={(e) => {
      if (field === 'locality' && !e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setStatus(''); }
    }}>
      <label className="block text-xs font-medium text-slate-700">{title}
        <input required value={value[field]} minLength={field === 'address' ? 5 : 2} autoComplete="off"
          pattern={field === 'pinCode' ? '[0-9]{6}' : undefined} inputMode={field === 'pinCode' ? 'numeric' : undefined}
          onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setStatus(''); } }}
          onChange={(e) => {
            onChange({ ...value, [field]: e.target.value, latitude: null, longitude: null });
            setOpen(field === 'locality');
            setStatus('');
          }} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
      </label>
      {field === 'locality' && open && suggestions.length > 0 && <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border bg-white shadow">
        {suggestions.map((location) => <li key={`${location.label}-${location.latitude}-${location.longitude}`}>
          <button type="button" onClick={() => select(location)} className="w-full px-3 py-2 text-left text-sm hover:bg-teal-50 focus:bg-teal-50">{location.label}</button>
        </li>)}
        <li className="px-3 py-1 text-xs text-slate-500">Address data by Geoapify</li>
      </ul>}
    </div>)}
    <button type="button" onClick={currentLocation} className="self-end rounded-xl border px-3 py-2 text-sm text-teal-800">Use Current Location</button>
    <p role="status" className="text-xs text-slate-600 sm:col-span-2">{status}</p>
  </fieldset>;
}
