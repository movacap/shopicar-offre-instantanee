// desk.shopicar.com : photos et documents qu'un client a téléversés dans Mon garage (stockage privé de la base Shopicar).
// Appelé seulement par le serveur du desk, avec le secret partagé SHOPICAR_LEAD_SECRET. Liens temporaires (24 h).
const FN = 'https://djvaddbeeascwteetdeq.supabase.co/functions/v1/offer-dossier';

export default async function handler(req, res) {
  res.setHeader('cache-control', 'private, no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Méthode non permise' });
  const lead = process.env.SHOPICAR_LEAD_SECRET; const db = process.env.OFFER_DB_SECRET;
  if (!lead || !db) return res.status(503).json({ error: 'config' });
  if (req.headers['x-lead-secret'] !== lead) return res.status(401).json({ error: 'unauthorized' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const id = String(b.app_car_id || '');
  if (!/^[\w-]{4,60}$/.test(id)) return res.status(400).json({ error: 'app_car_id invalide' });
  try {
    const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', 'x-db-secret': db }, body: JSON.stringify({ action: 'admin-lead', id }), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json({ error: j.error || 'erreur' });
    return res.status(200).json({ ok: true, files: (j.files || []).map((f) => ({ kind: f.kind, slot: f.slot, name: f.name, mime: f.mime, url: f.url, created_at: f.created_at })) });
  } catch (e) { return res.status(502).json({ error: 'Service indisponible' }); }
}
