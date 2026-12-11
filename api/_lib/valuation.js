// Évaluation sur le serveur : comparables (cache 7 jours) + api/_lib/pricing.js. Plus les offres réelles des acheteurs du réseau (360inspek) quand il y en a.
// clientView : seulement ce que le particulier voit (offre, offre avant ajustements, ajustements d'état déclarés).
// internalView : marge, valeur wholesale, frais et comparables, pour le Super Admin et la fiche 360inspek seulement.
import { getMarket, getMarketWeekly } from './market.js';
import { computeOffer } from './pricing.js';
import { loadSettings, pricingFrom } from './settings.js';
import { getCbb, pickTrim, cbbAdjust } from './cbb.js';

const DEMANDE_TXT = { forte: 'se revend très vite', normale: 'se revend dans un délai normal', faible: 'se revend plus lentement' };

/* Offres réelles des acheteurs du réseau Shopicar (360inspek, fonction shopicar-bids), 120 derniers jours. Jamais bloquant. */
async function getBids(v) {
  const secret = process.env.SHOPICAR_LEAD_SECRET; if (!secret || !v || !v.make || !v.model || !v.year) return [];
  try {
    const r = await fetch('https://mffgahqikvvqdhblfrfn.supabase.co/functions/v1/shopicar-bids', {
      method: 'POST', signal: AbortSignal.timeout(6000), headers: { 'content-type': 'application/json', 'x-lead-secret': secret },
      body: JSON.stringify({ make: v.make, model: v.model, year: v.year }) });
    const j = await r.json(); return r.ok && Array.isArray(j.bids) ? j.bids : [];
  } catch (e) { console.warn('[valuation] offres réseau', e?.message || e); return []; }
}

export async function valuate({ vin, vehicle, answers, weekly = null }) {
  // weekly : actualisation hebdomadaire (offres dynamiques) → comparables revérifiés sans AI quand c'est possible
  const marketP = weekly ? getMarketWeekly({ vin, vehicle, km: answers && answers.km, ...weekly }) : getMarket({ vin, vehicle, km: answers && answers.km });
  const [m, bids, settings, cbbData] = await Promise.all([marketP, getBids(vehicle), loadSettings().catch(() => ({})),
    getCbb(vin, answers && answers.km)]);
  const market = { ...m, bids };
  const a = { ...(answers || {}), km: Number(String((answers && answers.km) ?? '').replace(/[^\d]/g, '')) || 0 };
  const P = pricingFrom(settings);
  // CBB : version qui correspond à celle choisie; options identifiées par le NIV + options confirmées par le client (answers.options)
  const cbbTrim = pickTrim(cbbData, vehicle && vehicle.trim);
  const options = cbbTrim ? { ...cbbAdjust(cbbTrim, a.options, { optPct: P.CBB_OPT_PCT, minAmount: P.CBB_OPT_MIN }), version: cbbTrim.series } : null;
  const calc = computeOffer({ market, vehicle, answers: a, options }, P);
  if (!calc) { const e = new Error('aucune annonce comparable trouvée'); e.status = 422; throw e; }
  return { calc, market, km: a.km };
}

export function clientView({ calc }) {
  const adj = calc.ajustements.map((x) => ({ libelle: x.libelle, montant: x.montant, ...(x.option ? { option: true } : {}) }));
  const sum = adj.reduce((s, x) => s + x.montant, 0);
  return { estimate: calc.offer, enough: calc.enough, base: adj.length ? calc.offer - sum : calc.offer, ajustements: adj };
}

export function internalView({ calc, market, km }) {
  const d = DEMANDE_TXT[market.demande] || DEMANDE_TXT.normale;
  const ci = calc.compsInfo || { nExact: calc.used.length, nVoisines: 0, nAnnees: 0, kmSkipped: false };
  return {
    comparables: calc.used.map((x) => ({ titre: x.titre, annee: x.annee || null, version: x.version || '', niveau: x.niveau || 0, prix: x.prix, ajuste: x.ajuste, km: x.km, ville: x.ville, source: x.source, url: x.url, date: x.date || '', fiche: x.fiche || '' })),
    detail_comparable: calc.retail, recon: calc.spread.amount, spread_pct: calc.spread.pct, spread_lux_min: calc.spread.luxMin || 0, demande: market.demande,
    wholesale_base: calc.wholesale_base, ajustements: calc.ajustements, wholesale_final: calc.wholesale_final, fee: calc.fee, offer: calc.offer,
    market_at: market.fetchedAt, excluded: calc.excluded, version_identifiee: market.version || null, edition_speciale: !!market.special,
    source_wholesale: calc.source, wholesale_comparables: calc.wholesale_comps || null, wholesale_offres_reseau: calc.wholesale_bids || null,
    offres_reseau_retirees: calc.bids_retirees || [],
    offres_reseau: (calc.bids || []).map((b) => ({ annee: b.year, version: b.trim, km: b.km, offre: b.amount, ajustee: b.ajuste, date: b.at })),
    cbb: calc.cbb ? { version: calc.cbb.version || null, type: calc.cbb.type, valeur_cbb: calc.cbb.valeur, notre_valeur: calc.cbb.notre, wholesale_cbb: calc.cbb.valeur, ecart_pct: calc.cbb.ecart_pct, hors_limite: calc.cbb.hors_limite,
      options: (calc.options || []).map((o) => ({ option: o.name, identifiee_par_niv: o.auto, montant_cbb: o.cbb, applique: o.applique })) } : null,
    methode_wholesale: `${calc.source === 'offres' ? `Valeur wholesale = médiane de ${calc.bids.length} offre(s) réelle(s) d'acheteurs du réseau pour ce modèle (120 derniers jours), ajustées à l'année et au km. ` : calc.source === 'mixte' ? `Valeur wholesale = ${calc.bid_weight_pct} % offres réelles du réseau (${calc.bids.length} offre(s), ${calc.wholesale_bids} $) + ${100 - calc.bid_weight_pct} % calcul par comparables (${calc.wholesale_comps} $). ` : ''}${(calc.bids_retirees || []).length ? `${calc.bids_retirees.length} offre(s) réseau retirée(s) : ${calc.bids_retirees.map((b) => `${b.offre} $ (${b.raison})`).join('; ')}. ` : ''}${market.version ? `Version identifiée par le NIV : ${market.version}${market.special ? ' (édition spéciale)' : ''}. ` : ''}Prix de détail = médiane de ${calc.used.length} annonce(s) au Québec (${ci.nExact} même version et même année, poids double${ci.nVoisines ? `; ${ci.nVoisines} version(s) voisine(s), ajustée(s) de 5 % par niveau` : ''}${ci.nAnnees ? `; ${ci.nAnnees} d'une année voisine, ajustée(s)` : ''}), chacune ajustée au kilométrage${ci.kmSkipped ? ' (annonce unique à plus de 30 000 km d\'écart : non ajustée, offre à valider)' : ''}${calc.excluded ? ` (${calc.excluded} annonce(s) trop loin du marché retirée(s))` : ''}. Ce modèle ${d} : le concessionnaire garde ${calc.spread.luxMin ? `${calc.spread.luxMin} $ (minimum marque de luxe, au lieu de ${calc.spread.pct} %)` : `${calc.spread.pct} %`} pour sa marge et la remise en état.`,
    facteurs: [`${calc.used.length} annonce(s) comparable(s) au Québec : ${ci.nExact} même version${ci.nVoisines ? `, ${ci.nVoisines} version(s) voisine(s)` : ''}${ci.nAnnees ? `, ${ci.nAnnees} année(s) voisine(s)` : ''}; prix ajustés à ${Number(km).toLocaleString('fr-CA')} km${ci.kmSkipped ? ' (sauf l\'annonce unique, trop loin en km)' : ''}.`,
      `Écart détail → wholesale de ${calc.spread.pct} % : ce modèle ${d}${(calc.spread.raisons || []).length ? ` (dont ${calc.spread.raisons.join(', ')})` : ''}.`,
      calc.ajustements.length ? `Ajustements selon les réponses : ${calc.ajustements.map((x) => x.libelle.toLowerCase()).join(', ')}.` : 'Aucun ajustement d\'état selon les réponses.'],
  };
}
