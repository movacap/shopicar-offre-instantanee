// Lien partenaire (ex. OK Pneus Hamel) : nom et logo du distributeur pour l'en-tête aux deux logos.
// Le jeton est celui du lien ou QR du partenaire dans 360inspek (intake_links.token); la fonction shopicar-lead vérifie
// qu'il est actif et qu'il appartient à un distributeur du réseau Shopicar.
const FN = 'https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-lead';

export default async function handler(req, res) {
  const token = String(req.query?.token || '');
  if (!/^[a-f0-9]{16,64}$/.test(token)) return res.status(404).json({ error: 'not_found' });
  const secret = process.env.SHOPICAR_LEAD_SECRET;
  if (!secret) return res.status(503).json({ error: 'SHOPICAR_LEAD_SECRET manque dans Vercel' });
  try {
    const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lead-secret': secret },
      body: JSON.stringify({ action: 'partner-info', partner: token }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    res.setHeader('cache-control', 'no-store');
    return res.status(r.ok ? 200 : 404).json(r.ok ? { ok: true, name: j.name || '', logo: j.logo || '' } : { error: 'not_found' });
  } catch (e) { return res.status(502).json({ error: 'Service indisponible' }); }
}
