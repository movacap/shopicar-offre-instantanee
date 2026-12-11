// Réglages du parcours rapide — Super Admin seulement (en-tête x-admin-key).
// GET : réglages actuels + valeurs par défaut. POST { settings } : enregistre (Vercel Blob privé).
import { isAdminReq } from './_lib/admin.js';
import { DEFAULTS, loadSettings, saveSettings } from './_lib/settings.js';

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  // Public (client) : seulement le frais de cueillette, rien d'autre des réglages
  if (req.method === 'GET' && req.query && req.query.public === '1') {
    try { const s = await loadSettings(); return res.status(200).json({ pickupFee: s.pickupFee, weeklyMode: s.weeklyMode }); }
    catch (e) { return res.status(200).json({ pickupFee: DEFAULTS.pickupFee }); }
  }
  if (!(await isAdminReq(req))) return res.status(403).json({ error: 'Super Admin seulement' });
  try {
    if (req.method === 'GET') return res.status(200).json({ ok: true, settings: await loadSettings(), defaults: DEFAULTS });
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      return res.status(200).json({ ok: true, settings: await saveSettings(b.settings || {}) });
    }
    return res.status(405).json({ error: 'GET ou POST seulement' });
  } catch (e) {
    console.error('[settings]', e?.message || e);
    return res.status(e.status || 500).json({ error: e?.message || 'erreur' });
  }
}
