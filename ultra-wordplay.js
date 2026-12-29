// Indexed word cues from a track's own ID3v2 synchronized lyrics. Keep only
// repeated token IDs and their local timestamps, never the lyrics themselves.
const headerText = new TextDecoder('latin1');
const uint32 = (data, pos) => data[pos] * 0x1000000 + data[pos+1] * 65536 + data[pos+2] * 256 + data[pos+3];
const tagSize = (data, pos) => {
  const size = data.subarray(pos, pos+4);
  return size.length === 4 && size.every(x => x < 128) ? size.reduce((acc,x) => acc*128+x,0) : -1;
};

function lyricFrame(data) {
  if (data.length < 8 || data[4] !== 2 || data[5] !== 1 || data[0] > 3) return [];
  const wide = data[0] === 1 || data[0] === 2;
  let encoding = ['latin1','utf-16le','utf-16be','utf-8'][data[0]];
  let pos = 6;
  function string() {
    const start = pos, step = wide ? 2 : 1;
    while (pos+step <= data.length && (data[pos] || (wide && data[pos+1]))) pos += step;
    if (pos+step > data.length || pos-start > 2048) return null;
    const bytes = data.subarray(start,pos);
    pos += step;
    if (data[0] === 1 && bytes.length>=2) {
      if(bytes[0]===255 && bytes[1]===254) encoding='utf-16le';
      if(bytes[0]===254 && bytes[1]===255) encoding='utf-16be';
    }
    return new TextDecoder(encoding).decode(bytes);
  }
  if (string() === null) return [];
  const words = [], ids = new Map(), repeated = new Set();
  let prevTime = -1;
  while (pos < data.length) {
    if(words.length >= 8192) return [];
    const raw = string();
    if (raw === null || pos+4 > data.length) return [];
    const at = uint32(data,pos)/1000;
    pos += 4;
    if (at < prevTime) return [];
    prevTime = at;
    // SYLT entries can be syllables. Join continuations before matching.
    if(words.length && !/^\s/u.test(raw)) words.at(-1).text += raw;
    else words.push({at,text:raw});
  }
  const cues=[];
  for(let i=0;i<words.length;i++) {
    const text=words[i].text.normalize('NFC').trim().toLowerCase().replace(/^[\p{P}]+|[\p{P}]+$/gu,'');
    if(!/^\p{L}[\p{L}\p{M}'’-]{1,39}$/u.test(text))continue;
    if(ids.has(text))repeated.add(ids.get(text));
    else ids.set(text,ids.size);
    cues.push({id:ids.get(text),at:words[i].at,end:words[i+1]?.at??words[i].at});
  }
  return cues.filter(c=>repeated.has(c.id));
}

export function readWordCues(buffer) {
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const version = data[3];
  if(data.length<10 || headerText.decode(data.subarray(0,3))!=='ID3' ||
     ![3,4].includes(version) || (data[5]&0xc0)) return [];
  const end = 10+tagSize(data,6);
  if(end<10 || end>data.length) return [];
  for(let pos=10;pos+10<=end;) {
    const id=headerText.decode(data.subarray(pos,pos+4));
    const size=version===4 ? tagSize(data,pos+4) : uint32(data,pos+4);
    if(!/^[A-Z0-9]{4}$/.test(id) || size<=0 || size>end-pos-10) break;
    if(id==='SYLT' && !data[pos+9] && size<=512*1024) {
      const cues=lyricFrame(data.subarray(pos+10,pos+10+size));
      if(cues.length)return cues;
    }
    pos+=10+size;
  }
  return [];
}

// Pick a complete, recently sung word that anticipates the same upcoming word.
// Both occurrences use absolute time in the original file, before any effects.
export function wordPickup(cues,start,end,beat) {
  if(!Array.isArray(cues)||!(beat>0))return null;
  const next=cues.find(c=>c.at>=end-.015 && c.at<=end+beat);
  if(!next)return null;
  return cues.findLast(c=>c.id===next.id && c.end<=start && c.at>=start-2*beat &&
    c.end-c.at>=.09 && c.end-c.at<=Math.min(.45,beat*.88)) || null;
}
