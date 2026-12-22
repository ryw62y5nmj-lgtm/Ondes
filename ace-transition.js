/* Planning and asynchronous API access. Audio never leaves the browser. */
export const ACE_MODELS=['acestep-v15-xl-turbo','acestep-v15-xl-sft','acestep-v15-xl-base','acestep-v15-turbo','acestep-v15-sft','acestep-v15-base'];
const NOTES=['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function keyName(k){return Number.isInteger(k?.pc)&&NOTES[k.pc]&&typeof k.minor==='boolean'?NOTES[k.pc]+(k.minor?' Minor':' Major'):null}
export function bridgeUrl(value){
  const u=new URL(value);
  if(u.username||u.password||u.search||u.hash||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw Error('Adresse HTTPS ou locale requise');
  return u.href.replace(/\/$/,'');
}
export function makeAcePlan(a,b,plan,settings){
  if(!plan?.verifier?.passed||!plan.align||!plan.harmony?.known||plan.harmony.score<0.85||!plan.verifier.align?.measured||plan.bDelay>0||plan.cuts?.length||plan.vox?.script||plan.stemsUsed||plan.dynZone)return null;
  if(!a?.key||!b?.key||Math.min(a.key.conf,b.key.conf)<0.4||!keyName(b.key))return null;
  if([a,b].some(x=>!x.grid||x.grid.confidence<0.55||x.grid.tempoStatus==='variable'||x.grid.tempoStatus==='unknown'||!x.grid.pulsesPerBar))return null;
  const bpm=plan.verifier.tempo?.targetBPM,bar=plan.barSec;
  if(!Number.isFinite(bpm)||bpm<60||bpm>200||!Number.isFinite(bar)||Math.abs(bar*bpm/60-4)>0.12)return null;
  // A bounded phrase in the middle; leave the clip borders and tempo return untouched.
  const available=Math.floor((plan.Lo-2*bar)/bar);
  const bars=Math.min(settings.bars,available);
  if(bars<2)return null;
  const start=(plan.preSec||0)+bar*Math.max(1,Math.floor((plan.Lo/bar-bars)/2));
  const seconds=bars*bar,creativity=clamp(settings.creativity,0,1);
  const energy=x=>x.loudness?.integratedLUFS;
  const level=Number.isFinite(energy(a))&&Number.isFinite(energy(b))?(energy(b)-energy(a)>2?'gradual build':energy(b)-energy(a)<-2?'gradual release':'steady energy'):'steady dynamics';
  const genre=['techno','house','rap','afro house','hardstyle','trance','pop','electronic','other'].includes(settings.genre)?settings.genre:'electronic';
  const style=creativity>0.65?'rhythmic fill and subtle rising texture':creativity>0.3?'short syncopated instrumental motif':'minimal tight percussion and soft harmonic texture';
  const prompt=`${genre} DJ transition, ${style}, ${level}, ${bars}-bar phrase, ${Math.round(bpm)} BPM, ${keyName(b.key)}, tight four-four downbeats, seamlessly loopable, sparse arrangement, no lyrics, no singing, no spoken voice, no heavy bass; preserve headroom. Outgoing tempo ${Math.round(a.grid.beatBPM)}, incoming tempo ${Math.round(b.grid.beatBPM)}, outgoing key ${keyName(a.key)}.`;
  return {start,seconds,bpm,bar, bars,key:b.key,sourceKey:a.key,creativity,model:settings.model,prompt,
    request:{model:settings.model,prompt,key_scale:keyName(b.key),bpm:Math.round(bpm),duration:clamp(seconds+2*bar,10,40),creativity}};
}
const abortError=()=>new DOMException('Aborted','AbortError');
function sleep(ms,signal){
  if(signal?.aborted)return Promise.reject(abortError());
  return new Promise((resolve,reject)=>{const done=()=>{signal?.removeEventListener('abort',cancel);resolve()};const id=setTimeout(done,ms);function cancel(){clearTimeout(id);reject(abortError())}signal?.addEventListener('abort',cancel,{once:true})});
}
export class AceClient{
  constructor(url,token,fetcher=globalThis.fetch){this.url=bridgeUrl(url);this.token=token;this.fetcher=fetcher}
  async request(path,signal,body,raw=false){
    if(signal?.aborted)throw abortError();
    const timeout=new AbortController(),cancel=()=>timeout.abort();
    signal?.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,20000);
    try{
      const r=await this.fetcher(this.url+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+this.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:timeout.signal,credentials:'omit',cache:'no-store',redirect:'error'});
      if(!r.ok)throw Error('Serveur ACE-Step : HTTP '+r.status);
      if(!raw)return await r.json();
      const size=Number(r.headers.get('Content-Length'));
      if(size>24*1024*1024)throw Error('Audio trop volumineux');
      const buf=await r.arrayBuffer();
      if(buf.byteLength>24*1024*1024||buf.byteLength<44)throw Error('Audio invalide');
      return buf;
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
  }
  health(signal){return this.request('/health',signal)}
  async generate(spec,deadline,signal,onStatus=()=>{}){
    const ttl=Math.min(300,(deadline-Date.now())/1000);
    if(ttl<5)throw Error('Délai insuffisant');
    let job=await this.request('/jobs',signal,{...spec,ttl,priority:spec.priority??0});
    if(!/^[a-f0-9]{64}$/.test(job.id))throw Error('Identifiant de tâche invalide');
    const id=job.id;
    while(Date.now()<deadline&&!signal?.aborted){
      onStatus(job.state);
      if(job.state==='ready')return this.request('/jobs/'+id+'/audio',signal,undefined,true);
      if(!['queued','running'].includes(job.state))throw Error(job.error||'Génération indisponible');
      await sleep(1800,signal);job=await this.request('/jobs/'+id,signal);
    }
    throw Error('Génération hors délai');
  }
}
