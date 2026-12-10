// Saisie d'adresse assistée (Google Places API New — Autocomplete) pour l'adresse de cueillette.
// La clé reste sur le serveur (GOOGLE_MAPS_API_KEY dans Vercel). Sans clé : 503, l'app garde le champ libre.
// POST { q, lang, session } → { ok, items: [{ text, main, sub }] }
const HITS = new Map(); // limite simple par IP : 60 requêtes / minute
function limited(ip) {
  const now = Date.now(); const h = HITS.get(ip) || { n: 0, t: now };
  if (now - h.t > 60000) { h.n = 0; h.t = now; }
  h.n++; HITS.set(ip, h); if (HITS.size > 5000) HITS.clear();
  return h.n > 60;
}
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non permise' });
  const key = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
  if (!key) return res.status(503).json({ error: 'config' });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  if (limited(ip)) return res.status(429).json({ error: 'trop de requêtes' });
  const b = typeof req.body === 'object' && req.body ? req.body : {};
  const q = String(b.q || '').trim().slice(0, 120);
  if (q.length < 3) return res.status(200).json({ ok: true, items: [] });
  const session = /^[A-Za-z0-9_-]{8,64}$/.test(String(b.session || '')) ? b.session : undefined;
  try {
    const r = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST', signal: AbortSignal.timeout(6000),
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat' },
      body: JSON.stringify({
        input: q, includedRegionCodes: ['ca'], languageCode: b.lang === 'en' ? 'en' : 'fr', regionCode: 'ca', sessionToken: session,
        // Québec d'abord (Montréal et environs)
        locationBias: { circle: { center: { latitude: 45.95, longitude: -73.4 }, radius: 50000 } },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.warn('[places]', r.status, j?.error?.message); return res.status(502).json({ error: 'places' }); }
    const items = (j.suggestions || []).map((s) => s.placePrediction).filter(Boolean).slice(0, 5).map((p) => ({
      text: String(p.text?.text || '').replace(/,\s*(Canada)$/i, ''),
      main: p.structuredFormat?.mainText?.text || '', sub: String(p.structuredFormat?.secondaryText?.text || '').replace(/,\s*(Canada)$/i, ''),
    })).filter((x) => x.text);
    return res.status(200).json({ ok: true, items });
  } catch (e) { return res.status(502).json({ error: 'places' }); }
}
