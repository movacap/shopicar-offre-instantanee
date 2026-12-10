// Super Admin lié au COMPTE (cellulaire confirmé par code texto, ou courriel de son profil), plus à une clé dans l'URL.
// Liste des Super Admins : table app_admins de la base Shopicar (djvaddbeeascwteetdeq), lue par des fonctions protégées par OFFER_DB_SECRET.
import { readCookie, VT_COOKIE } from './cookies.js';
import { adminKeyOk } from './market.js';

const DB = 'https://djvaddbeeascwteetdeq.supabase.co/rest/v1/rpc/';
const KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRqdmFkZGJlZWFzY3d0ZWV0ZGVxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTE0NjcwMjAsImV4cCI6MjA2NzA0MzAyMH0.AtuShNgeDe_12JrCXvGwf7MXsIm_BHdNUYrS_GwaaPQ';

export async function adminRpc(fn, args) {
  const secret = process.env.OFFER_DB_SECRET;
  if (!secret) throw new Error('OFFER_DB_SECRET manque');
  const r = await fetch(DB + fn, { method: 'POST', headers: { apikey: KEY, authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ p_secret: secret, ...args }), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error((j && (j.message || j.error)) || `HTTP ${r.status}`); e.status = r.status >= 500 ? 502 : 400; throw e; }
  return j;
}

const cache = new Map(); // jeton → { me, at } (1 minute)
/** Qui est connecté sur cet appareil : { phone, email, name, admin } ou null */
export async function whoami(req) {
  const vt = readCookie(req, VT_COOKIE);
  if (!vt || vt.length < 20) return null;
  const hit = cache.get(vt);
  if (hit && Date.now() - hit.at < 60000) return hit.me;
  let me = null;
  try { const rows = await adminRpc('app_admin_whoami', { p_token: vt }); const r = Array.isArray(rows) ? rows[0] : null;
    if (r && r.phone) me = { phone: r.phone, email: r.email || null, name: r.name || null, admin: !!r.is_admin }; } catch (e) { console.warn('[admin] whoami', e.message); }
  cache.set(vt, { me, at: Date.now() }); if (cache.size > 500) cache.delete(cache.keys().next().value);
  return me;
}
export const clearWhoami = (req) => { const vt = readCookie(req, VT_COOKIE); if (vt) cache.delete(vt); };

/** Super Admin : compte Super Admin connecté (ou clé d'outil interne dans l'en-tête x-admin-key) */
export async function isAdminReq(req) {
  if (adminKeyOk(req.headers['x-admin-key'])) return true;
  const me = await whoami(req);
  return !!(me && me.admin);
}
