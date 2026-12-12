// Réglages du parcours rapide (« Cette offre me convient »), modifiables par le Super Admin dans l'app.
// Gardés dans Vercel Blob privé (settings/fast-track.json). Sans fichier ou sans Blob : valeurs par défaut ci-dessous.
import { get, put } from '@vercel/blob';
import { PRICING } from './pricing.js';

const PATH = 'settings/fast-track.json';
const TTL_MS = 20 * 1000; // une modification est prise en compte en moins de 20 secondes

export const DEFAULTS = {
  maxAge: 10,            // années modèle maximum (ex. 10 → 2016 et plus en 2026)
  maxKm: 200000,
  minOffer: 3000,
  maxOffer: 60000,
  useComfortList: false, // nov. 2026 : liste désactivée par défaut, toutes les marques passent (sauf luxe et camionnettes) si âge/km/prix conviennent
  listV2: true,          // marqueur : les réglages enregistrés avant nov. 2026 (liste activée) ne sont plus repris pour cette case
  comfort: {
    honda: ['civic', 'cr-v', 'accord', 'hr-v', 'fit'],
    toyota: ['rav4', 'corolla', 'camry', 'c-hr', 'prius'],
    tesla: ['model 3', 'model y'],
    mazda: ['mazda3', '3', 'cx-3', 'cx-30', 'cx-5'],
    hyundai: ['elantra', 'kona', 'tucson'],
    kia: ['forte', 'seltos', 'soul'],
    subaru: ['crosstrek', 'impreza', 'forester'],
    volkswagen: ['golf', 'jetta'],
    nissan: ['rogue'],
  },
  soumission: {}, // déc. 2026 : modèles qui affichent l'offre initiale sans acceptation directe → photos + dommages + soumissions des acheteurs (Julia en direct)
  luxury: ['bmw', 'mercedes', 'mercedes-benz', 'audi', 'porsche', 'lexus', 'land rover', 'range rover', 'jaguar', 'maserati', 'genesis', 'cadillac', 'lincoln', 'infiniti', 'acura', 'volvo', 'alfa romeo', 'bentley', 'rolls-royce', 'ferrari', 'lamborghini', 'aston martin', 'mclaren', 'lotus', 'lucid', 'rivian', 'polestar'],
  pickupsToJulia: true,
  compsModel: 'sonnet', // déc. 2026 : modèle AI de la recherche de comparables (« sonnet » ou « opus »)
  requireKnownTrim: true,
  tires2Lt12: PRICING.TIRES2_LT12, tires2_1to3: PRICING.TIRES2_1TO3, tires2Old: PRICING.TIRES2_OLD, // déc. 2026 : montant ajouté pour un 2e ensemble de pneus, selon l'âge déclaré
  // Offres dynamiques (déc. 2026) : actualisation hebdomadaire. weeklyMode : off (arrêt d'urgence), shadow (calcul sans rien montrer ni envoyer), live (visible au client)
  weeklyMode: 'shadow', weeklyMaxUp: 1000, weeklyMaxDown: 1500, weeklyMinComps: 4, weeklyFullSearchDays: 28,
  pickupFee: 150, // déc. 2026 : frais de cueillette quand on va chercher l'auto à l'adresse du client (déduits du paiement)
  // Déc. 2026 : personnes qui reçoivent le texto « RAPPEL DEMANDÉ par le client » (Super Admin → Notifications). Liste vide = renvoi de la ligne Shopicar.
  notify: [{ nom: 'Marc', cell: '+15145180879', active: true }],
  dropoff: [], // déc. 2026 : points de dépôt Shopicar (drop-off) gérés par le Super Admin : { nom, adresse, ville, postal, tel, heures }
  // Marge Shopicar (Super Admin) : frais Shopicar et écart détail → wholesale. Valeurs par défaut = PRICING (api/_lib/pricing.js)
  feeMin: PRICING.FEE_MIN, feeMax: PRICING.FEE_MAX, feeLowAt: PRICING.FEE_LOW_AT, feeHighAt: PRICING.FEE_HIGH_AT,
  spreadMin: PRICING.SPREAD_MIN,
  spreadForte: PRICING.SPREAD_PCT.forte, spreadNormale: PRICING.SPREAD_PCT.normale, spreadFaible: PRICING.SPREAD_PCT.faible,
  fewCompsN: PRICING.FEW_COMPS_N, fewCompsPts: PRICING.FEW_COMPS_PTS, spreadModelTxt: PRICING.SPREAD_MODEL_TXT, spreadPriceTxt: PRICING.SPREAD_PRICE_TXT,
  carfaxPct: PRICING.CARFAX_PCT, carfaxCapPct: PRICING.CARFAX_CAP_PCT, vgaPct: PRICING.VGA_PCT,
  condExcellentPct: PRICING.COND_EXCELLENT_PCT, condTresBonPct: PRICING.COND_TRESBON_PCT, condPassablePct: PRICING.COND_PASSABLE_PCT, condPassableMin: PRICING.COND_PASSABLE_MIN, condMauvaisPct: PRICING.COND_MAUVAIS_PCT, condMauvaisMin: PRICING.COND_MAUVAIS_MIN,
  luxMarginMin: PRICING.LUX_MARGIN_MIN, luxMarginMakes: PRICING.LUX_MARGIN_MAKES,
  cbbOptPct: PRICING.CBB_OPT_PCT, cbbOptMin: PRICING.CBB_OPT_MIN, cbbGuardPct: PRICING.CBB_GUARD_PCT,
  spreadRecentForte: PRICING.SPREAD_PCT_RECENT.forte, spreadRecentNormale: PRICING.SPREAD_PCT_RECENT.normale, spreadRecentFaible: PRICING.SPREAD_PCT_RECENT.faible,
};
const PRICE_KEYS = [['feeMin', 0, 20000], ['feeMax', 0, 20000], ['feeLowAt', 0, 500000], ['feeHighAt', 0, 1000000], ['spreadMin', 0, 50000],
  ['spreadForte', 0, 60], ['spreadNormale', 0, 60], ['spreadFaible', 0, 60], ['spreadRecentForte', 0, 60], ['spreadRecentNormale', 0, 60], ['spreadRecentFaible', 0, 60], ['carfaxPct', 0, 100], ['carfaxCapPct', 0, 100], ['vgaPct', 0, 100], ['fewCompsN', 0, 50], ['fewCompsPts', 0, 50], ['cbbOptPct', 0, 100], ['cbbOptMin', 0, 10000], ['cbbGuardPct', 0, 100], ['condExcellentPct', 0, 30], ['condTresBonPct', 0, 30], ['condPassablePct', 0, 60], ['condPassableMin', 0, 20000], ['condMauvaisPct', 0, 80], ['condMauvaisMin', 0, 50000], ['luxMarginMin', 0, 100000], ['pickupFee', 0, 5000], ['tires2Lt12', 0, 10000], ['tires2_1to3', 0, 10000], ['tires2Old', 0, 10000], ['weeklyMaxUp', 0, 20000], ['weeklyMaxDown', 0, 50000], ['weeklyMinComps', 1, 15], ['weeklyFullSearchDays', 7, 120]];

const num = (v, d, lo, hi) => { if (v === undefined || v === null || String(v).trim() === '') return d; const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : d; };
const words = (a) => (Array.isArray(a) ? a : String(a || '').split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 80);

/* Nettoie ce qui arrive de l'écran Super Admin (ou du fichier) : jamais de valeur invalide dans le calcul. */
export function sanitize(s = {}) {
  const D = DEFAULTS; const out = {
    maxAge: num(s.maxAge, D.maxAge, 0, 40),
    maxKm: num(s.maxKm, D.maxKm, 0, 1000000),
    minOffer: num(s.minOffer, D.minOffer, 0, 500000),
    maxOffer: num(s.maxOffer, D.maxOffer, 0, 1000000),
    useComfortList: s.listV2 && s.useComfortList !== undefined ? !!s.useComfortList : D.useComfortList,
    listV2: true,
    luxury: s.luxury === undefined ? D.luxury : words(s.luxury),
    luxMarginMakes: s.luxMarginMakes === undefined ? D.luxMarginMakes : words(s.luxMarginMakes),
    compsModel: ['sonnet', 'opus'].includes(s.compsModel) ? s.compsModel : D.compsModel,
    weeklyMode: ['off', 'shadow', 'live'].includes(s.weeklyMode) ? s.weeklyMode : D.weeklyMode,
    pickupsToJulia: s.pickupsToJulia === undefined ? D.pickupsToJulia : !!s.pickupsToJulia,
    requireKnownTrim: s.requireKnownTrim === undefined ? D.requireKnownTrim : !!s.requireKnownTrim,
    comfort: {},
    soumission: {},
    dropoff: sanitizeDropoff(s.dropoff === undefined ? D.dropoff : s.dropoff),
    notify: sanitizeNotify(s.notify === undefined ? D.notify : s.notify),
  };
  const src = s.comfort && typeof s.comfort === 'object' ? s.comfort : D.comfort;
  for (const [make, models] of Object.entries(src).slice(0, 80)) { const k = String(make).trim().toLowerCase(); const m = words(models); if (k && m.length) out.comfort[k] = m; }
  const srcS = s.soumission && typeof s.soumission === 'object' ? s.soumission : D.soumission;
  for (const [make, models] of Object.entries(srcS).slice(0, 80)) { const k = String(make).trim().toLowerCase(); const m = words(models); if (k && m.length) out.soumission[k] = m; }
  if (out.maxOffer < out.minOffer) out.maxOffer = out.minOffer;
  for (const [k, lo, hi] of PRICE_KEYS) out[k] = num(s[k], D[k], lo, hi);
  for (const k of ['spreadModelTxt', 'spreadPriceTxt']) out[k] = s[k] === undefined ? D[k] : String(s[k] || '').slice(0, 6000);
  if (out.feeMax < out.feeMin) out.feeMax = out.feeMin;
  if (out.feeHighAt <= out.feeLowAt) out.feeHighAt = out.feeLowAt + 1000;
  return out;
}

/* Notifications (déc. 2026) : nom + cellulaire (format +1XXXXXXXXXX), sans doublon. */
export function e164(v) { const d = String(v ?? '').replace(/\D/g, ''); return d.length === 10 ? '+1' + d : d.length === 11 && d[0] === '1' ? '+' + d : null; }
export function sanitizeNotify(list) {
  const seen = new Set(); const out = [];
  for (const a of Array.isArray(list) ? list.slice(0, 30) : []) {
    if (!a || typeof a !== 'object') continue;
    const cell = e164(a.cell); if (!cell || seen.has(cell)) continue; seen.add(cell);
    out.push({ nom: String(a.nom ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), cell, active: a.active === undefined ? true : !!a.active });
  }
  return out;
}

/* Points de dépôt : nom et adresse obligatoires; id stable tiré du nom et du code postal. */
const txt = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export function sanitizeDropoff(list) {
  const seen = new Set(); const out = [];
  for (const a of Array.isArray(list) ? list.slice(0, 200) : []) {
    if (!a || typeof a !== 'object') continue;
    const nom = txt(a.nom, 100), adresse = txt(a.adresse, 160), ville = txt(a.ville, 80);
    const postal = txt(a.postal, 7).toUpperCase().replace(/^([A-Z]\d[A-Z])\s*(\d[A-Z]\d)$/, '$1 $2');
    const company_id = /^[0-9a-f-]{36}$/.test(String(a.company_id || '')) ? String(a.company_id) : null;
    // Agent du réseau (agent.shopicar.com) : gardé même sans adresse (désactivé tant que l'adresse manque)
    if (!nom || (!adresse && !company_id)) continue;
    let id = company_id || (nom + '-' + postal).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'agent';
    while (seen.has(id)) id += '-2'; seen.add(id);
    const logo = /^https:\/\//.test(String(a.logo || '')) ? String(a.logo).slice(0, 500) : null;
    out.push({ id, company_id, logo, nom, adresse, ville, province: txt(a.province, 2).toUpperCase(), postal, tel: txt(a.tel, 30), email: txt(a.email, 120), heures: txt(a.heures, 120), active: a.active === undefined ? !!adresse : !!a.active }); // actif même si l'adresse est encore à compléter (le client voit alors « adresse confirmée avant le rendez-vous »)
  }
  return out;
}

let cache = null, cacheAt = 0;
export async function loadSettings() {
  if (cache && Date.now() - cacheAt < TTL_MS) return cache;
  let raw = null;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    try { const r = await get(PATH, { access: 'private', useCache: false }); if (r && r.stream) raw = await new Response(r.stream).json(); }
    catch (e) { /* pas encore de réglages : valeurs par défaut */ }
  }
  cache = sanitize(raw ? raw.settings || raw : {}); cacheAt = Date.now();
  return cache;
}

export async function saveSettings(s) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw Object.assign(new Error('BLOB_READ_WRITE_TOKEN manque dans Vercel'), { status: 503 });
  const clean = sanitize(s);
  await put(PATH, JSON.stringify({ settings: clean, updatedAt: Date.now() }), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' });
  cache = clean; cacheAt = Date.now();
  return clean;
}

/* Paramètres de prix (PRICING) avec la marge réglée par le Super Admin. */
export function pricingFrom(s) {
  const x = sanitize(s || {});
  return { ...PRICING, FEE_MIN: x.feeMin, FEE_MAX: x.feeMax, FEE_LOW_AT: x.feeLowAt, FEE_HIGH_AT: x.feeHighAt, SPREAD_MIN: x.spreadMin, LUX_MARGIN_MIN: x.luxMarginMin, LUX_MARGIN_MAKES: x.luxMarginMakes, CARFAX_PCT: x.carfaxPct, CARFAX_CAP_PCT: x.carfaxCapPct, VGA_PCT: x.vgaPct, TIRES2_LT12: x.tires2Lt12, TIRES2_1TO3: x.tires2_1to3, TIRES2_OLD: x.tires2Old, FEW_COMPS_N: x.fewCompsN, FEW_COMPS_PTS: x.fewCompsPts, SPREAD_MODEL_TXT: x.spreadModelTxt, SPREAD_PRICE_TXT: x.spreadPriceTxt,
    COND_EXCELLENT_PCT: x.condExcellentPct, COND_TRESBON_PCT: x.condTresBonPct, COND_PASSABLE_PCT: x.condPassablePct, COND_PASSABLE_MIN: x.condPassableMin, COND_MAUVAIS_PCT: x.condMauvaisPct, COND_MAUVAIS_MIN: x.condMauvaisMin,
    CBB_OPT_PCT: x.cbbOptPct, CBB_OPT_MIN: x.cbbOptMin, CBB_GUARD_PCT: x.cbbGuardPct,
    SPREAD_PCT: { forte: x.spreadForte, normale: x.spreadNormale, faible: x.spreadFaible },
    SPREAD_PCT_RECENT: { forte: x.spreadRecentForte, normale: x.spreadRecentNormale, faible: x.spreadRecentFaible } };
}
