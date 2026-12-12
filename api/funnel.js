// Entonnoir du formulaire (déc. 2026) : chaque étape franchie est sauvegardée, même sans cellulaire (identifiant anonyme du dossier).
// POST { sid, step?, last_q?, vin?, vehicle?, flow?, source?, lang?, demo? }   → enregistre (aucune réponse utile au client)
// POST { action:'stats', days?, internal?, demo?, flow? }                      → statistiques, Super Admin seulement
// Base Shopicar : table offer_funnel, fonctions funnel_hit / funnel_stats (protégées par OFFER_DB_SECRET).
// Les membres de l'équipe (Super Admins, cellulaire de Marc, courriels internes) sont marqués « interne » et exclus des stats par défaut.
import { adminRpc, isAdminReq, whoami } from './_lib/admin.js';
import { rateOk, clientIp } from './_lib/ops.js';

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
      const days = Math.max(1, Math.min(365, parseInt(b.days, 10) || 30));
      const flow = ['direct', 'partenaire'].includes(b.flow) ? b.flow : null;
      const stats = await adminRpc('funnel_stats', { p_days: days, p_internal: !!b.internal, p_demo: !!b.demo, p_flow: flow });
      return res.status(200).json({ ok: true, days, stats });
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
      p_source: src ? { qr: str(src.qr, 20), utm_source: str(src.utm_source, 120), utm_medium: str(src.utm_medium, 120), utm_campaign: str(src.utm_campaign, 120), referrer: str(src.referrer, 200), landing: str(src.landing, 200) } : null,
      p_lang: b.lang === 'en' ? 'en' : 'fr', p_flow: b.flow === 'partenaire' ? 'partenaire' : 'direct',
      p_demo: !!b.demo, p_internal: !!(me && me.admin),
    });
  } catch (e) { console.warn('[funnel]', e?.message || e); }
  return res.status(204).end();
}
