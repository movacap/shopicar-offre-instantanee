// admin.shopicar.com : chaque création ou mise à jour d'une fiche de l'app (ai.shopicar.com / shopicar.com/garage) lui est AUSSI envoyée en JSON.
// N'affecte rien d'autre (desk.shopicar.com et 360inspek restent inchangés). Inactif tant que ADMIN_WEBHOOK_URL n'est pas configuré dans Vercel.
//   ADMIN_WEBHOOK_URL    adresse de réception d'admin.shopicar.com
//   ADMIN_WEBHOOK_KEY    clé fournie par admin.shopicar.com
//   ADMIN_WEBHOOK_HEADER nom de l'en-tête de la clé (défaut : x-api-key; « Authorization » → « Bearer <clé> »)
import { waitUntil } from '@vercel/functions';
const FN = 'https://djvaddbeeascwteetdeq.supabase.co/functions/v1/offer-dossier';

// Toutes les photos (auto + dommages) et tous les documents de la fiche, avec un lien de téléchargement valide 24 h
async function filesOf(dossierId) {
  const db = process.env.OFFER_DB_SECRET;
  if (!db || !/^[\w-]{4,60}$/.test(String(dossierId || ''))) return [];
  try {
    const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', 'x-db-secret': db }, body: JSON.stringify({ action: 'admin-lead', id: dossierId }), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    return (j.files || []).map((f) => ({ kind: f.kind, slot: f.slot, name: f.name, mime: f.mime, url: f.url, url_expires_in_hours: 24, created_at: f.created_at }));
  } catch { return []; }
}

const STRIP = new Set(['slots', 'dmg', 'photos', 'photoBlobs', 'dbKey', 'key']);

function clean(car) {
  const out = {};
  for (const [k, v] of Object.entries(car || {})) if (!STRIP.has(k)) out[k] = v;
  const s = JSON.stringify(out);
  return s.length > 200000 ? { id: car && car.id, trop_gros: true } : JSON.parse(s);
}

/** Envoi en arrière-plan : la réponse au client n'attend pas admin.shopicar.com */
export function queueAdmin(event, payload) {
  if (!process.env.ADMIN_WEBHOOK_URL) return;
  const job = (async () => { if (payload.dossier_id) payload.files = await filesOf(payload.dossier_id); await sendToAdmin(event, payload); })();
  try { waitUntil(job); } catch { /* hors Vercel : la promesse continue seule */ }
}

export async function sendToAdmin(event, payload) {
  const url = process.env.ADMIN_WEBHOOK_URL;
  if (!url) return;
  const key = process.env.ADMIN_WEBHOOK_KEY || '';
  const header = process.env.ADMIN_WEBHOOK_HEADER || 'x-api-key';
  const headers = { 'content-type': 'application/json' };
  if (key) headers[header] = /^authorization$/i.test(header) ? `Bearer ${key}` : key;
  const body = { source: 'ai.shopicar.com', event, sent_at: new Date().toISOString(), ...payload };
  if (body.data) body.data = clean(body.data);
  try {
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
    if (!r.ok) console.warn('[admin.shopicar.com]', event, r.status);
  } catch (e) { console.warn('[admin.shopicar.com]', event, e?.message || e); }
}
