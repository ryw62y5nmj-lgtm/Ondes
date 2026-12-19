/* Comptes, accès (essai / abonnement / administrateur), apprentissage partagé et cache d'analyses, via Supabase. */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm';
import { SITE } from './config.js?v=2612190920';

export const sb = createClient(SITE.supabaseUrl, SITE.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, HEX64 = /^[0-9a-f]{64}$/;
export const ANALYSIS_VERSION = 'ondes-analyse-4';
const fail = (r) => { if (r.error) throw new Error(frError(r.error)); return r.data; };
export function frError(e) {
  const m = String(e?.message || e || '');
  if (/Invalid login credentials/i.test(m)) return 'Adresse ou mot de passe incorrect';
  if (/Email not confirmed/i.test(m)) return 'Adresse pas encore confirmée : ouvre le lien reçu par e-mail';
  if (/User already registered/i.test(m)) return 'Un compte existe déjà avec cette adresse';
  if (/Password should be at least/i.test(m)) return 'Mot de passe trop court (8 caractères minimum)';
  if (/rate limit|too many/i.test(m)) return 'Trop de tentatives, réessaie dans quelques minutes';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Connexion impossible au serveur';
  return m.slice(0, 200) || 'Erreur';
}

export async function currentUser() { const r = await sb.auth.getSession(); return r.data.session?.user || null; }
// Jeton de session (renouvelé automatiquement par Supabase), envoyé au serveur de séparation dans le cloud
export async function accessToken() { const r = await sb.auth.getSession(); return r.data.session?.access_token || null; }
export const onAuth = (fn) => sb.auth.onAuthStateChange((event, session) => fn(event, session?.user || null));
export async function signUp(email, password) {
  const r = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  fail(r); return { needsConfirm: !r.data.session };
}
export async function signIn(email, password) { fail(await sb.auth.signInWithPassword({ email, password })); }
export async function signOut() { await sb.auth.signOut(); }
export async function resetPassword(email) { fail(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); }
export async function setPassword(password) { fail(await sb.auth.updateUser({ password })); }
export async function requestImmediateStart() { return fail(await sb.rpc('request_immediate_start')); }
export async function myAccess() { return fail(await sb.rpc('my_access')) || null; }

/* Apprentissage partagé : chaque mesure ou avis est envoyé une fois (même identifiant = ignoré). */
export async function pushLearning(events) {
  const rows = events.filter((e) => e && UUID.test(String(e.id)) && (e.kind === 'mesure' || e.kind === 'avis' || e.kind === 'auto')).map((e) => ({
    id: e.id, kind: e.kind, ctx: String(e.ctx || '').slice(0, 40), tech: String(e.tech || '').slice(0, 40),
    passed: e.kind === 'mesure' ? !!e.passed : null, v: e.kind === 'avis' || e.kind === 'auto' ? (e.v > 0 ? 1 : -1) : null, pair: String(e.pair || '').slice(0, 140),
  }));
  for (let i = 0; i < rows.length; i += 200) fail(await sb.from('learning_events').upsert(rows.slice(i, i + 200), { onConflict: 'id', ignoreDuplicates: true }));
  return rows.length;
}
export async function sharedModel() { return fail(await sb.rpc('shared_model')) || []; }

/* Cache d'analyses par compte (empreinte SHA-256 du fichier, jamais le fichier lui-même). */
export async function readAnalysis(hash) {
  if (!HEX64.test(hash)) return null;
  const d = fail(await sb.from('track_analyses').select('payload').eq('fingerprint', hash).eq('version', ANALYSIS_VERSION).maybeSingle());
  return d?.payload || null;
}
export async function writeAnalysis(hash, payload) {
  if (!HEX64.test(hash)) return;
  const u = await currentUser(); if (!u) return;
  fail(await sb.from('track_analyses').upsert({ user_id: u.id, fingerprint: hash, version: ANALYSIS_VERSION, payload, updated_at: new Date().toISOString() }, { onConflict: 'user_id,fingerprint,version' }));
}

/* Administration (refusée par la base à tout autre compte que l'administrateur). */
// Playlists importées (titres et ordre), propres à chaque compte
export async function listPlaylists() { return fail(await sb.from('playlists').select('id,source,external_id,name,url,tracks,imported_at').order('imported_at', { ascending: false })) || []; }
export async function savePlaylist(p) {
  const u = await currentUser(); if (!u) throw new Error('connexion requise');
  return fail(await sb.from('playlists').upsert({ user_id: u.id, source: p.source, external_id: p.external_id, name: p.name, url: p.url || null, tracks: p.tracks, imported_at: new Date().toISOString() }, { onConflict: 'user_id,source,external_id' }));
}
export async function deletePlaylist(id) { return fail(await sb.from('playlists').delete().eq('id', id)); }
export async function adminUsers() { return fail(await sb.rpc('admin_list_users')) || []; }
export async function adminSetPremium(uid, months) { return fail(await sb.rpc('admin_set_premium', { target: uid, months })); }
export async function adminPayments() { return fail(await sb.from('payments').select('created_at,txn_type,payment_status,amount,currency,payer_email,applied').order('created_at', { ascending: false }).limit(40)) || []; }

/* Compte PayPal de réception (adresse PayPal ou ID marchand) : config.js s'il est rempli, sinon le réglage saisi
   par le propriétaire dans Supabase (secret PAYPAL_RECEIVER), lu auprès de la fonction de paiement. */
let merchant = SITE.paypalMerchantId || '';
export async function loadPublicConfig() {
  if (merchant) return;
  try { const r = await fetch(SITE.ipnUrl + '?config=1'); if (r.ok) merchant = String((await r.json())?.business || '').trim(); } catch (e) { console.warn('compte PayPal indisponible', e); }
  if (merchant) return;
  try { const c = fail(await sb.rpc('public_config')); merchant = String(c?.paypal_merchant_id || '').trim(); } catch (e) { console.warn('réglages publics indisponibles', e); }
}
const RECEIVER_OK = (v) => /^[A-Za-z0-9]{6,20}$/.test(v) || /^[^@\s]{1,64}@[^@\s]{1,190}\.[A-Za-z]{2,24}$/.test(v);
/* Lien d'abonnement PayPal (abonnement mensuel, le compte Ondes voyage dans « custom »). */
export function paypalUrl(uid) {
  if (!RECEIVER_OK(merchant) || !UUID.test(String(uid))) return null;
  const back = location.origin + location.pathname;
  const q = new URLSearchParams({
    cmd: '_xclick-subscriptions', business: merchant, item_name: 'Ondes · accès complet', item_number: 'ondes-mensuel',
    a3: SITE.price.toFixed(2), p3: '1', t3: 'M', src: '1', sra: '1', no_shipping: '1', no_note: '1', currency_code: 'EUR', lc: 'FR', charset: 'utf-8',
    custom: uid, notify_url: SITE.ipnUrl, return: back + '#paiement-ok', cancel_return: back,
  });
  return 'https://www.paypal.com/cgi-bin/webscr?' + q.toString();
}
