// Shopicar — sauvegarde des dossiers de l'app Offre instantanée (ai.shopicar.com).
// Appelée seulement par le serveur de l'app (Vercel, api/dossier.js) avec l'en-tête x-db-secret
// (même valeur que OFFER_DB_SECRET dans Vercel, lue ici par get_offer_dossier_secret).
// Chaque dossier a aussi sa propre clé (générée sur l'appareil du client) : seule cette clé peut le modifier.
// POST { action:'save', id, key, demo, car }                 → crée ou met à jour le dossier (+ historique des changements de statut)
// POST { action:'file', id, key, kind, slot, name, mime, data } → photo, dommage ou document (stockage privé « offer-dossiers »)
// POST { action:'file-rm', id, key, kind, slot? }             → retire un fichier (ou tous les fichiers d'un type si slot est absent)
// POST { action:'otp-create', phone }  → nouveau code à 6 chiffres (renvoyé au serveur de l'app seulement, qui le texte au client); limites d'envoi par numéro
// POST { action:'otp-check', phone, code } → { ok, token } si le code est bon (5 essais au plus); le jeton prouve ensuite le numéro dans « save » (verify_token)
// POST { action:'garage', phone, verify_token } → tous les dossiers de ce cellulaire (compte = cellulaire confirmé), avec liens temporaires vers les photos
// POST { action:'profile-save', phone, verify_token, profile:{ full_name, email, address, city, postal } } → profil du compte (aussi renvoyé par « garage »)
// POST { action:'admin-cancels' } → demandes d'annulation des clients (Super Admin; le serveur de l'app vérifie la clé admin avant d'appeler)
// POST { action:'admin-cancel-set', id, decision:'confirm'|'reject', note? } → un acheteur Shopicar confirme ou refuse l'annulation
// POST { action:'admin-leads', q?, demo?, archived?, before?, limit? } → Super Admin « Leads entrants » : tous les dossiers, les plus récents d'abord (admin-leads.ts)
// POST { action:'admin-lead', id } → un lead complet : dossier, réponses, photos (liens 24 h), historique, estimations calculées (comparables, calcul, parcours)
// POST { action:'valuation-log', car_id, … } → appelé par api/estimate.js (serveur) : garde chaque estimation calculée dans offer_valuations
// Compte : un jeton de confirmation valide (180 jours) pour le cellulaire du dossier permet aussi de le modifier depuis un autre appareil, sans sa clé.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { adminLeads, adminLead, valuationLog } from './admin-leads.ts';

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
const str = (v: unknown, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : v == null ? '' : String(v).trim().slice(0, n));
const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
const ts = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n < 1e14 ? new Date(n).toISOString() : null; };
const toE164 = (raw: unknown) => { const d = String(raw ?? '').replace(/\D/g, ''); return d.length === 10 ? `+1${d}` : d.length === 11 && d.startsWith('1') ? `+${d}` : null; };
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const KINDS = new Set(['photo', 'dommage', 'document']);
const BUCKET = 'offer-dossiers';
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const PROFILE_COLS = 'full_name, email, address, city, postal';
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Le dossier tel que l'app le garde, sans images (elles vont dans le stockage) et borné en taille
function cleanState(car: any) {
  const { slots: _s, dmg: _d, photos: _p, photoBlobs: _b, ...rest } = car ?? {};
  const s = JSON.stringify(rest);
  return s.length > 200_000 ? { trop_gros: true } : JSON.parse(s);
}

function columns(car: any) {
  const v = car.vehicle ?? {}; const a = car.answers ?? {}; const s = car.search ?? {};
  return {
    status: str(car.prep && car.status === 'estimation' ? 'dossier_a_completer' : car.status, 40) || null,
    vin: str(car.vin, 17).toUpperCase() || null, year: num(v.year), make: str(v.make, 60) || null, model: str(v.model, 80) || null, trim: str(v.trim, 120) || null,
    km: num(a.km), prenom: str(a.prenom, 80) || null, phone_e164: toE164(a.cell), postal: str(a.postal, 10).toUpperCase() || null,
    estimate: num(car.estimate), offer: num(car.offer), final_offer: num(car.finalOffer),
    intent: str(car.intent || s.intent, 40) || null, wish: num(car.wish), fast_track: car.fastTrack ?? null,
    answers: a, valuation: car.valuation ?? null, pickup: car.pickup ?? null, rdv: car.rdv ?? null,
    offers: Array.isArray(s.offers) ? s.offers.slice(0, 50) : [], inspek_token: str(s.leadToken, 80) || null,
    prep_sent_at: ts(car.prepSentAt), accepted_at: ts(car.acceptedAt), expires_at: ts(car.expiresAt),
    archived: !!car.archived, state: cleanState(car), updated_at: new Date().toISOString(),
  };
}

// Cellulaire prouvé par le jeton reçu après le code texto (valide 180 jours)
async function tokenPhone(sb: any, vt: string) {
  if (!vt || vt.length < 20) return null;
  const { data } = await sb.from('phone_verifications').select('phone_e164, verified_at').eq('token_hash', await sha(vt)).not('verified_at', 'is', null).maybeSingle();
  if (!data || Date.now() - new Date(data.verified_at).getTime() > 180 * 864e5) return null;
  return data as { phone_e164: string; verified_at: string };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Méthode non permise' }, 405);
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: secret } = await sb.rpc('get_offer_dossier_secret');
    if (!secret || req.headers.get('x-db-secret') !== secret) return json({ error: 'Accès refusé' }, 403);
    const b = await req.json().catch(() => ({}));

    if (b.action === 'valuation-log' || b.action === 'admin-leads' || b.action === 'admin-lead') {
      const out = b.action === 'valuation-log' ? await valuationLog(sb, b) : b.action === 'admin-leads' ? await adminLeads(sb, b) : await adminLead(sb, b);
      return json(out.body, out.status);
    }

    if (b.action === 'otp-create' || b.action === 'otp-check') {
      const phone = toE164(b.phone);
      if (!phone) return json({ error: 'numero_invalide' }, 400);
      if (b.action === 'otp-create') {
        const since = (min: number) => new Date(Date.now() - min * 60000).toISOString();
        const { count: recent } = await sb.from('phone_verifications').select('id', { count: 'exact', head: true }).eq('phone_e164', phone).gte('created_at', since(15));
        const { count: day } = await sb.from('phone_verifications').select('id', { count: 'exact', head: true }).eq('phone_e164', phone).gte('created_at', since(1440));
        if ((recent ?? 0) >= 3 || (day ?? 0) >= 10) return json({ error: 'trop_de_codes' }, 429);
        const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
        const { error } = await sb.from('phone_verifications').insert({ phone_e164: phone, code_hash: await sha(phone + ':' + code) });
        if (error) return json({ error: error.message }, 500);
        return json({ ok: true, phone, code });
      }
      const code = str(b.code, 10).replace(/\D/g, '');
      const { data: v } = await sb.from('phone_verifications').select('id, code_hash, attempts, expires_at').eq('phone_e164', phone).is('verified_at', null).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!v || new Date(v.expires_at).getTime() < Date.now()) return json({ error: 'code_expire' }, 410);
      if (v.attempts >= 5) return json({ error: 'trop_essais' }, 429);
      if (code.length !== 6 || (await sha(phone + ':' + code)) !== v.code_hash) {
        await sb.from('phone_verifications').update({ attempts: v.attempts + 1 }).eq('id', v.id);
        return json({ error: 'code_invalide', restants: Math.max(0, 4 - v.attempts) }, 400);
      }
      const token = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, '0')).join('');
      await sb.from('phone_verifications').update({ verified_at: new Date().toISOString(), token_hash: await sha(token) }).eq('id', v.id);
      return json({ ok: true, phone, token });
    }

    // ---- Super Admin : demandes d'annulation (le serveur de l'app a déjà vérifié la clé admin) ----
    if (b.action === 'admin-cancels') {
      const { data, error } = await sb.from('offer_dossiers')
        .select('app_car_id, year, make, model, trim, prenom, phone_e164, estimate, final_offer, status, state, updated_at, demo')
        .not('state->cancelRequest', 'is', null).order('updated_at', { ascending: false }).limit(200);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, items: ((data ?? []) as any[]).map((r) => {
        const st = r.state ?? {};
        return { id: r.app_car_id, vehicle: [r.make, r.model, r.year].filter(Boolean).join(' '), trim: r.trim, prenom: r.prenom, phone: r.phone_e164,
          amount: r.final_offer ?? ((st.estimate ?? r.estimate ?? 0) + (st.initialBonus ?? 0)), confNo: st.confNo ?? null, status: r.status, demo: r.demo,
          pickup: st.pickup ?? null, request: st.cancelRequest, updated_at: r.updated_at };
      }) });
    }
    if (b.action === 'admin-cancel-set') {
      const appId = str(b.id, 60); const decision = b.decision === 'confirm' ? 'confirmed' : b.decision === 'reject' ? 'rejected' : null;
      if (!decision) return json({ error: 'Décision invalide' }, 400);
      const { data: row } = await sb.from('offer_dossiers').select('id, status, state').eq('app_car_id', appId).maybeSingle();
      if (!row) return json({ error: 'not_found' }, 404);
      const st: any = { ...(row.state ?? {}) };
      if (!st.cancelRequest) return json({ error: 'Aucune demande d\'annulation' }, 400);
      const now = Date.now();
      st.cancelRequest = { ...st.cancelRequest, status: decision, decidedAt: now, note: str(b.note, 500) || undefined };
      if (decision === 'confirmed') { st.prevStatus = st.status; st.status = 'annulee'; st.cancelledAt = now; }
      st.localAt = now; // les appareils du client prennent cette version à la prochaine synchro
      const upd: any = { state: st, updated_at: new Date(now).toISOString() };
      if (decision === 'confirmed') upd.status = 'annulee';
      const { error } = await sb.from('offer_dossiers').update(upd).eq('id', row.id);
      if (error) return json({ error: error.message }, 500);
      await sb.from('offer_dossier_events').insert({ dossier_id: row.id, type: 'annulation', data: { decision, de: row.status } });
      return json({ ok: true, state: st });
    }

    const vt = str(b.verify_token, 100);
    const tp = await tokenPhone(sb, vt);

    if (b.action === 'profile-save') {
      const phone = toE164(b.phone);
      if (!tp || !phone || tp.phone_e164 !== phone) return json({ error: 'non_connecte' }, 401);
      const pr = b.profile ?? {};
      const postal = str(pr.postal, 7).toUpperCase().replace(/^([A-Z]\d[A-Z])\s*(\d[A-Z]\d)$/, '$1 $2');
      const email = str(pr.email, 160).toLowerCase();
      if (email && !EMAIL_RX.test(email)) return json({ error: 'courriel_invalide' }, 400);
      const row: any = { phone_e164: phone, updated_at: new Date().toISOString() };
      for (const [k, v] of [['full_name', str(pr.full_name, 120)], ['email', email], ['address', str(pr.address, 200)], ['city', str(pr.city, 80)], ['postal', postal]] as const) if (v || pr[k] === '') row[k] = v || null;
      const { data, error } = await sb.from('offer_profiles').upsert(row, { onConflict: 'phone_e164' }).select(PROFILE_COLS).single();
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true, profile: data });
    }

    if (b.action === 'garage') {
      const phone = toE164(b.phone);
      if (!tp || !phone || tp.phone_e164 !== phone) return json({ error: 'non_connecte' }, 401);
      const { data: profile } = await sb.from('offer_profiles').select(PROFILE_COLS).eq('phone_e164', phone).maybeSingle();
      const { data: rows } = await sb.from('offer_dossiers').select('id, app_car_id, archived, state, updated_at').eq('phone_e164', phone).eq('phone_verified', true).order('created_at', { ascending: false }).limit(50);
      const list = (rows ?? []) as any[];
      const { data: files } = list.length ? await sb.from('offer_dossier_files').select('dossier_id, kind, slot, name, storage_path').in('dossier_id', list.map((r) => r.id)).in('kind', ['photo', 'dommage', 'document']) : { data: [] };
      const imgs = ((files ?? []) as any[]).filter((f) => f.kind !== 'document');
      const signed: Record<string, string> = {};
      if (imgs.length) {
        const { data: su } = await sb.storage.from(BUCKET).createSignedUrls(imgs.map((f) => f.storage_path), 7 * 86400);
        for (const x of (su ?? []) as any[]) if (x.signedUrl && x.path) signed[x.path] = x.signedUrl;
      }
      return json({ ok: true, profile: profile ?? null, cars: list.map((r) => {
        const fs = ((files ?? []) as any[]).filter((f) => f.dossier_id === r.id);
        const slots: Record<string, string> = {}; const dmg: string[] = []; const docs: Record<string, string> = {};
        for (const f of fs) {
          if (f.kind === 'photo' && signed[f.storage_path]) slots[f.slot] = signed[f.storage_path];
          else if (f.kind === 'dommage' && signed[f.storage_path]) dmg[Number(String(f.slot).replace(/\D/g, '')) || 0] = signed[f.storage_path];
          else if (f.kind === 'document') docs[f.slot] = f.name || f.slot;
        }
        return { id: r.app_car_id, archived: r.archived, updated_at: r.updated_at, state: r.state, slots, dmg: dmg.filter(Boolean), docs };
      }) });
    }

    const appId = str(b.id, 60); const key = str(b.key, 100);
    if (!/^[\w-]{4,60}$/.test(appId) || key.length < 20) return json({ error: 'Dossier invalide' }, 400);
    const keyHash = await sha(key);
    const { data: ex } = await sb.from('offer_dossiers').select('id, secret_hash, status, phone_e164, phone_verified, state').eq('app_car_id', appId).maybeSingle();
    if (ex && ex.secret_hash !== keyHash && !(tp && ex.phone_verified && tp.phone_e164 === ex.phone_e164)) return json({ error: 'Accès refusé' }, 403);

    if (b.action === 'save') {
      const car = b.car ?? {};
      if (typeof car !== 'object') return json({ error: 'Dossier invalide' }, 400);
      // La décision d'un acheteur Shopicar (annulation) prime sur une copie plus ancienne envoyée par un appareil
      const sc = (ex?.state ?? {}).cancelRequest;
      if (sc && ['confirmed', 'rejected'].includes(sc.status) && (!car.cancelRequest || (car.cancelRequest.decidedAt ?? 0) < (sc.decidedAt ?? 0)) && (car.cancelRequest?.at ?? 0) <= (sc.at ?? 0)) {
        car.cancelRequest = sc;
        if (sc.status === 'confirmed') { car.status = 'annulee'; car.cancelledAt = ex.state.cancelledAt; }
      }
      const cols: any = columns(car);
      cols.phone_verified = !!(tp && cols.phone_e164 && tp.phone_e164 === cols.phone_e164);
      cols.phone_verified_at = cols.phone_verified ? tp!.verified_at : null;
      if (!ex) {
        const { data: ins, error } = await sb.from('offer_dossiers').insert({ app_car_id: appId, secret_hash: keyHash, demo: !!b.demo, ...cols, created_at: ts(car.createdAt) ?? new Date().toISOString() }).select('id').single();
        if (error || !ins) {
          if (error?.code === '23505') return json({ error: 'Accès refusé' }, 403); // créé en même temps ailleurs avec une autre clé
          return json({ error: error?.message ?? 'Sauvegarde impossible' }, 500);
        }
        await sb.from('offer_dossier_events').insert({ dossier_id: ins.id, type: 'statut', data: { de: null, a: cols.status } });
        return json({ ok: true, created: true });
      }
      const { error } = await sb.from('offer_dossiers').update(cols).eq('id', ex.id);
      if (error) return json({ error: error.message }, 500);
      if (cols.status !== ex.status) await sb.from('offer_dossier_events').insert({ dossier_id: ex.id, type: 'statut', data: { de: ex.status, a: cols.status } });
      return json({ ok: true });
    }

    if (!ex) return json({ error: 'not_found' }, 404);
    const kind = str(b.kind, 20); const slot = str(b.slot, 40);
    if (!KINDS.has(kind)) return json({ error: 'Type de fichier invalide' }, 400);

    if (b.action === 'file') {
      if (!/^[\w-]{1,40}$/.test(slot)) return json({ error: 'Emplacement invalide' }, 400);
      const mime = str(b.mime, 60); const ext = EXT[mime];
      if (!ext) return json({ error: 'Format non permis' }, 400);
      const bytes = Uint8Array.from(atob(String(b.data ?? '').replace(/^data:[^,]+,/, '')), (c) => c.charCodeAt(0));
      if (bytes.length < 500 || bytes.length > 8_000_000) return json({ error: 'Fichier invalide' }, 400);
      const path = `${ex.id}/${kind}/${slot}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
      if (up.error) return json({ error: up.error.message }, 500);
      const { data: old } = await sb.from('offer_dossier_files').select('id, storage_path').eq('dossier_id', ex.id).eq('kind', kind).eq('slot', slot).maybeSingle();
      const row = { dossier_id: ex.id, kind, slot, name: str(b.name, 200) || null, mime, bytes: bytes.length, storage_path: path, created_at: new Date().toISOString() };
      const { error } = await sb.from('offer_dossier_files').upsert(row, { onConflict: 'dossier_id,kind,slot' });
      if (error) { await sb.storage.from(BUCKET).remove([path]); return json({ error: error.message }, 500); }
      if (old?.storage_path) await sb.storage.from(BUCKET).remove([old.storage_path]);
      return json({ ok: true });
    }

    if (b.action === 'file-rm') {
      let q = sb.from('offer_dossier_files').select('id, storage_path').eq('dossier_id', ex.id).eq('kind', kind);
      if (slot) q = q.eq('slot', slot);
      const { data: rows } = await q;
      const list = (rows ?? []) as any[];
      if (list.length) {
        await sb.storage.from(BUCKET).remove(list.map((r) => r.storage_path));
        await sb.from('offer_dossier_files').delete().in('id', list.map((r) => r.id));
      }
      return json({ ok: true, removed: list.length });
    }
    return json({ error: 'Action inconnue' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
