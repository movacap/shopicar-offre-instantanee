// Confirmation du cellulaire par code texto.
// Le code est créé et vérifié dans la base Shopicar (fonction offer-dossier) et texté depuis la ligne Shopicar de 360inspek (fonction shopicar-lead).
// Le code ne revient jamais au navigateur : seulement { ok } à l'envoi et { ok, token } quand il est bon.
const DB = 'https://djvaddbeeascwteetdeq.supabase.co/functions/v1/offer-dossier';
const LEAD = 'https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-lead';
// Le jeton du cellulaire confirmé et la clé Super Admin vont dans des témoins HttpOnly (chemins /fr-ca/garage et /en-ca/garage) :
// le navigateur reçoit seulement token: 'cookie' comme marqueur « connecté ».
import { cookie, addCookie, readCookie, VT_COOKIE, AK_COOKIE } from './_lib/cookies.js';
const readAk = (req) => readCookie(req, AK_COOKIE);
import { whoami, clearWhoami, adminRpc } from './_lib/admin.js';
import { limitIp, reportError } from './_lib/ops.js';
const VT_MAX_AGE = 180 * 86400;

const post = async (url, headers, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({ error: 'Réponse invalide' }));
  return { status: r.status, j };
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non permise' });
  const dbSecret = process.env.OFFER_DB_SECRET; const leadSecret = process.env.SHOPICAR_LEAD_SECRET;
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  res.setHeader('cache-control', 'private, no-store');
  // Qui est connecté, et est-il Super Admin (liste app_admins : cellulaire confirmé ou courriel du profil)
  if (b.action === 'whoami') {
    if (readAk(req)) addCookie(res, cookie(AK_COOKIE, '', 0)); // ancienne clé Super Admin par l'URL : retirée
    const me = await whoami(req); return res.status(200).json({ ok: true, me: me || null, admin: !!(me && me.admin) });
  }
  if (['admins-list', 'admins-add', 'admins-remove'].includes(b.action)) {
    const me = await whoami(req);
    if (!me || !me.admin) return res.status(403).json({ error: 'Super Admin seulement' });
    try {
      if (b.action === 'admins-add') {
        const d = String(b.phone || '').replace(/\D/g, ''); const phone = d.length === 10 ? `+1${d}` : d.length === 11 && d.startsWith('1') ? `+${d}` : d ? 'invalide' : null;
        if (phone === 'invalide') return res.status(400).json({ error: 'Cellulaire invalide' });
        await adminRpc('app_admin_add', { p_email: String(b.email || '').trim() || null, p_phone: phone, p_name: String(b.name || '').trim().slice(0, 80) || null, p_by: me.name || me.email || me.phone });
      } else if (b.action === 'admins-remove') {
        await adminRpc('app_admin_remove', { p_id: String(b.id || '') });
      }
      const list = await adminRpc('app_admin_list', {});
      return res.status(200).json({ ok: true, admins: (list || []).map((a) => ({ id: a.id, email: a.email, phone: a.phone_e164, name: a.name, added_by: a.added_by, created_at: a.created_at,
        me: (a.phone_e164 && a.phone_e164 === me.phone) || (a.email && me.email && a.email.toLowerCase() === me.email) })) });
    } catch (e) { return res.status(e.status || 500).json({ error: String(e.message || 'erreur').replace(/^.*?: /, '') }); }
  }
  if (b.action === 'logout') { clearWhoami(req); addCookie(res, cookie(VT_COOKIE, '', 0)); return res.status(200).json({ ok: true }); }
  if (b.action === 'admin-off') { addCookie(res, cookie(AK_COOKIE, '', 0)); return res.status(200).json({ ok: true }); }
  if (b.action === 'admin') return res.status(410).json({ error: 'Le Super Admin est maintenant lié au compte (cellulaire confirmé)' });
  if (!dbSecret || !leadSecret) { reportError('config', '/api/verify', 'OFFER_DB_SECRET ou SHOPICAR_LEAD_SECRET manquant'); return res.status(503).json({ error: 'config' }); }
  try {
    if (b.action === 'send') {
      if (!(await limitIp(req, res, 'sms', 600, 8))) return; // 8 codes texto / 10 min par IP (en plus de 3 / 15 min par numéro)
      const c = await post(DB, { 'x-db-secret': dbSecret }, { action: 'otp-create', phone: b.phone });
      if (c.status !== 200) return res.status(c.status).json({ error: c.j.error || 'erreur' });
      const s = await post(LEAD, { 'x-lead-secret': leadSecret }, { action: 'sms-code', phone: c.j.phone, code: c.j.code, lang: b.lang === 'en' ? 'en' : 'fr' });
      if (s.status !== 200) { console.warn('[verify] texto', s.status, s.j.error); reportError('code-sms', '/api/verify', `Texto du code impossible (${s.status}) : ${s.j.error || ''}`); return res.status(502).json({ error: 'sms' }); }
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'check') {
      if (!(await limitIp(req, res, 'sms-check', 600, 30))) return;
      const c = await post(DB, { 'x-db-secret': dbSecret }, { action: 'otp-check', phone: b.phone, code: b.code });
      if (c.status === 200 && c.j.ok && c.j.token) {
        addCookie(res, cookie(VT_COOKIE, c.j.token, VT_MAX_AGE));
        return res.status(200).json({ ok: true, phone: c.j.phone, token: 'cookie' });
      }
      const { token: _t, ...rest } = c.j || {};
      return res.status(c.status).json(rest);
    }
    return res.status(400).json({ error: 'Action inconnue' });
  } catch (e) {
    reportError('code-sms', '/api/verify', e);
    return res.status(502).json({ error: 'Service indisponible' });
  }
}
