// Sauvegarde des dossiers de l'app dans la base Shopicar (Supabase djvaddbeeascwteetdeq, fonction offer-dossier).
// Le secret partagé (OFFER_DB_SECRET) reste côté serveur. Chaque dossier a en plus sa propre clé, gardée sur l'appareil du client.
const FN = 'https://djvaddbeeascwteetdeq.supabase.co/functions/v1/offer-dossier';
import { isAdminReq } from './_lib/admin.js';
import { queueAdmin } from './_lib/admin-hook.js';
import { reportError } from './_lib/ops.js';
import { offersFor, deskStatusFor } from './_lib/offers360.js';
import { trackHistory } from './_lib/tracking.js';
import { whoami, adminRpc } from './_lib/admin.js';
import { readCookie, cookie, addCookie, VT_COOKIE } from './_lib/cookies.js';
const ACTIONS = new Set(['save', 'file', 'file-rm', 'garage', 'profile-save', 'admin-cancels', 'admin-cancel-set', 'admin-leads', 'admin-lead']);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non permise' });
  const secret = process.env.OFFER_DB_SECRET;
  if (!secret) return res.status(503).json({ error: 'OFFER_DB_SECRET manque dans Vercel' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  // Offres dynamiques (déc. 2026) : historique des offres des véhicules du client connecté (cellulaire confirmé), pour le graphique de Mon garage
  if (b.action === 'offer-history') {
    const me = await whoami(req);
    if (!me || !me.phone) return res.status(200).json({ ok: true, items: {} });
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((x) => String(x).slice(0, 60)).filter(Boolean).slice(0, 100);
    // Super Admin : aperçu avec les offres du mode fantôme (jamais montrées aux clients)
    try { const items = !ids.length ? {} : me.admin ? await trackHistory(ids, true) : await adminRpc('track_history_for_phone', { p_phone: me.phone, p_car_ids: ids });
      res.setHeader('cache-control', 'private, no-store'); return res.status(200).json({ ok: true, items, preview: !!me.admin }); }
    catch (e) { return res.status(200).json({ ok: true, items: {} }); }
  }
  if (b.action === 'track-set') {
    const me = await whoami(req);
    if (!me || !me.phone) return res.status(401).json({ error: 'Connectez-vous avec votre cellulaire' });
    if (!['active', 'opted_out', 'sold_elsewhere'].includes(b.status)) return res.status(400).json({ error: 'Statut invalide' });
    try { const ok = await adminRpc('track_set_for_phone', { p_phone: me.phone, p_car_id: String(b.id || '').slice(0, 60), p_status: b.status }); return res.status(ok ? 200 : 404).json({ ok: !!ok }); }
    catch (e) { return res.status(502).json({ error: 'Service indisponible' }); }
  }
  if (!ACTIONS.has(b.action)) return res.status(400).json({ error: 'Action inconnue' });
  if (b.action.startsWith('admin-') && !(await isAdminReq(req))) return res.status(403).json({ error: 'Super Admin seulement' });
  // Jeton du cellulaire confirmé : pris du témoin HttpOnly. Ancien appareil (jeton encore dans la page) : accepté une fois, puis passé au témoin.
  const vtCookie = readCookie(req, VT_COOKIE);
  const vtBody = typeof b.verify_token === 'string' && b.verify_token !== 'cookie' ? b.verify_token : '';
  if (vtCookie) b.verify_token = vtCookie;
  else if (vtBody) { b.verify_token = vtBody; addCookie(res, cookie(VT_COOKIE, vtBody, 180 * 86400)); }
  else delete b.verify_token;
  try {
    const r = await fetch(FN, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-db-secret': secret },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({ error: 'Réponse invalide' }));
    // admin.shopicar.com reçoit aussi chaque création / mise à jour de fiche (JSON), sans rien changer au reste
    if (r.ok && j && j.ok && ['save', 'file', 'file-rm', 'profile-save'].includes(b.action)) {
      const car = b.car || {};
      queueAdmin(b.action === 'save' ? (j.created ? 'fiche.created' : 'fiche.updated') : b.action === 'profile-save' ? 'profil.updated' : b.action === 'file' ? 'fiche.file_added' : 'fiche.file_removed', {
        dossier_id: String(b.id || car.id || '') || null, demo: !!b.demo,
        ...(b.action === 'save' ? { data: car } : {}),
        ...(b.action === 'file' || b.action === 'file-rm' ? { file: { kind: b.kind || null, slot: b.slot || null, name: b.name || null, mime: b.mime || null } } : {}),
        ...(b.action === 'profile-save' ? { phone: b.phone || null, profile: b.profile || null } : {}),
      });
    }
    // Super Admin : état des offres (desk / 360inspek) ajouté à chaque lead, jamais bloquant
    if (r.ok && j && b.action === 'admin-leads' && Array.isArray(j.items)) { const ids = j.items.map((x) => x.id); const [m, ds] = await Promise.all([offersFor(ids), deskStatusFor(ids)]); for (const x of j.items) { x.offers360 = m[x.id] || null; x.desk = ds[x.id] || null; } }
    if (r.ok && j && b.action === 'admin-lead' && j.dossier) { const [m, h, ds] = await Promise.all([offersFor([j.dossier.app_car_id]), trackHistory([j.dossier.app_car_id], true).catch(() => ({})), deskStatusFor([j.dossier.app_car_id])]); j.offers360 = m[j.dossier.app_car_id] || null; j.desk = ds[j.dossier.app_car_id] || null; j.tracking = h[j.dossier.app_car_id] || null; }
    if (r.status >= 500) reportError('sauvegarde-dossier', `/api/dossier (${b.action})`, `HTTP ${r.status} : ${(j && j.error) || ''}`);
    res.setHeader('cache-control', 'private, no-store');
    return res.status(r.status).json(j);
  } catch (e) {
    reportError('sauvegarde-dossier', `/api/dossier (${b.action})`, e);
    return res.status(502).json({ error: 'Service indisponible' });
  }
}
