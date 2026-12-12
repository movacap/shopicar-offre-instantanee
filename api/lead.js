// Pont entre l'app et 360inspek (réseau Shopicar) : création du dossier, offres validées en direct, acceptation, rappel, rendez-vous, cueillette.
// Le secret partagé (SHOPICAR_LEAD_SECRET) reste côté serveur; la fonction 360inspek « shopicar-lead » le vérifie.
// Les offres sont envoyées par l'équipe Shopicar depuis la fiche du véhicule dans 360inspek (agent.shopicar.com).
import { valuate, internalView } from './_lib/valuation.js';
import { reportError } from './_lib/ops.js';
import { trackUpsert } from './_lib/tracking.js';
import { loadSettings } from './_lib/settings.js';

const FN = 'https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-lead';
const ACTIONS = new Set(['create', 'status', 'accept', 'initial-accept', 'callback', 'pickup', 'rdv']);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non permise' });
  const secret = process.env.SHOPICAR_LEAD_SECRET;
  if (!secret) return res.status(503).json({ error: 'SHOPICAR_LEAD_SECRET manque dans Vercel' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  if (b.action === 'estimate-feedback') return estimateFeedback(b, secret, res);
  if (!ACTIONS.has(b.action)) return res.status(400).json({ error: 'Action inconnue' });
  if (b.action !== 'create' && !/^[0-9a-f]{36}$/.test(String(b.token || ''))) return res.status(404).json({ error: 'not_found' });
  // Création : l'estimation et le détail interne (comparables, marge, wholesale, frais) sont recalculés ici,
  // jamais pris du navigateur (même cache de comparables, donc même prix).
  if (b.action === 'create' && b.lead) {
    try {
      const v = await valuate({ vin: b.lead.vin, vehicle: b.lead.vehicle || {}, answers: b.lead.answers || {} });
      const iv = internalView(v);
      b.lead = { ...b.lead, estimate: v.calc.offer, fee: v.calc.fee,
        valuation: { detail_comparable: iv.detail_comparable, wholesale_final: iv.wholesale_final, comparables: iv.comparables, drapeaux: (b.lead.valuation || {}).drapeaux || [] } };
    } catch (e) { console.warn('[lead] évaluation serveur impossible', e?.message || e); b.lead = { ...b.lead, valuation: { drapeaux: (b.lead.valuation || {}).drapeaux || [] } }; }
  }
  // Déc. 2026 : demande de rappel → texto aux personnes de Super Admin → Notifications (jamais pris du navigateur)
  delete b.notify_to;
  if (b.action === 'callback') {
    try { const n = ((await loadSettings()).notify || []).filter((x) => x.active).map((x) => x.cell); if (n.length) b.notify_to = n; }
    catch (e) { console.warn('[lead] notifications illisibles', e?.message || e); }
  }
  try {
    const r = await fetch(FN, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lead-secret': secret },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(b.action === 'create' ? 45000 : 15000),
    });
    const j = await r.json().catch(() => ({ error: 'Réponse invalide' }));
    // Offres dynamiques (déc. 2026) : la première offre d'un dossier réel démarre son suivi hebdomadaire (jamais bloquant)
    if (r.ok && b.action === 'create' && b.lead && b.lead.stage === 'offre_initiale' && !b.lead.demo && b.lead.app_car_id && +b.lead.estimate > 0) {
      const d = String((b.lead.answers || {}).cell || '').replace(/\D/g, ''); const phone = d.length === 10 ? '+1' + d : d.length === 11 ? '+' + d : null;
      await trackUpsert(String(b.lead.app_car_id).slice(0, 60), phone, b.lead.estimate).catch((e) => console.warn('[suivi] début', e?.message || e));
    }
    if (j && j.payload) delete j.payload.fee; // donnée interne : jamais renvoyée au téléphone du client
    if (r.status >= 500) reportError('360inspek-desk', `/api/lead (${b.action})`, `HTTP ${r.status} : ${(j && j.error) || ''}`);
    res.setHeader('cache-control', 'no-store');
    return res.status(r.status).json(j);
  } catch (e) {
    reportError('360inspek-desk', `/api/lead (${b.action})`, e);
    return res.status(502).json({ error: 'Service indisponible' });
  }
}

// Estimation : « Vendriez-vous à ce prix? » → desk.shopicar.com (Oui : prix souhaité · Non : prix à battre)
const INSPEK = 'https://mffgahqikvvqdhblfrfn.supabase.co';
const INSPEK_KEY = 'sb_publishable_fiZkfGOyJBik7z0s9fIreQ_eA_sbfXx';
const DESK = process.env.DESK_URL || 'https://desk.shopicar.com';
async function estimateFeedback(b, secret, res) {
  if (!/^[0-9a-f]{36}$/.test(String(b.token || '')) || !['yes', 'no', 'sync'].includes(b.answer)) return res.status(400).json({ error: 'Paramètres invalides' });
  try {
    const r = await fetch(`${INSPEK}/rest/v1/rpc/shopicar_lead_ref`, { method: 'POST', headers: { apikey: INSPEK_KEY, authorization: `Bearer ${INSPEK_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_secret: secret, p_token: b.token }), signal: AbortSignal.timeout(10000) });
    const ref = (await r.json().catch(() => []))[0];
    if (!ref || !ref.vehicle_id) { console.warn('[desk] fiche 360 introuvable', b.answer, r.status); return res.status(404).json({ error: 'not_found' }); }
    const num = (v) => { const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, ''))); return n > 0 ? n : null; };
    const d = await fetch(`${DESK}/api/webhooks/mon-garage/estimate-feedback`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lead-secret': secret },
      body: JSON.stringify({ vehicle_id: ref.vehicle_id, phone: ref.phone, answer: b.answer, estimate: num(b.estimate) || num(ref.estimate),
        competitor_price: num(b.competitor_price), competitor_name: String(b.competitor_name || '').slice(0, 80) || null,
        // « sync » : offre ou estimation, refus, prix souhaité (affichés dans la fiche desk sans attendre les photos)
        ...(b.answer === 'sync' ? { kind: b.kind === 'offre' ? 'offre' : 'estimation', declined: b.declined === true, declined_amount: num(b.declined_amount),
          desired_price: num(b.desired_price), desired_why: String(b.desired_why || '').slice(0, 500) || null, bonus: num(b.bonus) } : {}) }), signal: AbortSignal.timeout(15000) });
    if (!d.ok) { const t = (await d.text().catch(() => '')).slice(0, 200); console.warn('[desk] réponse', b.answer, d.status, t);
      // Déc. 2026 : desk refuse une mise à jour d'offre / d'estimation (sauf 404 : lead absent, déjà signalé à sa création) → texto à Marc (1 par heure au plus)
      if (d.status !== 404) reportError('desk-refus', '/api/lead (desk)', `Desk a refusé la mise à jour (${b.answer}${b.kind ? ', ' + b.kind : ''}) du véhicule ${ref.vehicle_id} : HTTP ${d.status} ${t}`); }
    else console.log('[desk] ok', b.answer, ref.vehicle_id);
    // Déc. 2026 : desk ne connaît pas ce lead (404) → on le dit à l'app, qui arrête de renvoyer cet état
    return res.status(d.ok ? 200 : d.status === 404 ? 404 : 502).json({ ok: d.ok, ...(d.status === 404 ? { error: 'desk_not_found' } : {}) });
  } catch (e) { console.warn('[desk] exception', e?.message || e); reportError('desk-refus', '/api/lead (desk)', `Desk injoignable pour une mise à jour (${b.answer}) : ${e?.message || e}`); return res.status(502).json({ error: 'Service indisponible' }); }
}
