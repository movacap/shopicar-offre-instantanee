// Offres dynamiques (déc. 2026) : suivi hebdomadaire des véhicules et historique des offres (base Shopicar, fonctions track_* protégées par OFFER_DB_SECRET).
import { adminRpc } from './admin.js';

export const trackUpsert = (carId, phone, amount, at) => adminRpc('track_upsert', { p_car_id: carId, p_phone: phone || null, p_amount: Math.round(+amount || 0), p_at: at || new Date().toISOString() });
export const trackDue = (limit = 25) => adminRpc('track_due', { p_limit: limit });
export const trackRecord = (carId, amount, { shadow = true, review = false, audit = null, period }) =>
  adminRpc('track_record', { p_car_id: carId, p_amount: Math.round(amount), p_shadow: shadow, p_review: review, p_audit: audit, p_period: period });
export const trackSet = (carId, status, reason) => adminRpc('track_set', { p_car_id: carId, p_status: status, p_reason: reason || null });
export const trackHistory = (carIds, includeShadow = false) => adminRpc('track_history', { p_car_ids: carIds, p_include_shadow: !!includeShadow });

/** Lundi de la semaine (période d'une offre hebdomadaire : une seule par véhicule par semaine) */
export function weekStart(d = new Date()) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); }
