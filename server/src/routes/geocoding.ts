import { Router } from 'express';
import { z } from 'zod';
import { rateLimit, requireAuth, requireRole } from '../middleware/auth.js';

export const geocodingRouter = Router();
geocodingRouter.use(requireAuth, requireRole('owner', 'super_admin'), rateLimit(60_000, 30, 'geocoding'));

const coords = z.object({ lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180) });
const search = z.object({ q: z.string().trim().min(3).max(120), city: z.string().trim().max(80).default('') });
let day = '';
let requests = 0;
let lastRequest = 0;

geocodingRouter.get(['/', '/reverse'], async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const key = process.env.GEOAPIFY_API_KEY;
  if (!key) {
    res.status(503).json({ error: 'Address lookup is unavailable. Enter your address manually.' });
    return;
  }
  const reverse = req.path === '/reverse';
  const params = new URLSearchParams({ apiKey: key, format: 'json', lang: 'en', limit: reverse ? '1' : '6' });
  const input = (reverse ? coords : search).safeParse(req.query);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a valid location or search term' });
    return;
  }
  if ('lat' in input.data) {
    params.set('lat', String(input.data.lat));
    params.set('lon', String(input.data.lon));
  } else {
    params.set('text', [input.data.q, input.data.city].filter(Boolean).join(', '));
    params.set('filter', 'countrycode:in');
  }
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (day !== today) { day = today; requests = 0; }
  const limit = Number(process.env.GEOAPIFY_DAILY_LIMIT || 1000);
  if (now - lastRequest < 250 || requests >= (Number.isInteger(limit) && limit > 0 ? limit : 1000)) {
    res.status(429).json({ error: 'Address lookup is busy. Try again or enter the address manually.' });
    return;
  }
  lastRequest = now;
  requests++;
  try {
    const response = await fetch(`https://api.geoapify.com/v1/geocode/${reverse ? 'reverse' : 'autocomplete'}?${params}`,
      { signal: AbortSignal.timeout(6000) });
    if (!response.ok) {
      res.status(response.status === 429 ? 429 : 502).json({ error: 'Address lookup is temporarily unavailable.' });
      return;
    }
    const data = await response.json() as { results?: Array<Record<string, string | number>> };
    res.json({ locations: (data.results ?? []).map((r) => ({
      label: r.formatted, address: r.address_line1 || r.formatted,
      locality: r.suburb || r.neighbourhood || r.district || r.village || '',
      city: r.city || r.town || r.village || '', state: r.state || '', pinCode: r.postcode || '',
      latitude: r.lat, longitude: r.lon,
    })) });
  } catch {
    res.status(502).json({ error: 'Address lookup is temporarily unavailable. Enter the address manually.' });
  }
});
