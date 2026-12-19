// Ondes — import de playlists Spotify : titres et ordre seulement. Aucun son de Spotify n'est lu ni mixé ;
// Ondes range simplement les fichiers de l'utilisateur dans l'ordre de sa playlist.
// Connexion OAuth « PKCE » faite dans le navigateur (pas de secret), dans une fenêtre à part pour ne pas recharger Ondes
// (les fichiers chargés seraient perdus). Jeton de lecture des playlists, valable une heure, gardé sur l'appareil.
// Règles Spotify : transfert autorisé des métadonnées des playlists de l'utilisateur vers un autre service ;
// le contenu doit être attribué à Spotify, avec un lien vers la playlist.
import {SITE} from './config.js?v=2612190946';

const AUTH = 'https://accounts.spotify.com/authorize', TOKEN = 'https://accounts.spotify.com/api/token', API = 'https://api.spotify.com/v1';
const SCOPES = 'playlist-read-private playlist-read-collaborative';
const K = 'onde-v9-spotify-';
const store = {
  get: (s, k) => { try { return JSON.parse(s.getItem(K + k) || 'null'); } catch { return null; } },
  set: (s, k, v) => { try { s.setItem(K + k, JSON.stringify(v)); } catch {} },
  del: (s, k) => { try { s.removeItem(K + k); } catch {} },
};
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rnd = (n) => b64u(crypto.getRandomValues(new Uint8Array(n)));

export const clientId = () => String((store.get(localStorage, 'client') || SITE.spotifyClientId || '')).trim();
export const setClientId = (v) => { const id = String(v || '').trim(); if (/^[0-9a-f]{32}$/i.test(id)) { store.set(localStorage, 'client', id); return true; } return false; };
export const redirectUri = () => {
  const r = SITE.spotifyRedirect;
  try { if (r && new URL(r).origin === location.origin) return r; } catch {}
  return new URL('spotify-retour.html', location.href).href;
};

// À appeler directement depuis un appui (sinon la fenêtre est bloquée). Renvoie 'fenetre' ou 'onglet' (repli : Ondes sera rechargé).
export async function login() {
  const id = clientId();
  if (!id) throw new Error('identifiant de l’appli Spotify manquant');
  const win = window.open('', 'ondes-spotify', 'width=480,height=760');
  const verifier = rnd(48), state = rnd(16);
  const challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  store.set(localStorage, 'pkce', {verifier, state, t: Date.now()});
  const url = AUTH + '?' + new URLSearchParams({response_type: 'code', client_id: id, scope: SCOPES, redirect_uri: redirectUri(),
    state, code_challenge_method: 'S256', code_challenge: challenge});
  if (win) { win.location.href = url; return 'fenetre'; }
  location.assign(url);
  return 'onglet';
}

// Retour de Spotify (?code=…&state=…) : échange du code contre un jeton, puis adresse nettoyée.
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return null;
  const saved = store.get(localStorage, 'pkce');
  store.del(localStorage, 'pkce');
  history.replaceState(null, '', location.pathname + location.hash);
  if (q.has('error')) return {error: q.get('error') === 'access_denied' ? 'connexion à Spotify refusée' : 'Spotify a répondu : ' + q.get('error')};
  if (!saved || saved.state !== q.get('state') || Date.now() - saved.t > 15 * 60e3) return {error: 'connexion expirée ou ouverte ailleurs : recommence'};
  const r = await fetch(TOKEN, {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri(), client_id: clientId(), code_verifier: saved.verifier})});
  if (!r.ok) return {error: 'Spotify a refusé la connexion (' + r.status + ')'};
  const j = await r.json();
  store.set(localStorage, 'token', {a: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in || 3600) - 60) * 1000});
  return {ok: true};
}

const token = () => { const t = store.get(localStorage, 'token'); if (t && t.exp > Date.now()) return t.a; if (t) store.del(localStorage, 'token'); return null; };
export const connected = () => !!token();
export const disconnect = () => store.del(localStorage, 'token');

async function api(path) {
  const a = token();
  if (!a) throw new Error('connexion Spotify expirée : reconnecte-toi');
  const r = await fetch(path.startsWith('https://') ? path : API + path, {headers: {Authorization: 'Bearer ' + a}});
  if (r.status === 401) { disconnect(); throw new Error('connexion Spotify expirée : reconnecte-toi'); }
  if (r.status === 403) throw new Error('Spotify refuse l’accès (compte non autorisé dans l’appli Spotify ?)');
  if (r.status === 429) throw new Error('Spotify demande de patienter un peu');
  if (!r.ok) throw new Error('Spotify a répondu ' + r.status);
  return r.json();
}

export async function myPlaylists() {
  const out = [];
  let next = '/me/playlists?limit=50';
  while (next && out.length < 1000) {
    const j = await api(next);
    for (const p of j.items || []) if (p && p.id) out.push({id: p.id, name: String(p.name || 'Sans titre'), url: p.external_urls?.spotify || '',
      count: (p.items || p.tracks || {}).total ?? null, owner: p.owner?.display_name || ''});
    next = j.next;
  }
  return out;
}

export async function playlistTracks(id) {
  const out = [];
  let next = '/playlists/' + encodeURIComponent(id) + '/items?limit=100';
  while (next && out.length < 10000) {
    const j = await api(next);
    for (const it of j.items || []) {
      const t = it && (it.item || it.track);
      if (!t || (t.type && t.type !== 'track')) continue; // épisodes de podcast ignorés
      out.push({title: String(t.name || ''), artists: (t.artists || []).map((a) => a && a.name).filter(Boolean), ms: t.duration_ms || 0,
        isrc: t.external_ids?.isrc || null});
    }
    next = j.next;
  }
  return out;
}

// ---------- Correspondance avec les fichiers de l'utilisateur ----------
const STOP = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'l', 'de', 'du', 'des', 'of', 'and', 'et', 'n']);
const base = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '');
// titre « nu » : sans invités ni mentions de version (remaster, radio edit, explicit…)
export const normTitle = (s) => base(s)
  .replace(/[([][^)\]]*\b(?:feat|ft|featuring|with|avec)\b[^)\]]*[)\]]/g, ' ')
  .replace(/\s(?:feat|ft|featuring)\b.*$/, ' ')
  .replace(/\s[-—–]\s(?:(?:\d{4}\s)?remaster(?:ed)?|radio edit|explicit|clean|single version|album version|original mix|mono|stereo)\b.*$/, ' ')
  .replace(/[([](?:explicit|clean|(?:\d{4}\s)?remaster(?:ed)?[^)\]]*|radio edit|album version|single version)[)\]]/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const toks = (s) => normTitle(s).split(' ').filter((w) => w && !STOP.has(w));
const toksAll = (s) => base(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w) => w && !STOP.has(w));

export function matchScore(file, track) {
  const tt = toks(track.title);
  if (!tt.length) return 0;
  const ft = new Set(toksAll(file.name));
  let hit = 0;
  for (const w of tt) if (ft.has(w)) hit++;
  const cover = hit / tt.length;
  if (cover < 0.75) return 0;
  const at = new Set((track.artists || []).flatMap((a) => toks(a)));
  const artistHit = [...at].some((w) => w.length > 1 && ft.has(w));
  const extra = [...ft].filter((w) => !tt.includes(w) && !at.has(w) && !/^\d+$/.test(w) && !['feat', 'ft', 'featuring', 'remix', 'edit', 'version', 'explicit', 'clean', 'remastered', 'remaster', 'mp3', 'flac', 'wav', 'm4a'].includes(w)).length;
  let s = cover - 0.04 * Math.min(extra, 8) + (artistHit ? 0.15 : 0);
  const d = file.duration && track.ms ? Math.abs(file.duration - track.ms / 1000) : null;
  if (d != null) s += d <= 3 ? 0.25 : d <= 8 ? 0.05 : d > 20 ? -0.5 : -0.15;
  if (tt.length === 1 && !artistHit && !(d != null && d <= 3)) s -= 0.4; // titre d'un seul mot : il faut une preuve de plus
  if (/\bremix\b/.test(base(file.name)) !== /\bremix\b/.test(base(track.title))) s -= 0.3; // un remix n'est pas l'original
  return s;
}

// Associe chaque titre de la playlist à au plus un fichier (et inversement), les meilleures paires d'abord.
export function matchPlaylist(tracks, files, threshold = 0.7) {
  const pairs = [];
  tracks.forEach((t, pos) => files.forEach((f, k) => { const s = matchScore(f, t); if (s >= threshold) pairs.push({pos, k, s}); }));
  pairs.sort((x, y) => y.s - x.s);
  const usedT = new Set(), usedF = new Set(), found = [];
  for (const p of pairs) { if (usedT.has(p.pos) || usedF.has(p.k)) continue; usedT.add(p.pos); usedF.add(p.k); found.push(p); }
  found.sort((x, y) => x.pos - y.pos);
  return {found, missing: tracks.map((t, pos) => pos).filter((pos) => !usedT.has(pos))};
}
