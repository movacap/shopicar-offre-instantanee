// Shopicar — calcul de l'offre, 100 % déterministe (aucune AI ici).
// L'AI fournit seulement les annonces comparables (mises en cache 7 jours, voir api/market.js).
// Mêmes comparables + mêmes réponses = même offre, à chaque fois.

export const PRICING = {
  // Comparables
  MIN_COMPS: 3,                // sous ce nombre : offre « à valider » par un acheteur
  KM_PCT_PER_10K: 2,           // ajustement de kilométrage : 2 % du prix par 10 000 km d'écart
  KM_ADJ_CAP_PCT: 15,          // plafond de l'ajustement de km par annonce
  YEAR_PCT: 8,                 // annonce d'une année voisine : 8 % par année d'écart
  OUTLIER_PCT: 20,             // annonces à plus de 20 % de la médiane retirées (dès 3 annonces)
  // Déc. 2026 : viser au moins TARGET_COMPS annonces de la même année avant d'ajouter les années voisines (±1)
  TARGET_COMPS: 6,
  // Versions voisines (même moteur, même traction) : TRIM_STEP_PCT % par niveau de finition d'écart (ex. Big Bend → Base : −5 %),
  // jamais plus de TRIM_MAX_STEPS niveaux. Une annonce de la même version exacte compte EXACT_WEIGHT fois dans la médiane.
  TRIM_STEP_PCT: 5, TRIM_MAX_STEPS: 2, EXACT_WEIGHT: 2,
  // Une annonce unique à plus de KM_SINGLE_MAX_GAP km d'écart n'est jamais ajustée au km (rien pour valider l'ajustement)
  KM_SINGLE_MAX_GAP: 30000,
  // Écart détail → wholesale (marge, remise en état, certification, frais de vente du concessionnaire)
  SPREAD_PCT: { forte: 12, normale: 15, faible: 19 },
  // Autos récentes (4 ans ou moins) : les concessionnaires paient plus près du détail (ex. Model Y 2023 payé 41 500 $ pour ~43 000 $ au détail)
  SPREAD_RECENT_YEARS: 4, SPREAD_PCT_RECENT: { forte: 8, normale: 10, faible: 13 },
  // Offres réelles des acheteurs du réseau (360inspek) : elles priment sur le calcul détail → wholesale dès qu'il y en a assez
  BIDS_MIN: 3, BIDS_BLEND_MIN: 2,
  // Déc. 2026 : contrôle des offres réseau. Une offre est retirée si : autre version connue que celle du véhicule,
  // plus d'un an d'écart, ou à plus de BID_MAX_GAP_PCT % de notre calcul par comparables (ou de la valeur CBB s'il manque de comparables).
  // Avec 2 offres seulement (« mixte »), elles comptent pour BID_BLEND_WEIGHT % au lieu de 50 %.
  BID_MAX_GAP_PCT: 25, BID_BLEND_WEIGHT: 33,
  SPREAD_OLD_YEARS: 8, SPREAD_OLD_PCT: 2,       // +2 points dès 8 ans
  SPREAD_HIGH_KM: 200000, SPREAD_HIGH_KM_PCT: 2, // +2 points dès 200 000 km
  SPREAD_MIN: 3000,            // profit minimum en dollars, même pour une auto bon marché
  // Déc. 2026 : marques plus luxueuses → la marge et remise en état du concessionnaire n'est jamais sous LUX_MARGIN_MIN $.
  // Réglables dans le Super Admin (liste et montant). Une entrée couvre la marque, ou le modèle (ex. « maybach » chez Mercedes-Benz).
  LUX_MARGIN_MIN: 4250,
  LUX_MARGIN_MAKES: ['acura', 'alfa romeo', 'aston martin', 'audi', 'bentley', 'bmw', 'bugatti', 'cadillac', 'ferrari', 'genesis', 'infiniti', 'jaguar', 'karma', 'koenigsegg', 'lamborghini', 'land rover', 'lexus', 'lincoln', 'lotus', 'lucid', 'maserati', 'maybach', 'mclaren', 'mini', 'mercedes-benz', 'porsche', 'rivian', 'rolls-royce', 'volvo'],
  // Peu de comparables = prix moins fiable : on ajoute des points d'écart (nov. 2026)
  FEW_COMPS_N: 6, FEW_COMPS_PTS: 5,
  // Points d'écart en plus (ou en moins) selon la marque / le modèle et le prix de détail. Réglables dans le Super Admin.
  // Marques américaines : prix demandés plus loin du prix payé par les concessionnaires (point de départ, à calibrer)
  SPREAD_MODEL_TXT: 'chevrolet: +10\ngmc: +8\nbuick: +10\nford: +8\ndodge: +10\nchrysler: +12\njeep: +10\nmitsubishi: +8',
  SPREAD_PRICE_TXT: '',
  // Frais Shopicar : 700 $ à 1 200 $, linéaire entre 10 000 $ et 40 000 $ de wholesale, arrondi à 50 $
  FEE_MIN: 700, FEE_MAX: 1200, FEE_LOW_AT: 10000, FEE_HIGH_AT: 40000,
  // Dommages déclarés au Carfax : on enlève CARFAX_PCT % du montant, jamais plus de CARFAX_CAP_PCT % de la valeur wholesale
  CARFAX_PCT: 17, CARFAX_CAP_PCT: 50,
  // État général déclaré (déc. 2026). Les comparables = exemplaire en bon état moyen.
  // Passable / Mauvais : remise en état d'au moins COND_*_PCT % de la valeur wholesale (minimum COND_*_MIN $), dommages déclarés compris (pas de double déduction).
  // Excellent / Très bon : bonus de COND_*_PCT %, seulement si aucun dommage ni voyant n'est déclaré.
  COND_EXCELLENT_PCT: 3, COND_TRESBON_PCT: 0, COND_PASSABLE_PCT: 6, COND_PASSABLE_MIN: 750, COND_MAUVAIS_PCT: 15, COND_MAUVAIS_MIN: 2000,
  // Titre reconstruit (VGA) : on enlève VGA_PCT % de la valeur wholesale
  VGA_PCT: 35,
  // 2e ensemble de pneus (déc. 2026) : montant ajouté selon l'âge des pneus déclaré, réglable dans le Super Admin.
  // « Plus de 3 ans » garde TIRES2_OLD (et la déduction de pneus usés ci-dessous).
  TIRES2_LT12: 400, TIRES2_1TO3: 400, TIRES2_OLD: 400,
  // Canadian Black Book (option B, nov. 2026) : options appliquées à CBB_OPT_PCT % du montant CBB; options à confirmer par le client
  // seulement si elles valent CBB_OPT_MIN $ et plus; écart de plus de CBB_GUARD_PCT % avec la valeur CBB → Julia en direct (0 = désactivé)
  CBB_OPT_PCT: 50, CBB_OPT_MIN: 300, CBB_GUARD_PCT: 15,
};

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r = (n, step) => Math.round(n / step) * step;

/** Médiane pondérée : chaque annonce compte « poids » fois. */
const wmedian = (items) => { const s = [...items].sort((a, b) => a.v - b.v); const tot = s.reduce((t, x) => t + x.w, 0); let acc = 0;
  for (let i = 0; i < s.length; i++) { acc += s[i].w; if (acc > tot / 2) return s[i].v; if (acc === tot / 2) return (s[i].v + s[i + 1].v) / 2; } return s.length ? s[s.length - 1].v : 0; };

/** Prix de détail d'un exemplaire en bon état moyen, au kilométrage exact du véhicule.
 *  Déc. 2026 : même version d'abord (poids double), versions voisines ajustées, années ±1 seulement s'il manque d'annonces,
 *  valeurs aberrantes retirées avant la médiane, aucune annonce unique ajustée de plus de 30 000 km. */
export function retailFromComps(comps, subject, P = PRICING) {
  const year = +subject.year || 0, km = +subject.km || 0;
  const target = P.TARGET_COMPS || 6, maxSteps = P.TRIM_MAX_STEPS ?? 2;
  const all = (comps || []).filter((c) => +c.prix > 1000 && Math.abs(+c.niveau || 0) <= maxSteps);
  // Annonces hors Québec (ex. « Edmonton, AB ») retirées dès qu'il reste au moins MIN_COMPS annonces au Québec
  const OUT_QC = /\b(AB|BC|ON|MB|SK|NS|NB|NL|PE|PEI|YT|NT|NU|Alberta|Ontario|Colombie|British Columbia|Manitoba|Saskatchewan|Nouvelle-[ÉE]cosse|Nova Scotia|Nouveau-Brunswick|New Brunswick|Terre-Neuve|Newfoundland)\b/i;
  const qc = all.filter((c) => !OUT_QC.test(String(c.ville || '')));
  const valid = qc.length >= P.MIN_COMPS ? qc : all;
  const same = valid.filter((c) => !c.annee || !year || +c.annee === year);
  // Années voisines (±1) seulement si la même année n'atteint pas l'objectif
  const pool = same.length >= target ? same : valid.filter((c) => !c.annee || !year || Math.abs(+c.annee - year) <= 1);
  const single = pool.length === 1;
  let kmSkipped = false;
  const adjusted = pool.map((c) => {
    const prix = +c.prix, niveau = Math.round(+c.niveau || 0);
    const yearAdj = c.annee && year ? (year - +c.annee) * (P.YEAR_PCT / 100) * prix : 0;
    // Version voisine : +1 = mieux équipée → on enlève TRIM_STEP_PCT % par niveau; −1 = moins équipée → on ajoute
    const trimAdj = -niveau * ((P.TRIM_STEP_PCT ?? 5) / 100) * prix;
    let kmAdj = 0;
    if (+c.km > 0 && km > 0) {
      if (single && Math.abs(+c.km - km) > (P.KM_SINGLE_MAX_GAP ?? 30000)) kmSkipped = true;
      else {
        kmAdj = ((+c.km - km) / 10000) * (P.KM_PCT_PER_10K / 100) * prix;
        const cap = (P.KM_ADJ_CAP_PCT / 100) * prix;
        kmAdj = Math.max(-cap, Math.min(cap, kmAdj));
      }
    }
    return { ...c, niveau, ajuste: Math.round(prix + yearAdj + trimAdj + kmAdj), poids: niveau === 0 ? (P.EXACT_WEIGHT ?? 2) : 1 };
  });
  if (!adjusted.length) return { retail: 0, used: [], excluded: all.length, kmSkipped };
  // Valeurs aberrantes retirées AVANT la médiane finale, dès 3 annonces
  const m = wmedian(adjusted.map((c) => ({ v: c.ajuste, w: c.poids })));
  const kept = adjusted.length >= 3 ? adjusted.filter((c) => Math.abs(c.ajuste - m) <= (P.OUTLIER_PCT / 100) * m) : adjusted;
  const used = kept.length ? kept : adjusted;
  return { retail: r(wmedian(used.map((c) => ({ v: c.ajuste, w: c.poids }))), 100), used, excluded: (comps || []).length - used.length, kmSkipped,
    nExact: used.filter((c) => c.niveau === 0 && (!c.annee || !year || +c.annee === year)).length,
    nVoisines: used.filter((c) => c.niveau !== 0).length,
    nAnnees: used.filter((c) => c.annee && year && +c.annee !== year).length };
}

/** Contrôle des offres réseau avant le calcul : autre version, autre année (plus de ±1) ou trop loin de la référence → retirée. */
const sqz = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export function checkBids(bids, vehicle = {}, ref = null, P = PRICING) {
  const kept = [], rejected = [];
  const vt = sqz(vehicle.trim), year = +vehicle.year || 0;
  for (const b of bids || []) {
    if (!(+b.amount > 2000)) continue;
    const bt = sqz(b.trim);
    let raison = '';
    if (vt && bt && !(bt === vt || bt.startsWith(vt) || vt.startsWith(bt))) raison = `autre version (${b.trim})`;
    else if (year && b.year && Math.abs(+b.year - year) > 1) raison = `autre année (${b.year})`;
    else if (ref && ref.valeur && Math.abs(+b.amount - ref.valeur) / ref.valeur * 100 > (P.BID_MAX_GAP_PCT ?? 25))
      raison = `${Math.round((+b.amount - ref.valeur) / ref.valeur * 100)} % vs ${ref.nom} (${Math.round(ref.valeur)} $)`;
    if (raison) rejected.push({ annee: b.year, version: b.trim, km: b.km, offre: +b.amount, date: b.at, raison });
    else kept.push(b);
  }
  return { kept, rejected };
}

/** Valeur wholesale tirée des offres réelles des acheteurs : chaque offre ajustée à l'année et au km du véhicule, puis médiane. */
export function wholesaleFromBids(bids, subject, P = PRICING) {
  const year = +subject.year || 0, km = +subject.km || 0;
  const adj = (bids || []).filter((b) => +b.amount > 2000).map((b) => {
    const prix = +b.amount;
    const yearAdj = b.year && year ? (year - +b.year) * (P.YEAR_PCT / 100) * prix : 0;
    let kmAdj = 0;
    if (+b.km > 0 && km > 0) { const cap = (P.KM_ADJ_CAP_PCT / 100) * prix; kmAdj = Math.max(-cap, Math.min(cap, ((+b.km - km) / 10000) * (P.KM_PCT_PER_10K / 100) * prix)); }
    return { ...b, ajuste: Math.round(prix + yearAdj + kmAdj) };
  });
  if (!adj.length) return { wholesale: 0, used: [] };
  const m = median(adj.map((b) => b.ajuste));
  const used = adj.length >= 3 ? adj.filter((b) => Math.abs(b.ajuste - m) <= (P.OUTLIER_PCT / 100) * m) : adj;
  return { wholesale: used.length ? r(median(used.map((b) => b.ajuste)), 50) : 0, used };
}

/** Écart détail → wholesale selon la demande, l'âge et le kilométrage. */
const normTxt = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const squashTxt = (s) => normTxt(s).replace(/[\s-]/g, '');
/* « marque: +10 » ou « marque modèle: +15 » (une ligne chacun). Le modèle le plus précis gagne. */
export function parseModelRules(txt) {
  return String(txt || '').split(/\n+/).map((l) => l.match(/^\s*([^:]+?)\s*:\s*([+-]?\d+(?:[.,]\d+)?)\s*%?\s*$/)).filter(Boolean)
    .map((m) => { const [make, ...rest] = normTxt(m[1]).split(/\s+/); return { make, model: rest.join(' '), pts: Number(m[2].replace(',', '.')) }; })
    .filter((x) => x.make && Number.isFinite(x.pts)).slice(0, 200);
}
/* « 0-10000: +5 », « 40000+: -2 » : prix de détail en dollars. La première ligne qui correspond s'applique. */
export function parsePriceRules(txt) {
  return String(txt || '').split(/\n+/).map((l) => l.replace(/[\s$]/g, '').match(/^(\d+)(?:-(\d+)|\+)?:([+-]?\d+(?:[.,]\d+)?)%?$/)).filter(Boolean)
    .map((m) => ({ min: +m[1], max: m[2] ? +m[2] : Infinity, pts: Number(m[3].replace(',', '.')) })).slice(0, 50);
}
/** Marque (ou modèle, ex. Maybach) de la liste « marge minimum luxe ». Renvoie l'entrée trouvée ou ''. */
export function isLuxMargin(make, model, P = PRICING) {
  const mk = squashTxt(make), md = squashTxt(model);
  if (!mk && !md) return '';
  return (P.LUX_MARGIN_MAKES || []).find((e) => { const k = squashTxt(e); return k && (mk === k || (mk && mk.startsWith(k)) || (md && md.startsWith(k))); }) || '';
}
export function spreadFor(retail, { demande, year, km, make, model, nComps }, P = PRICING, now = new Date()) {
  const age = year ? now.getFullYear() - +year : 0;
  const table = year && age <= P.SPREAD_RECENT_YEARS ? P.SPREAD_PCT_RECENT : P.SPREAD_PCT;
  let pct = table[demande] ?? table.normale;
  if (age >= P.SPREAD_OLD_YEARS) pct += P.SPREAD_OLD_PCT;
  if (+km >= P.SPREAD_HIGH_KM) pct += P.SPREAD_HIGH_KM_PCT;
  const raisons = [];
  if (nComps !== undefined && nComps < P.FEW_COMPS_N && P.FEW_COMPS_PTS) { pct += P.FEW_COMPS_PTS; raisons.push(`${nComps} comparable(s) seulement : ${P.FEW_COMPS_PTS > 0 ? '+' : ''}${P.FEW_COMPS_PTS} pts`); }
  const mk = normTxt(make), md = squashTxt(model);
  const rules = parseModelRules(P.SPREAD_MODEL_TXT).filter((x) => x.make === mk && (!x.model || (md && md.startsWith(squashTxt(x.model)))));
  const rule = rules.sort((a, b) => b.model.length - a.model.length)[0];
  if (rule && rule.pts) { pct += rule.pts; raisons.push(`${rule.model ? `${rule.make} ${rule.model}` : rule.make} : ${rule.pts > 0 ? '+' : ''}${rule.pts} pts`); }
  const pr = parsePriceRules(P.SPREAD_PRICE_TXT).find((x) => retail >= x.min && retail < x.max);
  if (pr && pr.pts) { pct += pr.pts; raisons.push(`prix de détail ${pr.min.toLocaleString('fr-CA')} $${pr.max === Infinity ? ' et plus' : ` à ${pr.max.toLocaleString('fr-CA')} $`} : ${pr.pts > 0 ? '+' : ''}${pr.pts} pts`); }
  pct = Math.max(0, Math.min(80, pct));
  let amount = r(Math.max(P.SPREAD_MIN, (pct / 100) * retail), 50);
  // Marque de luxe : marge du concessionnaire jamais sous LUX_MARGIN_MIN $
  let luxMin = 0;
  const lux = isLuxMargin(make, model, P);
  if (lux && +P.LUX_MARGIN_MIN > amount) { luxMin = +P.LUX_MARGIN_MIN; amount = luxMin; raisons.push(`marque de luxe (${lux}) : marge minimum de ${luxMin.toLocaleString('fr-CA')} $`); }
  return { pct, amount, raisons, luxMin };
}

/** Ajustements d'état, selon les réponses du questionnaire seulement (barème fixe). */
export function conditionAdjustments(a, wholesale, P = PRICING) {
  const out = [];
  const add = (libelle, montant) => { if (montant) out.push({ libelle, montant: Math.round(montant) }); };
  const has = (k, v) => Array.isArray(a[k]) && a[k].includes(v);
  const pctOf = (p, min) => -Math.max(min, r((p / 100) * wholesale, 50));

  if (has('ext', "Petites égratignures ou bosses (moins qu'une balle de golf)")) add('Petites égratignures ou bosses', -400);
  if (has('ext', 'Bosses ou éraflures plus grandes')) add('Bosses ou éraflures', -1200);
  if (has('ext', 'Carrosserie fissurée')) add('Carrosserie fissurée', -1500);
  if (has('ext', 'Pare-brise ou vitre fissuré')) add('Pare-brise ou vitre à remplacer', -600);
  if (a.rouille === 'Légère en surface') add('Rouille légère', -500);
  if (a.rouille === 'Perforée (trous)') add('Rouille perforée', -2500);
  if (has('int', 'Taches visibles')) add('Taches à l\'intérieur', -250);
  if (has('int', 'Sièges déchirés')) add('Sièges déchirés', -600);
  if (has('int', 'Tableau de bord ou panneaux abîmés')) add('Tableau de bord ou panneaux abîmés', -500);
  if (a.odeur === 'Odeur de cigarette') add('Odeur de cigarette (traitement)', -800);
  if (a.odeur === 'Animaux ou humidité') add('Odeur d\'animaux ou d\'humidité', -600);
  if (has('voyants', 'Check engine')) add('Voyant Check engine', -1000);
  if (has('voyants', 'Freins / ABS')) add('Voyant freins / ABS', -700);
  if (has('voyants', 'Coussin gonflable')) add('Voyant coussin gonflable', -1500);
  if (has('voyants', 'Bruit, fuite ou autre')) add('Bruit ou fuite à diagnostiquer', -800);
  if (a.roulable === 'Non') add('Ne roule pas (remorquage, diagnostic)', -1000);
  // État général : comparé aux dommages, voyants et odeurs déjà déclarés ci-dessus
  const etatNeg = -out.reduce((t, x) => t + Math.min(0, x.montant), 0);
  const cond = String(a.condition || '');
  if (cond === 'Passable' || cond === 'Mauvais') {
    const pct = cond === 'Mauvais' ? P.COND_MAUVAIS_PCT : P.COND_PASSABLE_PCT, min = cond === 'Mauvais' ? P.COND_MAUVAIS_MIN : P.COND_PASSABLE_MIN;
    const cible = pct ? Math.max(min || 0, r((pct / 100) * wholesale, 50)) : 0;
    if (cible > etatNeg) add(`État général ${cond.toLowerCase()} : remise en état${etatNeg ? ' (en plus des dommages déclarés)' : ''}`, -r(cible - etatNeg, 50));
  } else if ((cond === 'Excellent' || cond === 'Très bon') && !etatNeg) {
    const pct = cond === 'Excellent' ? P.COND_EXCELLENT_PCT : P.COND_TRESBON_PCT;
    if (pct) add(`État général ${cond.toLowerCase()}`, r((pct / 100) * wholesale, 50));
  }
  // Accident déclaré (nov. 2026) : si le client donne le montant des dommages au Carfax, on enlève CARFAX_PCT % de ce montant
  // (réglable dans le Super Admin), plafonné à CARFAX_CAP_PCT % de la valeur wholesale.
  // Sans montant : ajustement par défaut de 4 % (min. 500 $), validé ensuite avec le rapport Carfax.
  const dmg = Math.min(200000, Number(String(a.accidentMontant ?? '').replace(/[^\d]/g, '')) || 0);
  if ((a.accidents === 'Oui' || a.accidents === '1') && dmg > 0) { const raw = (P.CARFAX_PCT / 100) * dmg, cap = (P.CARFAX_CAP_PCT / 100) * wholesale;
    add(raw > cap ? `Dommages au Carfax (${dmg.toLocaleString('fr-CA')} $, plafonné)` : `Dommages au Carfax (${P.CARFAX_PCT} % de ${dmg.toLocaleString('fr-CA')} $)`, -r(Math.min(raw, cap), 50)); }
  else if (a.accidents === 'Oui' || a.accidents === '1') add('Accident ou réclamation déclaré', pctOf(4, 500));
  if (a.accidents === '2 ou plus') add('2 accidents ou plus', pctOf(8, 1000));
  // VGA (véhicule gravement accidenté) : −35 % de la valeur évaluée (nov. 2026). « VGR » = ancienne étiquette, dossiers existants
  if (has('titre', 'Reconstruit / VGA') || has('titre', 'Reconstruit / VGR')) add(`Titre reconstruit (VGA) : −${P.VGA_PCT} %`, pctOf(P.VGA_PCT, 0));
  if (has('titre', 'Inondation ou feu')) add('Inondation ou feu', pctOf(50, 3000));
  if (has('titre', 'Déjà volé')) add('Déjà volé', pctOf(5, 500));
  if (has('titre', 'Ancien taxi, location ou police')) add('Ancien taxi, location ou police', pctOf(10, 1000));
  if (a.cles === '1') add('Une seule clé', -350);
  if (a.pneus === '2 ensembles (été + hiver)') add('2e ensemble de pneus', a.pneusAge === 'Moins de 12 mois' ? +P.TIRES2_LT12 : a.pneusAge === '1 à 3 ans' ? +P.TIRES2_1TO3 : +P.TIRES2_OLD);
  if (a.pneusAge === 'Plus de 3 ans') add('Pneus de plus de 3 ans', -600);
  if (a.mags === 'Après-marché') add('Jantes après-marché', -300);
  if (has('modifs', 'Suspension')) add('Suspension modifiée', -800);
  if (has('modifs', 'Échappement')) add('Échappement modifié', -400);
  if (has('modifs', 'Performance')) add('Modifications de performance', -1000);
  if (has('modifs', 'Wrap / esthétique')) add('Wrap à retirer', -500);
  if (has('modifs', 'Système de son')) add('Système de son modifié', -200);
  return out;
}

export function feeFor(w, P = PRICING) {
  const t = Math.min(1, Math.max(0, (w - P.FEE_LOW_AT) / (P.FEE_HIGH_AT - P.FEE_LOW_AT)));
  return r(P.FEE_MIN + t * (P.FEE_MAX - P.FEE_MIN), 50);
}

/** Offre complète à partir du marché (comparables + demande) et des réponses. */
export function computeOffer({ market, vehicle, answers, options = null }, P = PRICING, now = new Date()) {
  const km = +answers.km || 0;
  const comps = retailFromComps(market.comps, { year: vehicle.year, km }, P);
  const { retail, used, excluded } = comps;
  const spread = retail ? spreadFor(retail, { demande: market.demande, year: vehicle.year, km, make: vehicle.make, model: vehicle.model, nComps: used.length }, P, now) : { pct: 0, amount: 0 };
  const fromComps = retail ? r(retail - spread.amount, 50) : 0;
  // Offres réseau contrôlées (déc. 2026) : même version, ±1 an, pas trop loin de notre calcul ou de CBB
  const ref = fromComps && used.length >= P.MIN_COMPS ? { valeur: fromComps, nom: 'calcul par comparables' }
    : options && options.cbbValue ? { valeur: options.cbbKind === 'tradein' ? options.cbbValue + feeFor(options.cbbValue, P) : options.cbbValue, nom: 'valeur CBB' }
    : fromComps ? { valeur: fromComps, nom: 'calcul par comparables' } : null;
  const checked = checkBids(market.bids, vehicle, ref, P);
  const bids = wholesaleFromBids(checked.kept, { year: vehicle.year, km }, P);
  const nb = bids.used.length;
  if (!retail && nb < P.BIDS_MIN) return null;
  // Source : offres réelles (3+), moyenne offres réelles + comparables (2), sinon comparables seulement
  const source = nb >= P.BIDS_MIN ? 'offres' : nb >= P.BIDS_BLEND_MIN && fromComps ? 'mixte' : 'comparables';
  const wB = (P.BID_BLEND_WEIGHT ?? 33) / 100;
  const wholesale_base = source === 'offres' ? bids.wholesale : source === 'mixte' ? r(bids.wholesale * wB + fromComps * (1 - wB), 50) : fromComps;
  // Options (CBB) d'abord, puis l'état déclaré. options = résultat de cbbAdjust (api/_lib/cbb.js) ou null.
  const ajustements = [...((options && options.lignes) || []), ...conditionAdjustments(answers, wholesale_base, P)];
  // Garde-fou CBB (même version, km, région et options), avant les ajustements d'état déclarés :
  // - valeur wholesale CBB → comparée à notre valeur wholesale;
  // - valeur d'échange CBB (abonnement « Trade ») → comparée à notre offre (wholesale moins les frais Shopicar), l'équivalent d'une valeur d'échange.
  const oursW = wholesale_base + ((options && options.total) || 0);
  const kind = options && options.cbbKind === 'tradein' ? 'tradein' : 'wholesale';
  const ours = kind === 'tradein' ? oursW - feeFor(oursW, P) : oursW;
  const cbb = options && options.cbbValue ? { version: options.version || null, type: kind, valeur: options.cbbValue, notre: Math.round(ours), ecart_pct: Math.round(((ours - options.cbbValue) / options.cbbValue) * 1000) / 10 } : null;
  if (cbb) cbb.hors_limite = !!P.CBB_GUARD_PCT && Math.abs(cbb.ecart_pct) > P.CBB_GUARD_PCT;
  const wholesale_final = Math.max(0, wholesale_base + ajustements.reduce((s, x) => s + x.montant, 0));
  const fee = feeFor(wholesale_final, P);
  const offer = Math.max(0, Math.floor((wholesale_final - fee) / 25) * 25);
  return { cbb, options: options ? options.details : [], retail, used, excluded, spread, wholesale_comps: fromComps, bids: bids.used, wholesale_bids: bids.wholesale, source, wholesale_base, ajustements, wholesale_final, fee, offer, bids_retirees: checked.rejected, bid_weight_pct: Math.round(wB * 100), compsInfo: { nExact: comps.nExact || 0, nVoisines: comps.nVoisines || 0, nAnnees: comps.nAnnees || 0, kmSkipped: !!comps.kmSkipped },
    // Une annonce unique trop loin en km ne suffit jamais pour une offre directe
    enough: (used.length >= P.MIN_COMPS && !comps.kmSkipped) || nb >= P.BIDS_MIN };
}
