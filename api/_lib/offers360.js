// Super Admin « Leads entrants » : état et historique des offres de chaque dossier (offres officielles de desk, contre-offres,
// acceptations, validations), lus dans 360inspek par la fonction shopicar_admin_offers (lecture seule, protégée par SHOPICAR_LEAD_SECRET).
const INSPEK = 'https://mffgahqikvvqdhblfrfn.supabase.co';
const INSPEK_KEY = 'sb_publishable_fiZkfGOyJBik7z0s9fIreQ_eA_sbfXx';

export async function offersFor(carIds) {
  const secret = process.env.SHOPICAR_LEAD_SECRET;
  const ids = [...new Set((carIds || []).filter((x) => typeof x === 'string' && x))].slice(0, 200);
  if (!secret || !ids.length) return {};
  try {
    const r = await fetch(`${INSPEK}/rest/v1/rpc/shopicar_admin_offers`, { method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { apikey: INSPEK_KEY, authorization: `Bearer ${INSPEK_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_secret: secret, p_car_ids: ids }) });
    if (!r.ok) { console.warn('[offres 360]', r.status, (await r.text().catch(() => '')).slice(0, 200)); return {}; }
    const j = await r.json(); return j && typeof j === 'object' ? j : {};
  } catch (e) { console.warn('[offres 360]', e?.message || e); return {}; }
}
