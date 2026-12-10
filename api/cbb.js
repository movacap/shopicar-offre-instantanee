// Super Admin seulement (en-tête x-admin-key) : réponse brute de Canadian Black Book pour un NIV, et lecture normalisée.
// Sert à vérifier la lecture des champs dès que l'accès CBB est actif : GET /api/cbb?vin=…&km=…
import { isAdminReq } from './_lib/admin.js';
import { cbbEnabled, getCbb } from './_lib/cbb.js';

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (!(await isAdminReq(req))) return res.status(403).json({ error: 'Super Admin seulement' });
  if (!cbbEnabled()) return res.status(200).json({ ok: false, error: 'CBB inactif : ajouter CBB_API_URL (et l\'authentification) dans Vercel' });
  const vin = String((req.query && req.query.vin) || '').toUpperCase();
  const r = await getCbb(vin, req.query && req.query.km, { raw: true });
  return res.status(200).json({ ok: !!(r && r.data && r.data.trims.length), status: r && r.status, normalise: r && r.data, brut: r && r.body });
}
