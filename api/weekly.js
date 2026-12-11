// Offres dynamiques (déc. 2026) : actualisation hebdomadaire de l'offre de chaque véhicule suivi dans Mon garage.
// Cron Vercel quotidien (en-tête Authorization: Bearer CRON_SECRET) ou Super Admin connecté (GET /api/weekly).
// Traite les véhicules dont l'actualisation est due (7 jours après la précédente), par lots, avec une limite de temps.
//
// Coût : les annonces comparables déjà trouvées sont revérifiées sans AI (encore en ligne?) ; une nouvelle recherche AI
// seulement si elles ont plus de weeklyFullSearchDays jours ou s'il en reste moins de weeklyMinComps. Une recherche sert
// à tous les véhicules du même modèle. Le prix est toujours calculé par le code (pricing.js), jamais par l'AI.
//
// Garde-fous (serveur, déterministes) : pas assez de données → révision humaine (l'offre ne change pas) ; hausse plafonnée
// à weeklyMaxUp $ par semaine ; baisse de plus de weeklyMaxDown $ → révision humaine. weeklyMode « off » = arrêt d'urgence.
// Mode « shadow » : l'offre est calculée et gardée (Super Admin), mais le client ne la voit pas et rien n'est envoyé.
import { isAdminReq } from './_lib/admin.js';
import { loadSettings } from './_lib/settings.js';
import { valuate, internalView } from './_lib/valuation.js';
import { trackDue, trackRecord, trackSet, weekStart } from './_lib/tracking.js';
import { reportError } from './_lib/ops.js';
import { unsubUrl } from './unsub.js';

const BUDGET_MS = 240000;     // la fonction a 300 s : on arrête de prendre de nouveaux véhicules après 240 s
const KM_PER_DAY = 55;        // progression estimée du kilométrage (≈ 20 000 km par an) depuis la dernière déclaration
const r50 = (n) => Math.round(n / 50) * 50;
const INSPEK = 'https://mffgahqikvvqdhblfrfn.supabase.co';
const INSPEK_KEY = 'sb_publishable_fiZkfGOyJBik7z0s9fIreQ_eA_sbfXx';
const DESK = process.env.DESK_URL || 'https://desk.shopicar.com';

// Le texto part de desk.shopicar.com (Julia, gabarit mon_garage_weekly_offer), comme tous les textos aux clients.
async function textWeekly(token, kind, amount, prev, period, car, veh, email) {
  const secret = process.env.SHOPICAR_LEAD_SECRET;
  if (!secret || !token) return { sent: false, reason: 'no_token' };
  const r = await fetch(`${INSPEK}/rest/v1/rpc/shopicar_lead_ref`, { method: 'POST', headers: { apikey: INSPEK_KEY, authorization: `Bearer ${INSPEK_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_secret: secret, p_token: token }), signal: AbortSignal.timeout(10000) });
  const ref = (await r.json().catch(() => []))[0];
  if (!ref || !ref.vehicle_id) return { sent: false, reason: 'no_360' };
  const d = await fetch(`${DESK}/api/webhooks/mon-garage/estimate-feedback`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lead-secret': secret },
    body: JSON.stringify({ vehicle_id: ref.vehicle_id, phone: ref.phone, answer: 'weekly', kind, car, vehicle: veh, email: email || null, unsub_fr: unsubUrl(car, 'fr'), unsub_en: unsubUrl(car, 'en'), amount, prev: prev || null, period,
      valid_until: new Date(Date.now() + 48 * 3600e3).toISOString() }), signal: AbortSignal.timeout(20000) });
  const j = await d.json().catch(() => ({}));
  if (!d.ok && d.status !== 404) reportError('desk-refus', '/api/weekly (desk)', `Desk a refusé le texto d'offre hebdomadaire du véhicule ${ref.vehicle_id} : HTTP ${d.status} ${JSON.stringify(j).slice(0, 160)}`);
  return { sent: !!j.sent, email: !!j.email_sent, reason: j.reason || (d.ok ? null : `http_${d.status}`) };
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const cs = process.env.CRON_SECRET;
  const cron = !!cs && req.headers.authorization === `Bearer ${cs}`;
  if (!cron && !(await isAdminReq(req))) return res.status(403).json({ error: 'Accès refusé' });
  const t0 = Date.now();
  const S = await loadSettings();
  if (S.weeklyMode === 'off') return res.status(200).json({ ok: true, mode: 'off', processed: 0 });
  const shadow = S.weeklyMode !== 'live';
  const limit = Math.max(1, Math.min(50, +req.query.limit || 25));
  let due = [];
  try { due = await trackDue(limit); } catch (e) { reportError('offres-hebdo', '/api/weekly', e); return res.status(502).json({ error: e.message }); }
  const period = weekStart();
  const out = [];
  for (const d of due || []) {
    if (Date.now() - t0 > BUDGET_MS) break;
    const st = d.state || {};
    const vehicle = st.vehicle || { year: d.year, make: d.make, model: d.model, trim: d.trim_name };
    const answers = { ...(d.answers || st.answers || {}) };
    const kmDecl = Number(String(answers.km ?? d.km ?? '').replace(/\D/g, '')) || 0;
    const since = Number(st.createdAt) || Date.parse(String(st.createdAt || '')) || Date.now(); // date de la déclaration du kilométrage (création du dossier)
    const days = Math.max(0, (Date.now() - since) / 864e5);
    const kmEst = kmDecl ? Math.round(kmDecl + days * KM_PER_DAY) : 0;
    if (kmEst) answers.km = String(kmEst);
    const prev = Number(d.last_amount) || 0;
    // Offre Shopicar (parcours rapide, même refusée) → « offre »; sinon → « estimation » (texto : OBTENIR MON OFFRE FERME). Rien si déjà acceptée.
    const kind = (d.fast_track && d.fast_track.ok) || (st.fastTrack && st.fastTrack.ok) ? 'offre' : 'estimation';
    const fastOk = !st.initialAcceptedAt && !st.acceptedAt;
    const carShadow = shadow || !fastOk;
    const token = d.inspek_token || st.inspekToken || (st.search && st.search.leadToken) || null;
    let amount = prev, review = false, reason = null, audit = { type: kind, km_declare: kmDecl, km_estime: kmEst, jours: Math.round(days), precedente: prev, mode: S.weeklyMode, ...(shadow || fastOk ? {} : { fantome: 'offre déjà acceptée' }) };
    try {
      const v = await valuate({ vin: d.vin, vehicle, answers, weekly: { maxAgeDays: S.weeklyFullSearchDays, minLive: S.weeklyMinComps } });
      const iv = internalView(v);
      const calc = v.calc;
      audit = { ...audit, calcul: calc.offer, comparables: (calc.used || []).length, actualisation_marche: v.market.refresh || null,
        annonces_retirees_semaine: v.market.retiredThisWeek || 0, wholesale: iv.wholesale_final, frais: iv.fee, source_wholesale: calc.source, cbb: calc.cbb || null };
      if (!calc.enough || !(calc.offer > 0) || (calc.used || []).length < Math.min(S.weeklyMinComps, 3)) { review = true; reason = 'données de marché insuffisantes'; }
      else {
        amount = calc.offer;
        if (prev && amount - prev > S.weeklyMaxUp) { amount = r50(prev + S.weeklyMaxUp); audit.plafond_hausse = S.weeklyMaxUp; }
        if (prev && prev - amount > S.weeklyMaxDown) { review = true; reason = `baisse de ${prev - amount} $ (plus de ${S.weeklyMaxDown} $)`; }
      }
    } catch (e) { review = true; reason = `calcul impossible : ${String(e?.message || e).slice(0, 120)}`; }
    if (review) { audit.revision = reason; amount = review && !(amount > 0) ? prev : amount; }
    try {
      const fresh = await trackRecord(d.app_car_id, amount || prev, { shadow: carShadow, review, audit, period });
      let sms = null;
      if (fresh && !carShadow && !review) {
        sms = await textWeekly(token, kind, amount, prev, period, d.app_car_id, { year: d.year || vehicle.year || null, make: d.make || vehicle.make || null, model: d.model || vehicle.model || null }, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(answers.email || '').trim()) ? String(answers.email).trim() : null).catch((e) => ({ sent: false, reason: String(e?.message || e).slice(0, 80) }));
        if (sms.reason === 'opted_out') await trackSet(d.app_car_id, 'opted_out', 'STOP (desk)').catch(() => {});
        else if (sms.reason === 'accepted' || sms.reason === 'desk_offer') await trackSet(d.app_car_id, 'paused', sms.reason === 'accepted' ? 'offre acceptée (desk)' : 'offre officielle de desk').catch(() => {});
      }
      if (sms && !sms.sent) console.warn('[hebdo] texto non envoyé', d.app_car_id, sms.reason);
      out.push({ car: d.app_car_id, vehicle: [vehicle.make, vehicle.model, vehicle.year].join(' '), prev, amount, review, reason, shadow: carShadow, refresh: audit.actualisation_marche, recorded: fresh, sms });
    } catch (e) { out.push({ car: d.app_car_id, error: e.message }); }
  }
  const sum = { mode: S.weeklyMode, due: (due || []).length, processed: out.length, review: out.filter((x) => x.review).length,
    ai_searches: out.filter((x) => x.refresh === 'recherche_ai').length, sms_sent: out.filter((x) => x.sms && x.sms.sent).length, ms: Date.now() - t0 };
  console.log('[hebdo]', sum);
  return res.status(200).json({ ok: true, ...sum, items: out });
}
