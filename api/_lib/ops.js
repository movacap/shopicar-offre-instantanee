// Exploitation (déc. 2026) : limite de débit par IP, journal des erreurs et alertes texto à Marc.
// - Compteurs et journal : base Shopicar (djvaddbeeascwteetdeq), fonctions ops_rate_hit / ops_error_log / ops_error_summary (protégées par OFFER_DB_SECRET).
// - Texto : fonction 360inspek « shopicar-ops-alert » (ligne Shopicar, Twilio), qui n'envoie qu'au numéro de Marc.
// Tout est « fail-open » : si la base ou le texto ne répond pas, le client n'est jamais bloqué.
import { waitUntil } from '@vercel/functions';
import { adminRpc } from './admin.js';

const ALERT_FN = 'https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-ops-alert';

export const clientIp = (req) => String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'inconnue';

/** true si la demande passe; false si la limite est dépassée (fenêtre en secondes). */
export async function rateOk(key, windowSec, limit) {
  try { return (await adminRpc('ops_rate_hit', { p_key: key, p_window: windowSec, p_limit: limit })) !== false; }
  catch (e) { console.warn('[ops] limite', e?.message || e); return true; }
}

/** Limite par IP pour une route : répond 429 et retourne false quand c'est dépassé. */
export async function limitIp(req, res, route, windowSec, limit) {
  if (await rateOk(`ip:${route}:${clientIp(req)}`, windowSec, limit)) return true;
  res.setHeader('retry-after', String(Math.min(windowSec, 600)));
  res.status(429).json({ error: 'trop_de_demandes', message: 'Trop de demandes. Réessayez dans quelques minutes.' });
  return false;
}

/** Texto à Marc (1 par sujet par heure au plus, sauf force). */
export async function sms(text, { topic = 'general', force = false } = {}) {
  const secret = process.env.SHOPICAR_LEAD_SECRET; if (!secret) return false;
  if (!force && !(await rateOk(`alert:${topic}`, 3600, 1))) return false;
  try {
    const r = await fetch(ALERT_FN, { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json', 'x-lead-secret': secret }, body: JSON.stringify({ text: String(text).slice(0, 1200) }) });
    if (!r.ok) console.warn('[ops] texto', r.status, await r.text().catch(() => ''));
    return r.ok;
  } catch (e) { console.warn('[ops] texto', e?.message || e); return false; }
}

/** Erreur serveur : journal + texto (regroupé par type, 1 par heure). Ne retarde pas la réponse au client. */
export function reportError(kind, route, err) {
  const msg = String((err && err.message) || err || 'erreur').slice(0, 400);
  const job = (async () => {
    try { await adminRpc('ops_error_log', { p_kind: kind, p_route: route, p_msg: msg }); } catch (e) { console.warn('[ops] journal', e?.message || e); }
    const urgent = /usage limit|credit|billing|ANTHROPIC_API_KEY|invalid x-api-key|authentication/i.test(msg);
    await sms(`⚠️ Shopicar Mon garage : ${urgent ? 'URGENT — ' : ''}erreur ${kind} (${route}). ${msg.slice(0, 220)}`, { topic: urgent ? 'urgent-' + kind : kind });
  })();
  try { waitUntil(job); } catch { /* hors Vercel */ }
  return job;
}

export const errorSummary = (hours = 24) => adminRpc('ops_error_summary', { p_hours: hours });
