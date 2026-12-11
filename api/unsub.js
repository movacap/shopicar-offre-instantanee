// Courriel « Suivi de valeur » : lien de désabonnement en un clic (sans connexion). Arrête le suivi hebdomadaire du véhicule (textos et courriels).
// GET /api/unsub?c=<dossier>&t=<signature>&l=fr|en — la signature est faite par api/weekly.js avec OFFER_DB_SECRET.
import crypto from 'node:crypto';
import { trackSet } from './_lib/tracking.js';

export const unsubSig = (car) => crypto.createHmac('sha256', process.env.OFFER_DB_SECRET || '').update('unsub:' + car).digest('hex').slice(0, 32);
export const unsubUrl = (car, lang) => `https://shopicar.com/${lang === 'en' ? 'en-ca' : 'fr-ca'}/garage/api/unsub?c=${encodeURIComponent(car)}&t=${unsubSig(car)}&l=${lang === 'en' ? 'en' : 'fr'}`;

export default async function handler(req, res) {
  const car = String(req.query.c || ''), t = String(req.query.t || ''), en = req.query.l === 'en';
  res.setHeader('content-type', 'text/html; charset=utf-8'); res.setHeader('cache-control', 'no-store');
  const page = (title, msg) => `<!doctype html><html lang="${en ? 'en' : 'fr'}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#f5f5f5;margin:0;padding:40px 16px"><div style="max-width:480px;margin:auto;background:#fff;border-radius:16px;padding:28px">
<p style="color:#0090FF;font-weight:600;margin:0 0 8px">Shopicar</p><h1 style="font-size:22px;margin:0 0 10px">${title}</h1><p style="color:#444;line-height:1.5;margin:0">${msg}</p></div></body></html>`;
  const ok = /^[a-z0-9]{6,24}$/.test(car) && t.length === 32 && process.env.OFFER_DB_SECRET && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(unsubSig(car)));
  if (!ok) return res.status(400).send(page(en ? 'Invalid link' : 'Lien invalide', en ? 'This link is not valid. Reply STOP to our text messages to turn off tracking.' : 'Ce lien n\'est pas valide. Répondez STOP à nos textos pour désactiver le suivi.'));
  try { await trackSet(car, 'opted_out', 'désabonnement courriel'); }
  catch (e) { return res.status(502).send(page(en ? 'Please try again' : 'Réessayez', en ? 'We could not process your request. Please try again in a few minutes.' : 'Votre demande n\'a pas pu être traitée. Réessayez dans quelques minutes.')); }
  return res.status(200).send(page(en ? 'Tracking turned off' : 'Suivi désactivé', en ? 'You will no longer receive your weekly Shopicar offers for this vehicle. You can turn tracking back on anytime in My garage.' : 'Vous ne recevrez plus vos offres Shopicar hebdomadaires pour ce véhicule. Vous pouvez réactiver le suivi en tout temps dans Mon garage.'));
}
