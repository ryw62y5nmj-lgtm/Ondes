/* Cache des pistes sur cet appareil. Aucun envoi vers une base distante. */
export const STEM_MODEL_REV='ondes-stems-20261221-v1';
export const MAX_CACHE_BYTES=256*1024*1024;
export const MAX_ENTRY_BYTES=48*1024*1024;
const DB='ondes-stem-cache-v1', MAX_ENTRIES=64;
const revisionKey=uid=>JSON.stringify(['revision',String(uid)]);
export const stemBytes=r=>{
  if(!r)return 0;
  let n=-1,total=0;
  for(const k of ['vocals','drums','bass','other']){
    const s=r[k];if(!(s?.L instanceof Float32Array)||!(s?.R instanceof Float32Array)||!s.L.length||s.L.length!==s.R.length)return 0;
    if(n===-1)n=s.L.length;else if(n!==s.L.length)return 0;
    total+=s.L.byteLength+s.R.byteLength;
  }
  return total;
};
export const stemCacheKey=(uid,fp)=>uid&&fp?JSON.stringify([STEM_MODEL_REV,String(uid),fp]):null;
// LRU global, y compris les entrées des autres comptes de cet appareil.
export function evictionKeys(meta,bytes,key,limit=MAX_CACHE_BYTES,maxEntries=MAX_ENTRIES){
  const rest=meta.filter(e=>e.key!==key).sort((a,b)=>a.at-b.at);
  let total=rest.reduce((n,e)=>n+e.bytes,bytes),count=rest.length+1;
  const keys=[];
  while(rest.length&&(total>limit||count>maxEntries)){
    const e=rest.shift();keys.push(e.key);total-=e.bytes;count--;
  }
  return keys;
}
let opening=null,chain=Promise.resolve();
function dbOpen(){
  if(opening)return opening;
  opening=new Promise(resolve=>{
    if(typeof indexedDB==='undefined'){resolve(null);return}
    let done=false,req;
    const finish=db=>{if(done){db?.close();return}done=true;clearTimeout(timer);resolve(db)};
    const timer=setTimeout(()=>finish(null),1500);
    try{
      req=indexedDB.open(DB,1);
      req.onupgradeneeded=()=>{const db=req.result;db.createObjectStore('audio',{keyPath:'key'});db.createObjectStore('meta',{keyPath:'key'})};
      req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=null};finish(db)};
      req.onerror=()=>finish(null);req.onblocked=()=>finish(null);
    }catch{finish(null)}
  });
  const p=opening;p.then(db=>{if(!db&&opening===p)opening=null});return p;
}
// Sérialise les écritures et les effacements dans cette page. IndexedDB sérialise
// aussi les transactions readwrite entre onglets.
function enqueue(fn){
  const p=chain.then(async()=>{const db=await dbOpen();if(!db)return null;return fn(db)}).catch(()=>null);
  chain=p.then(()=>{});return p;
}
function transact(db,fn){
  return new Promise(resolve=>{
    let tx,result=null;
    try{tx=db.transaction(['audio','meta'],'readwrite');
      tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>resolve(null);
      fn(tx,v=>{result=v});
    }catch{try{tx?.abort()}catch{}resolve(null)}
  });
}
export function readStems(uid,fp,expectedLength){
  const key=stemCacheKey(uid,fp);if(!key)return Promise.resolve(null);
  return enqueue(db=>transact(db,(tx,set)=>{
    const a=tx.objectStore('audio'),m=tx.objectStore('meta'),r=a.get(key);
    r.onsuccess=()=>{
      const entry=r.result,bytes=stemBytes(entry?.stems);
      if(!bytes||bytes>MAX_ENTRY_BYTES||entry.stems.vocals.L.length!==expectedLength){if(entry){a.delete(key);m.delete(key)}return}
      m.put({key,uid:String(uid),bytes,at:Date.now()});set(entry.stems);
    };
  }));
}
export function writeStems(uid,fp,stems,valid=()=>true,revision='0'){
  const key=stemCacheKey(uid,fp),bytes=stemBytes(stems);
  if(!key||!bytes||bytes>MAX_ENTRY_BYTES)return Promise.resolve(false);
  return enqueue(db=>transact(db,(tx,set)=>{
    const a=tx.objectStore('audio'),m=tx.objectStore('meta'),r=m.getAll();
    r.onsuccess=()=>{
      if(!valid()){set(false);return}
      const marker=r.result.find(e=>e.key===revisionKey(uid));
      if((marker?.revision||'0')!==revision){set(false);return}
      for(const k of evictionKeys(r.result.filter(e=>e.kind!=='revision'),bytes,key)){a.delete(k);m.delete(k)}
      a.put({key,stems});m.put({key,uid:String(uid),bytes,at:Date.now()});set(true);
    };
  }));
}
export function clearStems(uid,revision='0',valid=()=>true){
  if(!uid)return Promise.resolve(false);
  return enqueue(db=>transact(db,(tx,set)=>{
    const a=tx.objectStore('audio'),m=tx.objectStore('meta'),r=m.getAll();
    r.onsuccess=()=>{
      if(!valid()){set(false);return}
      for(const e of r.result)if(e.uid===String(uid)&&e.kind!=='revision'){a.delete(e.key);m.delete(e.key)}
      m.put({key:revisionKey(uid),uid:String(uid),kind:'revision',revision});set(true)
    };
  }));
}
export function stemUsage(uid){
  if(!uid)return Promise.resolve(null);
  return enqueue(db=>transact(db,(tx,set)=>{
    const r=tx.objectStore('meta').getAll();
    r.onsuccess=()=>{const es=r.result.filter(e=>e.uid===String(uid)&&e.kind!=='revision');set({count:es.length,bytes:es.reduce((n,e)=>n+e.bytes,0)})};
  }));
}
