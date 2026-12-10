// admin.shopicar.com : chaque création ou mise à jour d'une fiche de l'app (ai.shopicar.com / shopicar.com/garage) lui est AUSSI envoyée en JSON.
// N'affecte rien d'autre (desk.shopicar.com et 360inspek restent inchangés). Inactif tant que ADMIN_WEBHOOK_URL n'est pas configuré dans Vercel.
//   ADMIN_WEBHOOK_URL    adresse de réception d'admin.shopicar.com
//   ADMIN_WEBHOOK_KEY    clé fournie par admin.shopicar.com
//   ADMIN_WEBHOOK_HEADER nom de l'en-tête de la clé (défaut : x-api-key; « Authorization » → « Bearer <clé> »)
const STRIP = new Set(['slots', 'dmg', 'photos', 'photoBlobs', 'dbKey', 'key']);

function clean(car) {
  const out = {};
  for (const [k, v] of Object.entries(car || {})) if (!STRIP.has(k)) out[k] = v;
  const s = JSON.stringify(out);
  return s.length > 200000 ? { id: car && car.id, trop_gros: true } : JSON.parse(s);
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
