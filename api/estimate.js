// Estimation du particulier, calculée sur le serveur.
// Au client : l'offre, l'offre avant ajustements et les ajustements d'état déclarés. Jamais la marge, la valeur wholesale, les frais ni les comparables.
// Super Admin (en-tête x-admin-key) : en plus, le détail interne (internal).
import { getMarket } from './_lib/market.js';
import { isAdminReq } from './_lib/admin.js';
import { valuate, clientView, internalView } from './_lib/valuation.js';
import { fastTrack } from './_lib/eligibility.js';
import { loadSettings } from './_lib/settings.js';
import { limitIp, reportError } from './_lib/ops.js';

// Déc. 2026 : chaque estimation calculée est gardée dans la base Shopicar (table offer_valuations, fonction offer-dossier)
// pour la vue Super Admin « Leads entrants » : comparables avec liens, calcul complet, décision du parcours et sa raison.
// Jamais bloquant pour le client (2,5 s au plus, erreurs ignorées).
const DOSSIER_FN = 'https://djvaddbeeascwteetdeq.supabase.co/functions/v1/offer-dossier';
async function logValuation(row) {
  const secret = process.env.OFFER_DB_SECRET; if (!secret) return;
  try {
    await fetch(DOSSIER_FN, { method: 'POST', signal: AbortSignal.timeout(2500),
      headers: { 'content-type': 'application/json', 'x-db-secret': secret }, body: JSON.stringify({ action: 'valuation-log', ...row }) });
  } catch (e) { console.warn('[estimate] journal', e?.message || e); }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST seulement' });
  const { vin, vehicle = {}, answers = {}, prefetch = false, car_id = null, source = null, lang = null } = req.body || {};
  // Limite par IP (protège les crédits Anthropic) : 20 calculs / heure, 40 recherches d'avance / heure
  // (les Super Admins ne sont pas limités : tests et recalculs)
  if (!(await isAdminReq(req)) && !(await limitIp(req, res, prefetch ? 'prefetch' : 'estimate', 3600, prefetch ? 40 : 20))) return;
  // Déc. 2026 : recherche des comparables lancée d'avance dès que le kilométrage est connu (rien n'est renvoyé au client).
  if (prefetch) {
    try { const m = await getMarket({ vin, vehicle, km: answers && answers.km }); return res.status(200).json({ ok: true, cached: !!m.cached }); }
    catch (e) { console.warn('[estimate] prefetch', e?.message || e); if (e.status !== 400 || /usage limit|credit/i.test(e?.message || '')) reportError('comparables', '/api/estimate (prefetch)', e); return res.status(200).json({ ok: false }); }
  }
  // Déc. 2026 : NIV valide, ou sinon (Julia, client sans NIV) au moins l'année, la marque et le modèle
  const vinOk = /^[A-HJ-NPR-Z0-9]{17}$/.test(String(vin || '').toUpperCase());
  if (!vinOk && !(vehicle && +vehicle.year > 1980 && String(vehicle.make || '').trim() && String(vehicle.model || '').trim()))
    return res.status(422).json({ error: 'NIV, ou année, marque et modèle requis pour obtenir une estimation.' });
  try {
    const v = await valuate({ vin, vehicle, answers });
    const ft = fastTrack({ vehicle, answers, calc: v.calc, market: v.market, settings: await loadSettings() });
    // Sans NIV : estimation seulement (jamais d'offre ferme ni de parcours rapide)
    const out = { ok: true, ...clientView(v), fastTrack: vinOk ? { ok: ft.ok, raison: ft.raison || null } : { ok: false, raison: 'niv' } };
    await logValuation({ car_id, vin, vehicle, answers, client: clientView(v), internal: internalView(v),
      fast_track: vinOk ? { ok: ft.ok, raison: ft.raison || null, detail: ft.detail || null } : { ok: false, raison: 'niv', detail: 'sans NIV' }, source, lang });
    const admin = await isAdminReq(req);
    if (admin) out.fastTrackDetail = ft.detail || null;
    if (admin) out.internal = internalView(v);
    res.setHeader('cache-control', 'no-store');
    return res.status(200).json(out);
  } catch (e) {
    console.error('[estimate]', e?.message || e);
    if (!(e.status === 422 || (e.status === 400 && !/usage limit|credit/i.test(e?.message || '')))) reportError('estimation', '/api/estimate', e);
    const s = e.status === 429 ? 429 : e.status === 400 || e.status === 422 ? e.status : /ANTHROPIC_API_KEY/.test(e?.message || '') ? 500 : 502;
    return res.status(s).json({ error: e?.message || 'erreur' });
  }
}
