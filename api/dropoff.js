// Agents de dépôt les plus proches du code postal du client (distance à vol d'oiseau).
// Coordonnées : centre de chaque région postale du Québec (api/_lib/fsa-qc.js, tiré des données publiques de Postes Canada).
// GET /api/dropoff?postal=H2X1Y4[&demo=1]  →  { agents: [{ ...agent, km }], source: 'reseau'|'demo'|'aucun' }
// La liste vient des réglages Super Admin (« Points de dépôt »); à défaut, de api/_lib/dropoff-agents.js.
import { DROPOFF_AGENTS, DEMO_AGENTS } from './_lib/dropoff-agents.js';
import { loadSettings, saveSettings } from './_lib/settings.js';
import { isAdminReq } from './_lib/admin.js';

// Super Admin (en-tête x-admin-key ou témoin) :
//   GET  /api/dropoff?admin=1  → { points } : tous les agents du réseau Shopicar (agent.shopicar.com) + les points ajoutés à la main, avec leur fiche de dépôt
//   POST /api/dropoff { points } → enregistre la liste (réglages Super Admin, Vercel Blob)
const FN = 'https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-lead';
// Coordonnées officielles des distributeurs : saisies dans agent.shopicar.com (Distributeurs → Coordonnées),
// lues par la fonction publique shopicar_dropoff_points() (clé publique Supabase 360Inspek). Cache 5 min.
const INSPEK = 'https://mffgahqikvvqdhblfrfn.supabase.co';
const INSPEK_KEY = 'sb_publishable_fiZkfGOyJBik7z0s9fIreQ_eA_sbfXx';
let netCache = null, netAt = 0;
async function networkAgents() {
  if (netCache && Date.now() - netAt < 5 * 60e3) return netCache;
  try {
    const r = await fetch(`${INSPEK}/rest/v1/rpc/shopicar_dropoff_points`, { method: 'POST', headers: { apikey: INSPEK_KEY, authorization: `Bearer ${INSPEK_KEY}`, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
    const j = await r.json(); if (r.ok && Array.isArray(j)) { netCache = j; netAt = Date.now(); return j; }
  } catch {}
  const secret = process.env.SHOPICAR_LEAD_SECRET; if (!secret) return netCache || [];
  const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lead-secret': secret }, body: JSON.stringify({ action: 'partners-list' }), signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({})); return Array.isArray(j.agents) ? j.agents : (netCache || []);
}
const CONTACT = ['adresse', 'ville', 'province', 'postal', 'tel', 'email'];
/** Fiche de dépôt + coordonnées d'agent.shopicar.com (elles ont priorité dès qu'elles sont remplies). */
// Agent du réseau : les coordonnées viennent UNIQUEMENT d'agent.shopicar.com (Distributeurs → Coordonnées)
function withNetwork(p, a) { const out = { ...p }; if (!a) return out; for (const k of CONTACT) out[k] = a[k] || ''; if (a.logo) out.logo = a.logo; return out; }
async function adminHandler(req, res) {
  if (!(await isAdminReq(req))) return res.status(403).json({ error: 'Super Admin seulement' });
  const s = await loadSettings();
  if (req.method === 'POST') {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const saved = await saveSettings({ ...s, dropoff: Array.isArray(b.points) ? b.points : [] });
    return res.status(200).json({ ok: true, points: saved.dropoff });
  }
  const net = await networkAgents().catch(() => []);
  const saved = s.dropoff || [];
  const points = [
    ...net.map((a) => { const p = saved.find((x) => x.company_id === a.company_id) || {};
      return withNetwork({ id: a.company_id, company_id: a.company_id, nom: p.nom || a.nom, logo: a.logo || p.logo || null, adresse: p.adresse || '', ville: p.ville || '', province: p.province || '', postal: p.postal || '', tel: p.tel || '', email: p.email || '', heures: p.heures || '', active: !!p.active, fromAgent: !!(a.adresse || a.tel || a.email) }, a); }),
    ...saved.filter((x) => !x.company_id || !net.some((a) => a.company_id === x.company_id)),
  ];
  return res.status(200).json({ ok: true, points, network: net.length });
}
import FSA from './_lib/fsa-qc.js';

const fsaOf = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
const coords = (a) => (Number.isFinite(a.lat) && Number.isFinite(a.lng) ? [a.lat, a.lng] : FSA[fsaOf(a.postal)] || null);
const km = ([la1, lo1], [la2, lo2]) => {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'POST' || req.query.admin === '1') {
    try { return await adminHandler(req, res); } catch (e) { return res.status(e.status || 500).json({ error: e?.message || 'erreur' }); }
  }
  const here = FSA[fsaOf(req.query.postal)];
  const net = await networkAgents().catch(() => []);
  const fromAdmin = await loadSettings().then((s) => (s.dropoff || []).filter((a) => a.active).map((p) => withNetwork(p, p.company_id && net.find((a) => a.company_id === p.company_id)))).catch(() => []);
  const reseau = fromAdmin.length ? fromAdmin : DROPOFF_AGENTS;
  const list = reseau.length ? reseau : req.query.demo === '1' ? DEMO_AGENTS : [];
  const source = reseau.length ? 'reseau' : list.length ? 'demo' : 'aucun';
  res.setHeader('cache-control', 'no-store');
  if (!here) return res.status(200).json({ agents: [], source, error: 'code_postal' });
  // Un point dont le code postal est inconnu reste dans la liste, après ceux dont on connaît la distance
  const agents = list
    .map((a) => { const c = coords(a); return { ...a, lat: undefined, lng: undefined, active: undefined, company_id: undefined, km: c ? Math.round(km(here, c)) : null }; })
    .sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9))
    .slice(0, 5);
  return res.status(200).json({ agents, source });
}
