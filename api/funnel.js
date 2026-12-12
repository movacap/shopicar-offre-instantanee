// Entonnoir du formulaire (déc. 2026) : chaque étape franchie est sauvegardée, même sans cellulaire (identifiant anonyme du dossier).
// POST { sid, step?, last_q?, vin?, vehicle?, flow?, source?, lang?, demo? }   → enregistre (aucune réponse utile au client)
// POST { action:'stats', days?, internal?, demo?, flow? }                      → statistiques, Super Admin seulement
// Base Shopicar : table offer_funnel, fonctions funnel_hit / funnel_stats (protégées par OFFER_DB_SECRET).
// Les membres de l'équipe (Super Admins, cellulaire de Marc, courriels internes) sont marqués « interne » et exclus des stats par défaut.
import { adminRpc, isAdminReq, whoami } from './_lib/admin.js';
import { rateOk, clientIp } from './_lib/ops.js';

const PARTNER_FN = 'https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-lead';
// QR dynamiques d'agent.shopicar.com (qr_links) : nom affiché dans les stats. Les autres s'affichent « QR <code> ».
const QR_NAMES = { vaNX4rq: "Salon de l'auto (Julia AI)" };
const pnCache = new Map();
async function partnerName(token) {
  if (!/^[a-f0-9]{16,64}$/.test(token)) return null;
  const hit = pnCache.get(token); if (hit && Date.now() - hit.at < 3600e3) return hit.name;
  let name = null;
  try {
    const r = await fetch(PARTNER_FN, { method: 'POST', signal: AbortSignal.timeout(6000), headers: { 'content-type': 'application/json', 'x-lead-secret': process.env.SHOPICAR_LEAD_SECRET || '' },
      body: JSON.stringify({ action: 'partner-info', partner: token }) });
    if (r.ok) { const j = await r.json().catch(() => ({})); name = j.name || null; }
  } catch { /* nom inconnu : on affiche le jeton */ }
  pnCache.set(token, { name, at: Date.now() });
  return name;
}

const STEP_RX = /^[a-z_]{2,40}$/;
const str = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non permise' });
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b || '{}'); } catch { b = {}; } }
  b = b || {};

  if (b.action === 'stats') {
    if (!(await isAdminReq(req))) return res.status(403).json({ error: 'Super Admin seulement' });
    try {
      const dRaw = parseInt(b.days, 10); const days = dRaw === 0 ? 0 : Math.max(1, Math.min(365, dRaw || 30)); // 0 = aujourd'hui (depuis minuit)
      const flow = ['direct', 'partenaire', 'julia'].includes(b.flow) ? b.flow : null;
      const stats = await adminRpc('funnel_stats', { p_days: days, p_internal: !!b.internal, p_demo: !!b.demo, p_flow: flow });
      // Noms lisibles des provenances : partenaires (360inspek) et QR connus
      const names = {};
      await Promise.all(((stats && stats.by_source) || []).map(async (x) => {
        if (x.k.startsWith('p:')) names[x.k] = await partnerName(x.k.slice(2));
        else if (x.k.startsWith('qr:')) names[x.k] = QR_NAMES[x.k.slice(3)] || null;
      }));
      return res.status(200).json({ ok: true, days, stats, names });
    } catch (e) { return res.status(502).json({ error: 'Statistiques indisponibles' }); }
  }

  // Enregistrement : jamais bloquant pour le client (répond 204 même en cas de problème)
  const sid = str(b.sid, 60);
  const step = str(b.step, 40);
  if (!sid || (step && !STEP_RX.test(step))) return res.status(204).end();
  try {
    if (!(await rateOk(`ip:funnel:${clientIp(req)}`, 600, 300))) return res.status(204).end();
    const me = await whoami(req).catch(() => null);
    const src = b.source && typeof b.source === 'object' ? b.source : null;
    const vin = str(b.vin, 20);
    await adminRpc('funnel_hit', {
      p_sid: sid, p_step: step, p_last_q: str(b.last_q, 40) && /^[a-zA-Z_]{1,40}$/.test(b.last_q) ? b.last_q : null,
      p_vin: vin && /^[A-HJ-NPR-Z0-9]{11,17}$/i.test(vin) ? vin.toUpperCase() : null,
      p_vehicle: str(b.vehicle, 120), p_phone: (me && me.phone) || null, p_email: (me && me.email) || str(b.email, 120),
      p_source: src ? { qr: str(src.qr, 20), utm_source: str(src.utm_source, 120), utm_medium: str(src.utm_medium, 120), utm_campaign: str(src.utm_campaign, 120), referrer: str(src.referrer, 200), landing: str(src.landing, 200), click: str(src.click, 10), via_site: !!src.via_site } : null,
      p_lang: b.lang === 'en' ? 'en' : 'fr', p_flow: ['partenaire', 'julia'].includes(b.flow) ? b.flow : 'direct',
      p_demo: !!b.demo, p_internal: !!(me && me.admin),
    });
  } catch (e) { console.warn('[funnel]', e?.message || e); }
  return res.status(204).end();
}
