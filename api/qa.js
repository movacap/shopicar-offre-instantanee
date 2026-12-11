// QA quotidienne de Mon garage (cron Vercel, chaque matin) : vérifie les pièces essentielles et texte le résultat à Marc.
// Coût : presque nul. Le calcul de test réutilise le cache des comparables (7 jours); une vraie recherche AI ne roule qu'environ une fois par semaine.
// Déclenchement : cron Vercel (en-tête Authorization: Bearer CRON_SECRET) ou un Super Admin connecté (GET /api/qa?sms=0 pour voir sans texto).
import { isAdminReq } from './_lib/admin.js';
import { loadSettings } from './_lib/settings.js';
import { valuate } from './_lib/valuation.js';
import { errorSummary, sms } from './_lib/ops.js';

const INSPEK = 'https://mffgahqikvvqdhblfrfn.supabase.co';
const INSPEK_KEY = 'sb_publishable_fiZkfGOyJBik7z0s9fIreQ_eA_sbfXx';
const SITE = 'https://www.shopicar.com';
// Auto de test : Honda Civic LX 2020, 113 000 km, très bon état (réponses types, sans données personnelles)
const TEST = {
  vin: '2HGFC2F50LH014384',
  vehicle: { year: 2020, make: 'Honda', model: 'Civic', trim: 'LX', body: 'Berline', drivetrain: 'Traction avant', transmission: 'Automatique', trims: ['LX', 'Sport'] },
  answers: { km: '113000', roulable: 'Oui', condition: 'Très bon', accidents: 'Aucun', titre: ['Rien à déclarer'], ext: ['Aucun dommage'], int: ['Aucun dommage'], voyants: ['Aucun voyant'],
    rouille: 'Aucune', modifs: ["Aucune, tout d'origine"], cles: '2 ou plus', mags: "D'origine", odeur: 'Non-fumeur, aucune odeur', pneus: '2 ensembles (été + hiver)', pneusAge: '1 à 3 ans',
    finance: 'Payée au complet', transaction: 'Vente seulement', transmission: 'Automatique', options: [], equipement: [], equipementNiv: [], postal: 'H2X 1Y4' },
};

async function check(name, fn) {
  const t0 = Date.now();
  try { const detail = await fn(); return { name, ok: true, ms: Date.now() - t0, detail: detail || '' }; }
  catch (e) { return { name, ok: false, ms: Date.now() - t0, detail: String(e?.message || e).slice(0, 160) }; }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  const cs = process.env.CRON_SECRET; const cron = cs && (req.headers.authorization === `Bearer ${cs}` || req.query.key === cs);
  if (!cron && !(await isAdminReq(req))) return res.status(403).json({ error: 'Super Admin seulement' });

  const results = await Promise.all([
    check('Page Mon garage', async () => {
      for (const p of ['/fr-ca/garage/', '/en-ca/garage/my-garage']) {
        const r = await fetch(SITE + p, { signal: AbortSignal.timeout(15000) }); const t = await r.text();
        must(r.ok && t.includes('PICKUP_FEE'), `${p} : HTTP ${r.status}`);
      }
      return '2 pages';
    }),
    check('Réglages Super Admin', async () => { const s = await loadSettings(); must(Number.isFinite(s.pickupFee), 'réglages illisibles'); return `cueillette ${s.pickupFee} $`; }),
    check('Clé Anthropic', async () => {
      const key = (process.env.ANTHROPIC_API_KEY || '').trim(); must(key, 'ANTHROPIC_API_KEY manquante');
      // 1 jeton : détecte aussi une limite de dépenses atteinte (coût négligeable)
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }) });
      const j = await r.json().catch(() => ({})); must(r.ok, `Anthropic ${r.status} : ${j?.error?.message || ''}`); return 'active';
    }),
    check('Calcul d\'offre (Civic 2020 test)', async () => {
      const v = await valuate({ vin: TEST.vin, vehicle: TEST.vehicle, answers: TEST.answers });
      const offer = v.calc && v.calc.offer; const n = ((v.market && (v.market.comps || v.market.listings)) || []).length;
      must(offer > 3000 && offer < 60000, `offre anormale : ${offer}`);
      return `${Math.round(offer).toLocaleString('fr-CA')} $ · ${n || '?'} comparables${v.market && v.market.cached ? ' (cache)' : ''}`;
    }),
    check('360Inspek (points de dépôt)', async () => {
      const r = await fetch(`${INSPEK}/rest/v1/rpc/shopicar_dropoff_points`, { method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { apikey: INSPEK_KEY, authorization: `Bearer ${INSPEK_KEY}`, 'content-type': 'application/json' }, body: '{}' });
      must(r.ok, `HTTP ${r.status}`); const j = await r.json(); return `${Array.isArray(j) ? j.length : 0} agents`;
    }),
    check('Base Shopicar + erreurs 24 h', async () => {
      const rows = await errorSummary(24); const tot = (rows || []).reduce((s, x) => s + Number(x.n || 0), 0);
      if (tot >= 5) throw new Error(`${tot} erreurs en 24 h : ` + rows.slice(0, 3).map((x) => `${x.kind} ×${x.n}`).join(', '));
      return `${tot} erreur(s) en 24 h`;
    }),
  ]);

  const bad = results.filter((r) => !r.ok);
  const day = new Date().toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', timeZone: 'America/Toronto' });
  const text = bad.length
    ? `🔴 QA Shopicar Mon garage (${day}) : ${bad.length} problème(s) à réparer.\n` + bad.map((r) => `• ${r.name} : ${r.detail}`).join('\n')
    : `✅ QA Shopicar Mon garage (${day}) : tout fonctionne (${results.length}/${results.length}). ` + results.filter((r) => /Calcul|erreur/.test(r.name)).map((r) => r.detail).join(' · ');
  const sent = req.query.sms === '0' ? false : await sms(text, { force: true });
  return res.status(200).json({ ok: !bad.length, sent, text, results });
}
