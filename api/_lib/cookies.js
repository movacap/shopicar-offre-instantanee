// Témoins de l'app servie sous www.shopicar.com/fr-ca/garage et /en-ca/garage : HttpOnly, jamais lisibles par les scripts de la page
// (le site principal charge GTM, Meta, Bing, Hotjar, Klaviyo… sur la même origine).
// L'app vit sous /fr-ca/garage et /en-ca/garage : chaque témoin est posé sur les deux chemins,
// pour que la session suive le client quand il change de langue (jamais envoyé au reste du site).
export const COOKIE_PATHS = ['/fr-ca/garage', '/en-ca/garage'];
export const VT_COOKIE = 'sc_vt'; // jeton du cellulaire confirmé par code texto (180 jours, vérifié par offer-dossier)
export const AK_COOKIE = 'sc_ak'; // clé Super Admin

export function readCookie(req, name) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) { try { return decodeURIComponent(part.slice(i + 1)); } catch { return ''; } }
  }
  return '';
}

export const cookie = (name, value, maxAge) => COOKIE_PATHS.map((path) =>
  `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);

export function addCookie(res, c) {
  const prev = res.getHeader('set-cookie');
  res.setHeader('set-cookie', [...(Array.isArray(prev) ? prev : prev ? [String(prev)] : []), ...(Array.isArray(c) ? c : [c])]);
}
