import { readCookie, AK_COOKIE } from './cookies.js';
// Annonces comparables au Québec pour un véhicule (fiches actives seulement), mises en cache 3 jours (Vercel Blob privé).
// Clé de cache : « squish VIN » (positions 1-8 + 10 : même modèle, version, moteur, année) + tranche de 50 000 km.
// Deux autos identiques reçoivent donc les mêmes comparables; le prix est ensuite calculé par api/_lib/pricing.js (sur le serveur seulement).
// Variables : ANTHROPIC_API_KEY, BLOB_READ_WRITE_TOKEN (store shopicar-market-cache).
import { get, put } from '@vercel/blob';
import { createHash } from 'node:crypto';
import { loadSettings } from './settings.js';

const TTL_MS = 3 * 24 * 3600 * 1000; // déc. 2026 : 3 jours (au lieu de 7) pour que les annonces gardées en cache restent actives
// Déc. 2026 : modèle choisi dans le Super Admin (Réglages → « Modèle pour les comparables »), Sonnet par défaut (coût bien plus bas)
const MODELS = { sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' };
// Résultat avec moins de 3 comparables : gardé 6 h seulement (évite de relancer une recherche complète à chaque nouvelle soumission)
const TTL_FEW_MS = 6 * 3600 * 1000;
// Attente maximale d'une recherche déjà en cours (lancée d'avance pendant le questionnaire)
const PENDING_WAIT_MS = 4 * 60 * 1000;

const squishVin = (vin) => { const v = String(vin || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return v.length === 17 ? v.slice(0, 8) + v[9] : ''; };

async function readCache(path) {
  try {
    const r = await get(path, { access: 'private', useCache: false });
    if (!r || !r.stream) return null;
    return await new Response(r.stream).json();
  } catch (e) { console.warn('[market] lecture cache', e?.message || e); return null; }
}

function parseJSON(text) {
  const s = String(text || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('réponse sans JSON');
  return JSON.parse(s.slice(a, b + 1));
}

async function searchComparables(key, v, km, vin, MODEL) {
  const car = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ');
  const today = new Date().toLocaleDateString('fr-CA', { year: 'numeric', month: 'long', day: 'numeric' });
  const prompt = `Date : ${today}. Trouve des annonces ACTUELLES de véhicules d'occasion à vendre au Québec (Canada) comparables à :
${car} | ${v.body || ''} | ${v.engine || ''} | ${v.drivetrain || ''} | environ ${km} km${vin ? ` | NIV ${vin}` : ''}

ÉTAPE 1 : VERSION EXACTE
- La version donnée vient de la base NHTSA, qui ne distingue pas toujours les éditions spéciales ou limitées.${vin ? `
- Cherche d'abord les 8 premiers caractères du NIV (« ${String(vin).slice(0, 8)} ») avec l'année pour confirmer la version exacte : édition spéciale ou limitée (ex. MINI John Cooper Works GP, Honda Civic Type R, Ford Raptor, Toyota TRD Pro, Porsche GT3, etc.), version haute performance ou version courante.` : ''}
- Ne change jamais la marque, le modèle ni l'année. Si rien ne confirme une édition particulière, garde la version donnée.

ÉTAPE 2 : TROUVER BEAUCOUP D'ANNONCES (objectif : 10 à 15, jamais moins de 6 si le marché en a)
- Fais PLUSIEURS recherches, une par source : CarGurus, AutoHebdo, AutoTrader, Otogo, Kijiji Autos, et les inventaires des concessionnaires du Québec (Ford, Toyota, etc. et concessionnaires multimarques). Varie les mots (« ${v.make} ${v.model} ${v.year} à vendre Québec », « ${v.model} ${v.year} usagé », « ${v.model} ${v.trim || ''} ${v.year} »).
- Les résultats de recherche sont souvent des PAGES DE RÉSULTATS (listes de plusieurs autos). OUVRE ces pages avec web_fetch, lis chaque annonce de la liste, puis suis le lien de chaque annonce jusqu'à SA FICHE (page de détail du véhicule) et ouvre-la pour confirmer prix, km, version et qu'elle est encore à vendre.
- Ne t'arrête pas à 1 ou 2 annonces : continue tant que tu n'as pas au moins 10 annonces ou que tu n'as pas vérifié toutes les sources.

ÉTAPE 3 : QUELLES ANNONCES GARDER, dans cet ordre
a) MÊME VERSION EXACTE (étape 1), même année (${v.year}) : "niveau_version": 0. Toujours en priorité.
b) S'il y en a moins de 6 : ajoute les VERSIONS VOISINES du même modèle et de la même année, avec le MÊME MOTEUR et la même traction (ex. pour une version de base : la version juste au-dessus). "niveau_version" = nombre de niveaux de finition d'écart : +1 = un niveau au-dessus (mieux équipée), -1 = un niveau en dessous, +2 / -2 au maximum. Jamais une version avec un autre moteur ni une édition spéciale ou de performance.
c) Seulement s'il y en a encore moins de 6 : ajoute l'année ${+v.year - 1} ou ${+v.year + 1} (même version d'abord, puis versions voisines).
- Une édition spéciale ou limitée se compare SEULEMENT à la même édition, jamais à une autre version. S'il y en a moins de 3 au Québec, élargis au reste du Canada et indique la province dans "ville".
- Kilométrage le plus proche possible de ${km} km, mais garde aussi les annonces plus loin en km : le serveur les ajuste.
- Prix affichés en dollars canadiens, avant taxes.
- CHAQUE annonce doit avoir dans "url" l'adresse de SA PROPRE FICHE (page de détail de ce véhicule précis), jamais une page de résultats de recherche, une liste d'inventaire, une catégorie ou la page d'accueil d'un concessionnaire. Si tu as trouvé l'annonce dans une liste, ouvre la liste et prends le lien de sa fiche.
- Seulement des annonces ACTIVES et RÉCENTES : véhicule encore à vendre (jamais « vendu », « sold », « vente en attente », « annonce expirée » ou « n'est plus disponible »), publiée ou mise à jour dans les 60 derniers jours. Indique la date de publication ou de mise à jour dans "date" (AAAA-MM-JJ) si elle est affichée, sinon "".
- Une même auto (même NIV ou même concessionnaire, prix et km) annoncée sur plusieurs sites ne compte qu'une fois.
- Rapporte les annonces telles qu'elles sont : n'invente rien, ne calcule aucun prix, ne fais aucune moyenne, n'ajuste rien (le serveur ajuste version, année et km).
- "demande" : vitesse de revente de ce modèle au Québec (forte = se revend très vite, ex. RAV4, Civic, Tacoma; faible = lent, ex. luxe qui se déprécie vite, modèle peu demandé). Un véhicule électrique populaire et récent (ex. Tesla Model Y, Model 3) n'est PAS « faible ».

Termine par UN SEUL objet JSON valide, rien après :
{"version_identifiee":"","edition_speciale":false,"comparables":[{"titre":"","annee":0,"version":"","niveau_version":0,"prix":0,"km":0,"ville":"","source":"","url":"","date":""}],"demande":"forte|normale|faible"}`;

  // Déc. 2026 : web_fetch permet d'ouvrir les pages de résultats (CarGurus, AutoHebdo, Otogo…) et de suivre chaque annonce
  // jusqu'à sa fiche. Avant, seule la recherche était permise : la plupart des annonces n'avaient pas de fiche et étaient retirées.
  const search = { type: 'web_search_20250305', name: 'web_search', max_uses: 10, user_location: { type: 'approximate', country: 'CA', region: 'Quebec', city: 'Montreal' } };
  const fetchTool = { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 20, max_content_tokens: 30000 };
  let withFetch = true;
  let convo = [{ role: 'user', content: prompt }]; let j;
  for (let turn = 0; turn < 8; turn++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', ...(withFetch ? { 'anthropic-beta': 'web-fetch-2025-09-10' } : {}) },
      body: JSON.stringify({ model: MODEL, max_tokens: 12000, messages: convo, tools: withFetch ? [search, fetchTool] : [search] }),
    });
    j = await r.json();
    // Si l'API refuse l'outil web_fetch, on refait la recherche sans lui plutôt que d'échouer.
    if (!r.ok && withFetch && r.status === 400 && /fetch|beta|tool/i.test(j?.error?.message || '')) { console.warn('[market] web_fetch refusé', j?.error?.message); withFetch = false; convo = [{ role: 'user', content: prompt }]; turn--; continue; }
    if (!r.ok) { const e = new Error(`Anthropic ${r.status} : ${j?.error?.message || 'erreur'}`); e.status = r.status; throw e; }
    if (j.stop_reason !== 'pause_turn') break;
    convo = [...convo, { role: 'assistant', content: j.content }];
  }
  const blocks = j.content || []; let start = 0;
  blocks.forEach((b, i) => { if (b.type === 'web_search_tool_result' || b.type === 'web_fetch_tool_result') start = i + 1; });
  let text = blocks.slice(start).filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (!text.trim()) text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const out = parseJSON(text);
  const comps = (out.comparables || [])
    .filter((x) => x && x.titre && +x.prix > 1000)
    .map((x) => ({ titre: String(x.titre).slice(0, 120), annee: Math.round(+x.annee || 0), version: String(x.version || '').slice(0, 60),
      niveau: Math.max(-3, Math.min(3, Math.round(+x.niveau_version || 0))),
      prix: Math.round(+x.prix), km: Math.round(+x.km || 0), ville: String(x.ville || '').slice(0, 40), source: String(x.source || '').slice(0, 40),
      url: /^https?:\/\//.test(x.url || '') ? String(x.url) : '', date: /^\d{4}-\d{2}-\d{2}$/.test(String(x.date || '')) ? String(x.date) : '' }))
    // Même auto annoncée sur plusieurs sites (même prix, même km) : une seule fois
    .filter((x, i, arr) => arr.findIndex((y) => (y.url && y.url === x.url) || (y.prix === x.prix && y.km && y.km === x.km)) === i)
    .slice(0, 20);
  const demande = ['forte', 'normale', 'faible'].includes(out.demande) ? out.demande : 'normale';
  const version = String(out.version_identifiee || '').slice(0, 80);
  return { comps, demande, version, special: out.edition_speciale === true };
}

/* ---- Fiches des comparables : seulement des pages de détail actives et récentes (déc. 2026) ----
 1) Format : l'URL doit être la fiche d'un véhicule (identifiant d'annonce ou NIV), pas une recherche, une liste ou une catégorie.
 2) Vérification par le serveur : fiche introuvable (404/410), redirigée vers une recherche ou une liste, ou marquée vendue/expirée → retirée.
    Les sites qui bloquent les robots (403, Cloudflare, délai) ne peuvent pas être vérifiés : la fiche est gardée si son format est bon.
 3) Date affichée de plus de 60 jours → retirée. */
const MAX_AGE_DAYS = 60;
const SEARCH_PAGE = /\/(search|recherche|results?|resultats?|srp|listings?|inventaire|inventory|used-cars|vehicules-occasion|occasion|cars|autos?)\/?$|[?&](q|query|keywords?|srt|sort|page|make|model|marque|modele)=|\/b-[^/]*\//i;
export function isDetailUrl(u) {
  let x; try { x = new URL(u); } catch (e) { return false; }
  const h = x.hostname.replace(/^www\./, ''), path = decodeURIComponent(x.pathname + x.search + x.hash);
  if (!x.pathname || x.pathname === '/') return false;
  if (/kijiji\.ca$/.test(h)) return /\/v-[^/]+\/.+\/\d{6,}/.test(x.pathname);
  if (/cargurus\.ca$/.test(h)) return /listing=\d{5,}|\/details\/\d{5,}/.test(path);
  // Déc. 2026 : les sites de concessionnaires identifient souvent la fiche par un numéro de stock dans l'adresse
  // (ex. /used-car/ford-bronco-sport-2022-magt0159a/) ou par un identifiant UUID : ces fiches sont maintenant acceptées.
  const segs = x.pathname.split('/').filter(Boolean), last = decodeURIComponent(segs[segs.length - 1] || '');
  const stockSlug = segs.length >= 2 && /(19|20)\d{2}/.test(last) && last.split(/[-_.]/).some((t) => t.length >= 5 && /\d/.test(t) && /[a-z]/i.test(t) && !/^(19|20)\d{2}$/.test(t));
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(path);
  const id = /\d{6,}/.test(path) || /[A-HJ-NPR-Z0-9]{17}/i.test(path) || stockSlug || uuid; // identifiant d'annonce, NIV ou numéro de stock
  if (!id) return false;
  if (SEARCH_PAGE.test(x.pathname + x.search) && !/\d{6,}|[A-HJ-NPR-Z0-9]{17}/i.test(x.pathname) && !stockSlug && !uuid) return false;
  return true;
}
const GONE_TITLE = /(\bvendu\b|\bsold\b|expir|introuvable|not found|n'est plus disponible|n’est plus disponible|no longer available)/i; // dans le titre de la page
const GONE_PAGE = /(sale pending|vente en attente|n'est plus disponible|n’est plus disponible|no longer available|annonce (a )?expir|listing (has )?expired|(vehicle|listing) (is|has been) (sold|removed)|véhicule (a été )?vendu|cette annonce (a été retirée|n'existe plus|n’existe plus)|page (introuvable|not found))/i;
async function verifyListing(c) {
  try {
    const r = await fetch(c.url, { redirect: 'follow', signal: AbortSignal.timeout(6000),
      headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'accept-language': 'fr-CA,fr;q=0.9,en;q=0.8', accept: 'text/html' } });
    if (r.status === 404 || r.status === 410) return 'retiree';
    if (r.url && r.url !== c.url && !isDetailUrl(r.url)) return 'retiree'; // redirigée vers une recherche : annonce retirée
    if (!r.ok) return 'non_verifiee'; // 403, 429, 5xx : site qui bloque les robots
    const html = (await r.text()).slice(0, 400000);
    const t = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const head = t.slice(0, 6000); // le statut « vendu » est en haut de la fiche; plus bas, ce sont souvent d'autres annonces
    if (GONE_TITLE.test((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '') || GONE_PAGE.test(head)) return 'retiree';
    if (/captcha|cf-chl|just a moment|access denied/i.test(head)) return 'non_verifiee';
    return 'active';
  } catch (e) { return 'non_verifiee'; }
}
export async function keepLiveComps(comps) {
  const now = Date.now();
  const fmt = comps.filter((c) => c.url && isDetailUrl(c.url) && !(c.date && (now - Date.parse(c.date)) / 864e5 > MAX_AGE_DAYS));
  const checked = await Promise.all(fmt.map(async (c) => ({ ...c, fiche: await verifyListing(c) })));
  const kept = checked.filter((c) => c.fiche !== 'retiree');
  return { comps: kept.slice(0, 15), retirees: comps.length - kept.length };
}

// Déc. 2026 : sans NIV (véhicule entré à la main), clé par année-marque-modèle-version : sinon chaque calcul relançait une recherche AI
// et donnait un autre prix (ex. 42 225 $ montré au client, 38 625 $ envoyé à desk 40 s plus tard).
const slug = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function marketKey(sq, vehicle, kmN) {
  const band = Math.floor(kmN / 50000);
  if (sq) return `market/v5/${sq}-${band}.json`;
  const v = [vehicle.year, vehicle.make, vehicle.model, vehicle.trim].map(slug).filter(Boolean).join('_');
  return vehicle.year && vehicle.make && vehicle.model ? `market/v5/nv_${v}-${band}.json` : null;
}

/** Comparables (cache 3 jours ou recherche). Lève une erreur avec .status en cas d'échec. */
export async function getMarket({ vin, vehicle = {}, km }) {
  const key = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key) { const e = new Error('ANTHROPIC_API_KEY manquante ou vide sur le serveur'); e.status = 500; throw e; }
  const sq = squishVin(vin);
  const kmN = Math.max(0, Math.round(+String(km ?? '').replace(/[^\d]/g, '') || 0));
  if (!vehicle.year || !vehicle.make || !vehicle.model) { const e = new Error('année, marque et modèle requis'); e.status = 400; throw e; }
  // v5 (déc. 2026) : plus de comparables (pages de résultats suivies, versions voisines); les anciennes entrées ne sont plus réutilisées
  // v2 : la version exacte (éditions spéciales) est identifiée par le NIV; les anciennes entrées ne sont plus réutilisées
  const cacheKey = marketKey(sq, vehicle, kmN);
  const label = [vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(' ');
  const t0 = Date.now();
  let modelKey = 'sonnet';
  try { modelKey = (await loadSettings()).compsModel || 'sonnet'; } catch (e) { /* réglages illisibles : Sonnet */ }
  const MODEL = MODELS[modelKey] || MODELS.sonnet;
  if (cacheKey && process.env.BLOB_READ_WRITE_TOKEN) {
    const hit = await readCache(cacheKey);
    // Le cache n'est valide que pour le même véhicule décodé : un ancien mauvais décodage ne doit pas resservir.
    const ttl = (hit && Array.isArray(hit.comps) && hit.comps.length >= 3) ? TTL_MS : TTL_FEW_MS;
    if (hit && Date.now() - hit.fetchedAt < ttl && Array.isArray(hit.comps) && String(hit.vehicle || '').toLowerCase() === label.toLowerCase()
      // Un résultat trouvé avec l'autre modèle n'est pas réutilisé (comparaison Sonnet / Opus). Anciennes entrées sans modèle = Opus.
      && (hit.model || MODELS.opus) === MODEL) {
      console.log('[market] cache', { cacheKey, comps: hit.comps.length });
      return { ...hit, cached: true };
    }
  }
  // Déc. 2026 : recherche lancée d'avance (pendant le questionnaire). Si une recherche est déjà en cours pour cette auto,
  // on attend son résultat au lieu d'en lancer une 2e (plus rapide et pas de double coût). Au plus PENDING_WAIT_MS.
  const pendingKey = cacheKey ? cacheKey.replace(/\.json$/, '.pending.json') : null;
  if (pendingKey && process.env.BLOB_READ_WRITE_TOKEN) {
    const p = await readCache(pendingKey);
    if (p && !p.done && p.model === MODEL && Date.now() - p.at < PENDING_WAIT_MS) {
      console.log('[market] recherche déjà en cours, attente', { cacheKey });
      while (Date.now() - p.at < PENDING_WAIT_MS) {
        await new Promise((r) => setTimeout(r, 3000));
        const hit = await readCache(cacheKey);
        if (hit && hit.fetchedAt >= p.at && Array.isArray(hit.comps) && hit.model === MODEL) return { ...hit, cached: true };
        const q = await readCache(pendingKey); if (!q || q.done || q.at !== p.at) break;
      }
    }
    try { await put(pendingKey, JSON.stringify({ at: Date.now(), model: MODEL }), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }); } catch (e) { /* sans marqueur : recherche normale */ }
  }
  const donePending = async () => { if (pendingKey && process.env.BLOB_READ_WRITE_TOKEN) { try { await put(pendingKey, JSON.stringify({ at: Date.now(), done: true }), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }); } catch (e) { /* rien */ } } };
  let m;
  try { m = await searchComparables(key, vehicle, kmN, String(vin || '').toUpperCase(), MODEL); }
  catch (e) { await donePending(); throw e; }
  const live = await keepLiveComps(m.comps);
  console.log('[market] fiches', { trouvees: m.comps.length, gardees: live.comps.length, retirees: live.retirees, nonVerifiees: live.comps.filter((c) => c.fiche === 'non_verifiee').length });
  m.comps = live.comps;
  const payload = { comps: m.comps, retirees: live.retirees, demande: m.demande, version: m.version, special: m.special, fetchedAt: Date.now(), vehicle: label, model: MODEL };
  // Déc. 2026 : tout résultat est mis en cache (3 jours si 3 comparables et plus, sinon 6 h) pour ne pas payer une recherche complète à chaque essai.
  if (cacheKey && process.env.BLOB_READ_WRITE_TOKEN) {
    try { await put(cacheKey, JSON.stringify(payload), { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }); }
    catch (e) { console.warn('[market] écriture cache', e?.message || e); }
  }
  await donePending();
  console.log('[market] recherche', { model: MODEL, cacheKey, comps: m.comps.length, ms: Date.now() - t0 });
  return { ...payload, cached: false };
}

/* Super Admin : clé dans le témoin HttpOnly sc_ak (posé par api/verify, action « admin ») ou, pour les outils, dans l'en-tête x-admin-key.
   Comparée par son hash SHA-256. */
export const ADMIN_HASH = 'e0ac910f1d6830f6ffd95ad74b286386e4b12f6c4f63fabd4d61fbfdb1e7f6d4';
export const adminKeyOk = (k) => !!k && createHash('sha256').update(String(k)).digest('hex') === ADMIN_HASH;
export const isAdmin = (req) => adminKeyOk(req.headers['x-admin-key']) || adminKeyOk(readCookie(req, AK_COOKIE));

/** Offres dynamiques (déc. 2026) : comparables pour l'actualisation hebdomadaire, au moindre coût.
 *  1) Les annonces déjà trouvées pour ce véhicule (même NIV-modèle, même tranche de km) sont revérifiées sans AI (encore en ligne? vendues?).
 *  2) Nouvelle recherche AI seulement si les annonces ont plus de maxAgeDays jours ou s'il en reste moins de minLive en ligne.
 *  Une recherche faite pour un véhicule sert à tous les véhicules du même modèle (cache partagé). */
export async function getMarketWeekly({ vin, vehicle = {}, km, maxAgeDays = 28, minLive = 4 }) {
  const sq = squishVin(vin);
  const kmN = Math.max(0, Math.round(+String(km ?? '').replace(/[^\d]/g, '') || 0));
  const cacheKey = marketKey(sq, vehicle, kmN);
  const label = [vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(' ');
  if (cacheKey && process.env.BLOB_READ_WRITE_TOKEN) {
    const hit = await readCache(cacheKey);
    if (hit && Array.isArray(hit.comps) && String(hit.vehicle || '').toLowerCase() === label.toLowerCase() && Date.now() - hit.fetchedAt < maxAgeDays * 864e5) {
      const live = await keepLiveComps(hit.comps);
      if (live.comps.length >= minLive) {
        console.log('[market] hebdo sans AI', { cacheKey, avant: hit.comps.length, encore: live.comps.length });
        return { ...hit, comps: live.comps, cached: true, refresh: 'verification', retiredThisWeek: hit.comps.length - live.comps.length };
      }
    }
  }
  const m = await getMarket({ vin, vehicle, km: kmN });
  return { ...m, refresh: m.cached ? 'cache' : 'recherche_ai' };
}
