// Accès protégé par mot de passe (Vercel Routing Middleware) : toute l'app et ses API.
// Adresses publiques : https://www.shopicar.com/fr-ca/garage et /en-ca/garage (le site principal relaie ces chemins vers ce projet
// par une réécriture Vercel). La langue vient de l'adresse; /garage sans langue et la racine vont en français (fr-ca).
// Le mot de passe n'est pas dans le code : seulement son empreinte SHA-256. Après la bonne saisie, un témoin d'un an garde l'accès sur l'appareil.
// Production publique depuis déc. 2026 : OPEN_HOSTS passe sans mot de passe, et la démo n'est plus active par défaut en production.
//
// Anciennes adresses ai.shopicar.com (textos, QR, favoris) : avec GARAGE_REDIRECT=1 dans Vercel, toute page ouverte sur ai.shopicar.com
// est renvoyée (308) vers https://www.shopicar.com/fr-ca/garage avec le même chemin et les mêmes paramètres (?o=, ?qr=, utm_…).
// Les appels /api d'un onglet déjà ouvert ne sont pas redirigés (ils continuent de fonctionner). Retour arrière : retirer la variable.
const COOKIE = 'sc_acces';
const LANGS = ['fr-ca', 'en-ca'];
const DEFAULT_LANG = 'fr-ca';
const PUBLIC_ORIGIN = 'https://www.shopicar.com';
const LEGACY_HOSTS = new Set(['ai.shopicar.com']);
// Hôtes publics sans mot de passe : l'origine de production du relais (www.shopicar.com/…/garage) et les anciennes adresses
const OPEN_HOSTS = new Set(['garage-origin.shopicar.com', 'ai.shopicar.com', 'www.shopicar.com', 'shopicar.com']);

export const config = { matcher: ['/((?!favicon.png|logo-blanc.png|shopicar-logo-black.png|(?:en-ca|fr-ca)/garage/(?:favicon.png|logo-blanc.png|shopicar-logo-black.png)).*)'] };

const enc = new TextEncoder();
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
// Empreinte du mot de passe « shopi » (sha256 de « shopicar-acces:shopi »)
const EXPECTED = '8e439abf0ee31ea61eeea9f371791cfdab7df55089a668bd70d7bafcd1d54e1b';
// Valeur du témoin : dérivée de l'empreinte, jamais le mot de passe
const token = () => sha('cookie:' + EXPECTED);
const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' };

const T = {
  'fr-ca': { h: 'Accès privé', p: 'Entre le mot de passe pour continuer.', e: 'Mot de passe incorrect.', ph: 'Mot de passe', b: 'Entrer' },
  'en-ca': { h: 'Private access', p: 'Enter the password to continue.', e: 'Incorrect password.', ph: 'Password', b: 'Enter' },
};
const page = (err, lang) => { const t = T[lang]; const base = `/${lang}/garage`; return `<!doctype html><html lang="${lang === 'en-ca' ? 'en-CA' : 'fr-CA'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Shopicar</title>
<style>*{box-sizing:border-box}body{margin:0;font-family:Inter,-apple-system,system-ui,sans-serif;background:#000;color:#fff;min-height:100vh;display:grid;place-items:center;padding:24px}
form{width:100%;max-width:360px;display:flex;flex-direction:column;gap:14px}h1{font-size:28px;margin:0 0 4px;letter-spacing:-.03em}p{margin:0;color:#a3a3a3}
input{font-size:17px;padding:15px;border-radius:12px;border:1px solid #333;background:#111;color:#fff;width:100%}button{font-size:16px;font-weight:600;padding:15px;border:0;border-radius:12px;background:#0090FF;color:#fff}
.e{color:#ff6b6b;font-size:14px}</style></head><body><form method="POST" action="${base}/__acces"><img src="${base}/logo-blanc.png" alt="Shopicar" style="height:30px;align-self:flex-start;margin-bottom:12px">
<h1>${t.h}</h1><p>${t.p}</p>${err ? `<div class="e">${t.e}</div>` : ''}
<input type="password" name="p" autocomplete="current-password" autofocus placeholder="${t.ph}"><input type="hidden" name="r" value=""><button>${t.b}</button></form>
<script>document.querySelector('[name=r]').value=location.pathname+location.search</script></body></html>`; };

// Langue de l'adresse (/fr-ca/garage…, /en-ca/garage…), sinon null
const langOf = (p) => (/^\/(en-ca|fr-ca)\/garage(\/|$)/.exec(p) || [])[1] || null;
// Chemin public localisé : « / » → « /fr-ca/garage/ », « /garage/x » → « /fr-ca/garage/x », « /x » → « /fr-ca/garage/x », « /en-ca/garage… » inchangé
const toGarage = (p) => {
  if (langOf(p)) return p;
  const rest = p === '/garage' ? '/' : p.startsWith('/garage/') ? p.slice(7) : p;
  return `/${DEFAULT_LANG}/garage${rest === '' ? '/' : rest}`;
};

export default async function middleware(req) {
  const url = new URL(req.url);
  const host = (req.headers.get('host') || url.hostname).toLowerCase();

  // Ancienne adresse : les pages vont à www.shopicar.com/garage (jamais l'inverse)
  if (LEGACY_HOSTS.has(host) && process.env.GARAGE_REDIRECT === '1' && req.method === 'GET' && !url.pathname.includes('/api/') && !url.pathname.includes('__acces')) {
    return new Response(null, { status: 308, headers: { location: PUBLIC_ORIGIN + toGarage(url.pathname) + url.search, 'cache-control': 'no-store' } });
  }

  // Adresse sans langue (racine du relais, /garage…) : redirection relative vers la version française, mêmes paramètres
  const lang = langOf(url.pathname);
  if (!lang && req.method === 'GET' && !url.pathname.startsWith('/api/')) {
    return new Response(null, { status: 308, headers: { location: toGarage(url.pathname) + url.search, ...PRIVATE } });
  }
  const L = lang || DEFAULT_LANG;

  const tok = await token();
  if (url.pathname.endsWith('/__acces') && req.method === 'POST') {
    const f = await req.formData().catch(() => null);
    const p = String(f?.get('p') || ''); let r = String(f?.get('r') || `/${L}/garage/`);
    if (!r.startsWith('/') || r.startsWith('//') || r.includes('__acces')) r = `/${L}/garage/`;
    r = toGarage(r);
    if ((await sha('shopicar-acces:' + p)) !== EXPECTED) return new Response(page(true, L), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', ...PRIVATE } });
    // Location relative : le navigateur reste sur l'adresse qu'il affiche (www.shopicar.com), jamais sur l'origine du relais.
    // Témoin posé sur les deux langues : changer de langue ne redemande pas le mot de passe.
    const headers = new Headers({ location: r, ...PRIVATE });
    for (const l of LANGS) headers.append('set-cookie', `${COOKIE}=${tok}; Path=/${l}/garage; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
    return new Response(null, { status: 303, headers });
  }
  // Production ouverte au public (déc. 2026) : plus de mot de passe ; le staging et les aperçus restent protégés.
  if (OPEN_HOSTS.has(host)) return;
  const has = (req.headers.get('cookie') || '').split(/;\s*/).some((c) => c === `${COOKIE}=${tok}`);
  if (has) return; // accès accordé : la requête continue normalement
  if (url.pathname.includes('/api/')) return new Response(JSON.stringify({ error: L === 'en-ca' ? 'Private access' : 'Accès privé' }), { status: 401, headers: { 'content-type': 'application/json', ...PRIVATE } });
  return new Response(page(false, L), { status: 401, headers: { 'content-type': 'text/html; charset=utf-8', ...PRIVATE } });
}
