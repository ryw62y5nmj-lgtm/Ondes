// Tempo écrit dans le fichier par celui qui l'a produit ou vendu, comme le lisent FL Studio et les logiciels de DJ :
// - MP3 (et WAV/AIFF avec ID3) : cadre ID3v2 « TBPM » ;
// - FLAC / OGG : commentaire « BPM » (ou « TEMPO ») ;
// - M4A / MP4 : atome « tmpo » ;
// - WAV : bloc « acid » (boucles ACID, exports de logiciels de musique).
// Renvoie le tempo (40 à 300) ou null. Ne lève jamais d'erreur : un fichier mal étiqueté est simplement ignoré.

const num = s => {
  const m = String(s).replace(',', '.').match(/\d{2,3}(\.\d+)?/);
  const v = m ? +m[0] : NaN;
  return v >= 40 && v <= 300 ? v : null;
};
const ascii = (u, a, b) => { let s = ''; for (let i = a; i < b && i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
const syncsafe = (u, p) => (u[p] & 127) << 21 | (u[p + 1] & 127) << 14 | (u[p + 2] & 127) << 7 | (u[p + 3] & 127);
const be32 = (u, p) => (u[p] << 24 >>> 0) + (u[p + 1] << 16) + (u[p + 2] << 8) + u[p + 3];
const le32 = (u, p) => u[p] + (u[p + 1] << 8) + (u[p + 2] << 16) + (u[p + 3] << 24 >>> 0);

function id3(u, base) {
  if (u.length < base + 10 || ascii(u, base, base + 3) !== 'ID3') return null;
  const ver = u[base + 3], size = syncsafe(u, base + 6), end = Math.min(u.length, base + 10 + size);
  let p = base + 10;
  if (u[base + 5] & 0x40) p += ver === 4 ? syncsafe(u, p) : be32(u, p) + 4; // en-tête étendu
  if (ver === 2) { // ID3v2.2 : cadres de 3 lettres (« TBP »)
    while (p + 6 <= end) {
      const id = ascii(u, p, p + 3), fs = u[p + 3] << 16 | u[p + 4] << 8 | u[p + 5];
      if (!/^[A-Z0-9]{3}$/.test(id) || fs <= 0) break;
      if (id === 'TBP') return num(ascii(u, p + 7, p + 6 + fs).replace(/\0/g, ''));
      p += 6 + fs;
    }
    return null;
  }
  while (p + 10 <= end) {
    const id = ascii(u, p, p + 4), fs = ver === 4 ? syncsafe(u, p + 4) : be32(u, p + 4);
    if (!/^[A-Z0-9]{4}$/.test(id) || fs <= 0) break;
    if (id === 'TBPM') {
      const enc = u[p + 10], d = u.subarray(p + 11, p + 10 + fs);
      const s = enc === 1 || enc === 2 ? new TextDecoder(enc === 2 ? 'utf-16be' : 'utf-16').decode(d) : new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(d);
      return num(s.replace(/\0/g, ''));
    }
    p += 10 + fs;
  }
  return null;
}

function flac(u) {
  if (ascii(u, 0, 4) !== 'fLaC') return null;
  let p = 4;
  while (p + 4 <= u.length) {
    const last = u[p] & 128, type = u[p] & 127, len = u[p + 1] << 16 | u[p + 2] << 8 | u[p + 3];
    p += 4;
    if (type === 4) return vorbis(u, p, p + len);
    p += len;
    if (last) break;
  }
  return null;
}

function vorbis(u, a, b) { // commentaires Vorbis : longueur du fournisseur, nombre, puis « CLÉ=valeur »
  let q = a + 4 + le32(u, a);
  const cnt = le32(u, q); q += 4;
  for (let i = 0; i < cnt && q + 4 <= b; i++) {
    const l = le32(u, q); q += 4;
    const s = new TextDecoder('utf-8').decode(u.subarray(q, Math.min(b, q + l))); q += l;
    const m = s.match(/^(BPM|TEMPO|TBPM)=(.*)$/i);
    if (m) return num(m[2]);
  }
  return null;
}

function ogg(u) { // OGG Vorbis / Opus : le 2ᵉ paquet porte les commentaires
  if (ascii(u, 0, 4) !== 'OggS') return null;
  const lim = Math.min(u.length, 1 << 20);
  for (let i = 0; i + 8 < lim; i++) {
    if ((u[i] === 3 && ascii(u, i + 1, i + 7) === 'vorbis')) return vorbis(u, i + 7, lim);
    if (ascii(u, i, i + 8) === 'OpusTags') return vorbis(u, i + 8, lim);
  }
  return null;
}

function mp4(u) { // …/ilst/tmpo/data : [taille]['data'][type][langue][valeur sur 2 octets]
  if (ascii(u, 4, 8) !== 'ftyp') return null;
  for (let i = 0; i + 24 < u.length; i++) {
    if (u[i] === 0x74 && u[i + 1] === 0x6d && u[i + 2] === 0x70 && u[i + 3] === 0x6f && ascii(u, i + 8, i + 12) === 'data') {
      const v = u[i + 20] << 8 | u[i + 21];
      return v >= 40 && v <= 300 ? v : null;
    }
  }
  return null;
}

function riff(u) { // WAV : bloc « acid » (tempo en flottant à l'octet 20) ou ID3 intégré
  if (ascii(u, 0, 4) !== 'RIFF' || ascii(u, 8, 12) !== 'WAVE') return null;
  let p = 12;
  while (p + 8 <= u.length) {
    const id = ascii(u, p, p + 4), len = le32(u, p + 4), d = p + 8;
    if (id === 'acid' && len >= 24) {
      const v = new DataView(u.buffer, u.byteOffset + d + 20, 4).getFloat32(0, true);
      if (v >= 40 && v <= 300) return Math.round(v * 100) / 100;
    }
    if ((id === 'id3 ' || id === 'ID3 ')) { const r = id3(u, d); if (r) return r; }
    p = d + len + (len & 1);
  }
  return null;
}

export function readBpmTag(buf) {
  try {
    const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    return id3(u, 0) ?? flac(u) ?? ogg(u) ?? mp4(u) ?? riff(u) ?? null;
  } catch (e) {
    return null;
  }
}
