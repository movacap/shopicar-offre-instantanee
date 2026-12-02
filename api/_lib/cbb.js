// Canadian Black Book (CBB) : versions et options (« add/deducts ») d'un NIV, plus la valeur wholesale CBB.
// Option B (nov. 2026) : nos comparables restent la base du prix. CBB sert à :
//   1) ajuster le prix selon les options de l'auto (identifiées par le NIV ou confirmées par le client);
//   2) garde-fou : si notre valeur wholesale s'écarte trop de celle de CBB, l'auto passe à Julia en direct.
// Inactif tant que CBB_API_URL n'est pas défini dans Vercel : l'app fonctionne alors exactement comme avant.
//
// Variables Vercel :
//   CBB_API_URL       gabarit de l'URL, ex. https://service.canadianblackbook.com/UsedCarWS/CanUsedAPI/UsedVehicle/VIN/{vin}?kilometres={km}&province={province}&country=C
//                     ({vin}, {km} et {province} sont remplacés; sans {vin}, ?vin=… est ajouté)
//   CBB_USERNAME + CBB_PASSWORD   authentification Basic
//   ou CBB_API_KEY (+ CBB_API_KEY_HEADER, par défaut « Authorization » → « Bearer <clé> »)
//   CBB_PROVINCE      par défaut QC
// Réponse CBB (Canadian Used Car Web API, vérifiée le 2 déc. 2026) : used_vehicles.used_vehicle_list[], une entrée par version.
// Selon l'abonnement, les valeurs sont wholesale (*_whole_avg) ou d'échange (*_tradein_avg). Le compte Shopicar_API_Trade
// donne les valeurs d'échange : les champs wholesale reviennent null. adjusted_*_avg inclut déjà km, région et options « auto ».
// add_deduct_list[] : { uoc, name, avg, auto: Y|N|M|D } (Y/M/D = déjà inclus dans adjusted_*).
// La lecture de la réponse reste tolérante. Vérifier avec /api/cbb?vin=… (Super Admin)
// dès que l'accès est actif : la réponse brute et la lecture normalisée y sont affichées côte à côte.
import { get, put } from '@vercel/blob';

const TTL_MS = 24 * 3600 * 1000; // valeurs CBB mises à jour chaque jour

export const cbbEnabled = () => !!String(process.env.CBB_API_URL || '').trim();

const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null; };
const first = (o, keys) => { for (const k of keys) { const n = num(o && o[k]); if (n !== null) return n; } return null; };
const yes = (v) => v === true || /^(y|yes|true|1|oui|m|d)$/i.test(String(v ?? '').trim()); // CBB : Y, M et D = déjà appliqué

function buildRequest(vin, km) {
  const tpl = String(process.env.CBB_API_URL || '').trim();
  const prov = String(process.env.CBB_PROVINCE || 'QC').trim();
  let url = tpl.replace(/\{vin\}/gi, encodeURIComponent(vin)).replace(/\{km\}|\{mileage\}/gi, String(km || 0)).replace(/\{province\}/gi, encodeURIComponent(prov));
  if (!/\{vin\}/i.test(tpl)) url += (url.includes('?') ? '&' : '?') + 'vin=' + encodeURIComponent(vin);
  const headers = { accept: 'application/json' };
  const u = process.env.CBB_USERNAME, p = process.env.CBB_PASSWORD, k = String(process.env.CBB_API_KEY || '').trim();
  if (u && p) headers.authorization = 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64');
  else if (k) { const h = String(process.env.CBB_API_KEY_HEADER || 'Authorization').trim(); headers[h.toLowerCase()] = /^authorization$/i.test(h) ? `Bearer ${k}` : k; }
  return { url, headers };
}

/* Trouve la liste des véhicules dans la réponse, peu importe l'emballage (used_vehicles.used_vehicle_list, vehicles, tableau…). */
function findVehicles(j, depth = 0) {
  if (!j || depth > 5) return [];
  if (Array.isArray(j)) {
    if (j.length && j.every((x) => x && typeof x === 'object') && j.some((x) => 'uvc' in x || 'series' in x || 'add_deduct_list' in x || 'model_year' in x || 'trim' in x)) return j;
    for (const x of j) { const r = findVehicles(x, depth + 1); if (r.length) return r; }
    return [];
  }
  if (typeof j === 'object') {
    if (('uvc' in j || 'series' in j) && ('make' in j || 'model' in j)) return [j];
    for (const v of Object.values(j)) { const r = findVehicles(v, depth + 1); if (r.length) return r; }
  }
  return [];
}
const findList = (o, keys) => { for (const k of keys) if (Array.isArray(o && o[k])) return o[k]; for (const v of Object.values(o || {})) if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of keys) if (Array.isArray(v[k])) return v[k]; return []; };

/** Réponse CBB → { trims: [{ uvc, series, style, wholesale, kmAdj, options: [{ code, name, auto, amount }] }] }. Montants wholesale « moyen ». */
export function normalizeCbb(j) {
  const trims = findVehicles(j).map((x) => {
    const options = findList(x, ['add_deduct_list', 'add_deducts', 'adddeducts', 'options', 'option_list']).map((o) => ({
      code: String(o.uoc ?? o.code ?? o.option_code ?? o.id ?? o.name ?? '').trim().slice(0, 40),
      name: String(o.name ?? o.description ?? o.option_name ?? '').trim().slice(0, 80),
      auto: yes(o.auto ?? o.vin_decoded ?? o.selected ?? o.is_auto ?? o.included),
      amount: Math.round(first(o, ['whole_avg', 'wholesale_avg', 'avg', 'average', 'wholesale', 'whole_average', 'amount', 'value']) ?? 0),
    })).filter((o) => o.code && o.name);
    const baseW = first(x, ['base_whole_avg', 'whole_avg', 'wholesale_avg', 'base_wholesale_avg', 'wholesale_average', 'wholesale']) ?? (x.wholesale && first(x.wholesale, ['avg', 'average']));
    const baseT = first(x, ['base_tradein_avg']);
    const kind = baseW ? 'wholesale' : baseT ? 'tradein' : null; // valeur de gros si l'abonnement la donne, sinon valeur d'échange
    const base = baseW || baseT;
    const sfx = kind === 'tradein' ? 'tradein_avg' : 'whole_avg';
    return {
      kind,
      adjusted: Math.round(first(x, [`adjusted_${sfx}`]) ?? 0) || null, // km + région + options auto déjà inclus
      uvc: String(x.uvc ?? x.id ?? '').slice(0, 30),
      series: String(x.series ?? x.trim ?? '').trim().slice(0, 60),
      style: String(x.style ?? x.body_style ?? '').trim().slice(0, 60),
      wholesale: base ? Math.round(base) : null,
      kmAdj: Math.round(first(x, [`mileage_${sfx}`, 'mileage_adjustment_avg', 'mileage_adj_avg', 'mileage_wholesale_avg']) ?? 0),
      regional: Math.round(first(x, [`regional_${sfx}`]) ?? 0),
      options,
    };
  }).filter((t) => t.series || t.wholesale);
  return { trims: trims.slice(0, 20) };
}

/** Données CBB pour un NIV (cache 24 h par NIV + tranche de 5 000 km). Jamais bloquant : null en cas d'échec. */
export async function getCbb(vin, km, { raw = false } = {}) {
  if (!cbbEnabled()) return null;
  const v = String(vin || '').toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, ''); if (v.length !== 17) return null;
  const kmN = Math.max(0, Math.round(+String(km ?? '').replace(/[^\d]/g, '') || 0));
  const path = `cbb/v2/${v}-${Math.floor(kmN / 5000)}.json`;
  if (!raw && process.env.BLOB_READ_WRITE_TOKEN) {
    try { const r = await get(path, { access: 'private', useCache: false }); if (r && r.stream) { const hit = await new Response(r.stream).json(); if (Date.now() - hit.at < TTL_MS) return hit.data; } } catch (e) { /* pas en cache */ }
  }
  try {
    const { url, headers } = buildRequest(v, kmN);
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) { /* pas du JSON */ }
    if (!r.ok || !j) { console.warn('[cbb] réponse', r.status, text.slice(0, 300)); return raw ? { status: r.status, body: text.slice(0, 5000), data: null } : null; }
    const data = normalizeCbb(j);
    if (data.trims.length && process.env.BLOB_READ_WRITE_TOKEN) { try { await put(path, JSON.stringify({ at: Date.now(), data }), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }); } catch (e) { /* cache facultatif */ } }
    return raw ? { status: r.status, body: j, data } : data;
  } catch (e) { console.warn('[cbb]', e?.message || e); return raw ? { status: 0, body: String(e?.message || e), data: null } : null; }
}

const squash = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Version CBB qui correspond à la version choisie (sinon la seule version, sinon null). */
export function pickTrim(cbb, trim) {
  const list = (cbb && cbb.trims) || []; if (!list.length) return null;
  if (list.length === 1) return list[0];
  const t = squash(trim); if (!t) return null;
  return list.find((x) => squash(x.series) === t)
    || list.find((x) => squash(`${x.series} ${x.style}`).startsWith(t) || (squash(x.series).length >= 2 && t.startsWith(squash(x.series))))
    || null;
}

/* Noms d'options en français pour le client (les plus courants). Le reste garde le nom CBB. */
const FR = [[/moon\s*roof|sun\s*roof|power roof/i, 'Toit ouvrant'], [/panoram/i, 'Toit panoramique'], [/navigation|nav\b/i, 'Système de navigation'],
  [/leather/i, 'Sièges en cuir'], [/heated.*(wheel|steering)/i, 'Volant chauffant'], [/ventilat|cooled seat/i, 'Sièges ventilés'], [/heated seat/i, 'Sièges chauffants'],
  [/power (lift|tail)gate/i, 'Hayon électrique'], [/remote start/i, 'Démarreur à distance'], [/tow/i, 'Ensemble remorquage'], [/third row|3rd row/i, '3e rangée de sièges'],
  [/premium (audio|sound)|bose|harman|jbl|bang|mark levinson|burmester/i, 'Système audio haut de gamme'], [/adaptive cruise/i, 'Régulateur de vitesse adaptatif'],
  [/rear (seat )?(dvd|entertainment)/i, 'Divertissement arrière'], [/4wd|4x4|four wheel/i, '4x4'], [/awd|all wheel/i, 'Traction intégrale'],
  [/running board/i, 'Marchepieds'], [/bed liner|bedliner/i, 'Doublure de caisse'], [/tonneau/i, 'Couvre-caisse'], [/head.?up/i, 'Affichage tête haute'],
  [/360|surround view|bird/i, 'Caméra 360°'], [/technology|tech pk|tech pkg|tech package/i, 'Groupe Technologie'], [/sport pk|sport pkg|sport package/i, 'Groupe Sport'],
  [/premium pk|premium pkg|premium package/i, 'Groupe Premium'], [/winter pk|cold weather/i, 'Groupe Hiver'], [/alloy|wheels/i, 'Jantes en alliage d\'origine']];
export const optionLabel = (name) => { const f = FR.find(([re]) => re.test(name)); return f ? `${f[1]}` : name; };

/** Options à montrer au client : celles identifiées par le NIV (déjà incluses) et les ajouts de valeur notable à confirmer. Sans montants. */
export function clientOptions(t, minAmount) {
  if (!t) return { detectees: [], aConfirmer: [] };
  const seen = new Set(); const uniq = (o) => { const k = optionLabel(o.name); if (seen.has(k)) return false; seen.add(k); return true; };
  const detectees = t.options.filter((o) => o.auto && o.amount > 0).filter(uniq).map((o) => ({ code: o.code, label: optionLabel(o.name) }));
  const aConfirmer = t.options.filter((o) => !o.auto && o.amount >= minAmount).sort((a, b) => b.amount - a.amount).filter(uniq).slice(0, 10).map((o) => ({ code: o.code, label: optionLabel(o.name) }));
  return { detectees, aConfirmer };
}

/**
 * Ajustement de prix selon les options (CBB).
 * - Options identifiées par le NIV (auto) : toujours appliquées, ajouts ou retraits.
 * - Options confirmées par le client : seulement les ajouts proposés (montant >= minAmount).
 * Chaque montant CBB est appliqué à optPct % : nos comparables de la même version ont déjà, en moyenne, une partie de ces options.
 * Retour : lignes pour les ajustements (libellé client) + valeur wholesale CBB complète (base + km + options à 100 %) pour le garde-fou.
 */
export function cbbAdjust(t, chosenCodes, { optPct = 50, minAmount = 300 } = {}) {
  if (!t) return { lignes: [], total: 0, cbbValue: null, cbbKind: null, details: [] };
  const chosen = new Set((Array.isArray(chosenCodes) ? chosenCodes : []).map(String));
  const applied = t.options.filter((o) => o.amount && (o.auto || (chosen.has(o.code) && o.amount >= minAmount)));
  const r50 = (n) => Math.round(n / 50) * 50;
  const details = applied.map((o) => ({ code: o.code, name: o.name, auto: o.auto, cbb: o.amount, applique: r50(o.amount * optPct / 100) }));
  const lignes = details.filter((d) => d.applique).map((d) => ({ libelle: `${optionLabel(d.name)}${d.auto ? ' (identifié par le NIV)' : ''}`, montant: d.applique, option: true }));
  const total = lignes.reduce((s, x) => s + x.montant, 0);
  // Valeur CBB complète pour le garde-fou (options à 100 %) : adjusted_* (km, région, options auto) + options confirmées par le client
  const declared = applied.filter((o) => !o.auto).reduce((s, o) => s + o.amount, 0);
  const cbbValue = t.adjusted ? Math.round(t.adjusted + declared)
    : t.wholesale ? Math.round(t.wholesale + (t.kmAdj || 0) + (t.regional || 0) + applied.reduce((s, o) => s + o.amount, 0)) : null;
  return { lignes, total, cbbValue, cbbKind: t.kind || 'wholesale', details };
}
