// Super Admin « Leads entrants » (déc. 2026) et journal des estimations calculées par le serveur de l'app.
// Appelé seulement par index.ts, après la vérification du secret x-db-secret (le serveur de l'app vérifie la clé Super Admin
// avant d'envoyer une action admin-*; valuation-log n'est jamais accepté depuis le navigateur par api/dossier.js).
const BUCKET = 'offer-dossiers';
const str = (v: unknown, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : v == null ? '' : String(v).trim().slice(0, n));
const small = (v: unknown, max = 150_000) => { try { const s = JSON.stringify(v ?? null); return s.length > max ? { trop_gros: true } : JSON.parse(s); } catch { return null; } };

// POST { action:'valuation-log', car_id?, vin, vehicle, answers, client, internal, fast_track, source?, lang? }
export async function valuationLog(sb: any, b: any) {
  const row = {
    app_car_id: /^[\w-]{4,60}$/.test(str(b.car_id, 60)) ? str(b.car_id, 60) : null,
    vin: str(b.vin, 17).toUpperCase() || null,
    vehicle: small(b.vehicle, 20_000) ?? {}, answers: small(b.answers, 30_000) ?? {},
    client: small(b.client, 30_000), internal: small(b.internal), fast_track: small(b.fast_track, 5_000),
    source: small(b.source, 5_000), lang: str(b.lang, 5) || null,
  };
  const { error } = await sb.from('offer_valuations').insert(row);
  if (error) return { status: 500, body: { error: error.message } };
  return { status: 200, body: { ok: true } };
}

const LIST_COLS = 'id, app_car_id, demo, status, vin, year, make, model, trim, km, prenom, phone_e164, phone_verified, postal, estimate, offer, final_offer, intent, fast_track, offers, inspek_token, archived, accepted_at, created_at, updated_at, state';

function bestOffer(offers: any[]) {
  let best = 0;
  for (const o of offers ?? []) if (o && (o.status ?? 'valid') === 'valid' && Number(o.amount) > best) best = Number(o.amount);
  return best || null;
}

// POST { action:'admin-leads', q?, demo?:boolean, archived?:boolean, before?:iso, limit? }
export async function adminLeads(sb: any, b: any) {
  const limit = Math.min(Math.max(Number(b.limit) || 50, 1), 100);
  let q = sb.from('offer_dossiers').select(LIST_COLS).order('created_at', { ascending: false }).limit(limit);
  if (!b.demo) q = q.eq('demo', false);
  if (!b.archived) q = q.eq('archived', false);
  if (b.before) q = q.lt('created_at', str(b.before, 40));
  const term = str(b.q, 60).replace(/[,()*%\\]/g, ' ').trim();
  if (term) {
    const t = `%${term}%`; const digits = term.replace(/\D/g, '');
    const ors = [`vin.ilike.${t}`, `make.ilike.${t}`, `model.ilike.${t}`, `prenom.ilike.${t}`, `postal.ilike.${t}`, `app_car_id.ilike.${t}`];
    if (digits.length >= 3) ors.push(`phone_e164.ilike.%${digits}%`);
    q = q.or(ors.join(','));
  }
  const { data, error } = await q;
  if (error) return { status: 500, body: { error: error.message } };
  const rows = (data ?? []) as any[];
  const ids = rows.map((r) => r.app_car_id);
  const vals: Record<string, any> = {}; const nFiles: Record<string, number> = {};
  if (ids.length) {
    const { data: vs } = await sb.from('offer_valuations').select('app_car_id, fast_track, source, created_at').in('app_car_id', ids).order('created_at', { ascending: false });
    for (const v of (vs ?? []) as any[]) if (!vals[v.app_car_id]) vals[v.app_car_id] = v;
    const { data: fs } = await sb.from('offer_dossier_files').select('dossier_id').in('dossier_id', rows.map((r) => r.id));
    for (const f of (fs ?? []) as any[]) nFiles[f.dossier_id] = (nFiles[f.dossier_id] ?? 0) + 1;
  }
  const items = rows.map((r) => {
    const st = r.state ?? {}; const v = vals[r.app_car_id];
    return {
      id: r.app_car_id, created_at: r.created_at, updated_at: r.updated_at, demo: r.demo, archived: r.archived,
      vehicle: [r.make, r.model, r.year].filter(Boolean).join(' '), trim: r.trim, vin: r.vin, km: r.km,
      prenom: r.prenom, nom: str(st.answers?.nom, 120) || null, phone: r.phone_e164, phone_verified: r.phone_verified, postal: r.postal,
      estimate: r.estimate, final_offer: r.final_offer, best_offer: bestOffer(r.offers), offers_n: (r.offers ?? []).length,
      status: r.status, prep: !!st.prep, wantMore: !!st.wantMore, accepted_at: r.accepted_at, initialAcceptedAt: st.initialAcceptedAt ?? null,
      cancel: st.cancelRequest?.status ?? null,
      // Déc. 2026 : offre à battre (prix souhaité par le client ou offre reçue d'un autre acheteur), affichée dans la liste
      wish: Number(st.wish) || null, estBeat: Number(st.estBeat) || null, estWho: str(st.estWho, 80) || null,
      fast_track: r.fast_track, fast_track_server: v?.fast_track ?? (st.fastTrackDetail && r.fast_track ? { ...r.fast_track, detail: st.fastTrackDetail } : null), source: v?.source ?? st.leadSource ?? null,
      snapshot: !!v || !!(st.valuation && st.valuation.internal), files: nFiles[r.id] ?? 0, in_360: !!r.inspek_token,
    };
  });
  return { status: 200, body: { ok: true, items, next: rows.length === limit ? rows[rows.length - 1].created_at : null } };
}

// POST { action:'admin-lead', id }
export async function adminLead(sb: any, b: any) {
  const appId = str(b.id, 60);
  const { data: r, error } = await sb.from('offer_dossiers').select('*').eq('app_car_id', appId).maybeSingle();
  if (error) return { status: 500, body: { error: error.message } };
  if (!r) return { status: 404, body: { error: 'not_found' } };
  delete (r as any).secret_hash;
  const [{ data: events }, { data: files }, { data: vals }, { data: profile }] = await Promise.all([
    sb.from('offer_dossier_events').select('type, data, at').eq('dossier_id', r.id).order('at', { ascending: true }).limit(200),
    sb.from('offer_dossier_files').select('kind, slot, name, mime, storage_path, created_at').eq('dossier_id', r.id).order('created_at', { ascending: true }),
    sb.from('offer_valuations').select('id, vin, vehicle, answers, client, internal, fast_track, source, lang, created_at').eq('app_car_id', appId).order('created_at', { ascending: false }).limit(10),
    r.phone_e164 ? sb.from('offer_profiles').select('full_name, email, address, city, postal').eq('phone_e164', r.phone_e164).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const fl = (files ?? []) as any[];
  const signed: Record<string, string> = {};
  if (fl.length) {
    const { data: su } = await sb.storage.from(BUCKET).createSignedUrls(fl.map((f) => f.storage_path), 86400);
    for (const x of (su ?? []) as any[]) if (x.signedUrl && x.path) signed[x.path] = x.signedUrl;
  }
  return { status: 200, body: { ok: true, dossier: r, events: events ?? [], profile: profile ?? null, valuations: vals ?? [],
    files: fl.map((f) => ({ kind: f.kind, slot: f.slot, name: f.name, mime: f.mime, url: signed[f.storage_path] ?? null, created_at: f.created_at })) } };
}
