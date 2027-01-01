import {incomingVoice,outgoingVoice} from './vocal-source.js?v=2701010003';
import {finishState,heardFinish,scratchProposal,vocalLeadProposal,buildVocalLead,relayBars,buildScratchTransition,scratchPosition,scratchLabel} from './scratch-transition.js?v=2701010003';
import {readWordCues} from './ultra-wordplay.js?v=2612292500';
import {EVIDENCE_VERSION,technicalBias} from './intelligence-v4.js';
import {createAppearance,displayClock,displayDecks} from './appearance.js?v=2701010003';
/* Ondes — interface + moteur de transition + compte (Supabase, chargé à part dans account.js).
   Toute la lecture est programmée sur l'horloge de l'AudioContext :
   titre A natif → clip de transition (rendu et vérifié à l'avance) → titre B natif à partir de `resume`. */
import {collectivePrior} from './collective-learning.js?v=2612251320';
import {leadRatePoints,leadSourceOffset,leadElapsedAtSource,audioClockPosition,grandMixSourceTime,grandMixAudioTime} from './mix-clock.js?v=2612272000';
import {fitRanker,scoreRanker,personalVoteBias} from './transition-ranker.js?v=2612271200';
import {STEM_MODEL_REV,MAX_ENTRY_BYTES,stemBytes,readStems,writeStems,clearStems,stemUsage} from './stem-cache.js?v=2612210200';
import {SITE} from './config.js?v=2612201806';
import {STRUCTURE_VERSION,detectMusicStructure} from './music-structure.js?v=2612292400';
import {readBpmTag} from './tags.js?v=2612201806';
import {stemGains,PEAK_CEILING} from './dsp.js?v=2612292400';
import {buildUltraMix,buildLocalUltra,ultraGains,ULTRA} from './ultramix.js?v=2701010003';
import {ULTRA_STYLES} from './ultra-arrangement.js?v=2612312300';
import {buildGrandMix,buildGrandMixRecovery,buildJoinedGrandMixRecovery,applyGrandMixCueCuts,joinedRecoveryPlacement,precomputeGrandMixChroma,gmGains,gmScene,grandMixHandoffEnd,joinedGrandMixWindow} from './grandmix.js?v=2612312402';
import {grandMixGrid,createEngine,buildTransition,analyseFile,planTransition,buildBest,buildContinuityMix,autoIntensity,pairContext,CONFIG,pairScore,normGain,effectiveLUFS,intensityLabel,sampleCurve,integrate,autoOf,TECHNIQUES,viewCurve} from './engine.js?v=2701010003';

const $=id=>document.getElementById(id);
const CACHE_VER='v9-13',DB_NAME='onde-v9';
const ls=(k,v)=>{try{if(v===undefined)return localStorage.getItem('onde-v9-'+k);localStorage.setItem('onde-v9-'+k,v)}catch{return null}};
const uiPhrase=value=>globalThis.OndesLanguage?.phrase(value)??value;
const paper4d=createAppearance({root:document.documentElement,panel:$('paper4dPanel'),toggle:$('paper4dEnabled'),nightButton:$('paper4dNight'),read:ls,write:ls,themeColor:document.querySelector('meta[name="theme-color"]')});
const time=s=>{s=Math.max(0,isFinite(s)?s:0);return Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const frText=x=>String(x).replace(/(\d)\.(\d)/g,'$1,$2');
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const frNum=(v,d=1)=>v==null?'—':Number(v).toFixed(d).replace('.',',');
const seconds=s=>Number.isFinite(s)?s.toLocaleString('fr-FR',{maximumFractionDigits:1})+' s':'—';
const techLabel=k=>TECHNIQUES[k]?.label||k||'—';

/* ---------- État ---------- */
// Mémoire de diversité locale : uniquement les identifiants de techniques,
// gestes et profils effectivement joués, jamais les titres ou les fichiers.
const diversityKey='mix-diversity-v2';
const remixIds=new Set(['drumSwap','grooveSwap','beatJuggling','acapellaDrop','loopRoll','melodySwitch','fakeDrop']);
function loadDiversity(){
  try{const x=JSON.parse(ls(diversityKey)||'{}');const list=(key,n)=>Array.isArray(x[key])?x[key].filter(v=>typeof v==='string'&&v.length<=80).slice(-n):[];
    return {entryVariant:[0,1,2].includes(x.entryVariant)?x.entryVariant:null,entries:list('entries',8).filter(v=>['cuts','loop','combo'].includes(v)||remixIds.has(v)),tech:list('tech',8),profiles:list('profiles',12),gestures:list('gestures',12),variants:list('variants',8),remixes:list('remixes',8).filter(v=>remixIds.has(v)),combos:list('combos',12),placements:list('placements',6),patterns:list('patterns',6),vocalCuts:list('vocalCuts',6),ultraProfiles:list('ultraProfiles',6),ultraDonors:list('ultraDonors',6)}
  }catch{return {entryVariant:null,entries:[],tech:[],profiles:[],gestures:[],variants:[],remixes:[],combos:[],placements:[],patterns:[],vocalCuts:[],ultraProfiles:[],ultraDonors:[]}}
}
const previousMix=loadDiversity();
const S={tracks:[],cur:-1,nextIdx:-1,playing:false,played:new Set(),history:[],mix:null,override:null,pairInten:{},pairTech:{},recentEntries:previousMix.entries,recentEntryVariant:previousMix.entryVariant,recentTechniques:previousMix.tech,recentProfiles:previousMix.profiles,recentGesturePairs:previousMix.gestures,nextId:1,seeking:false,loading:false,importing:false};
const P={gen:0,srcA:null,gainA:null,startedAt:0,startPos:0,sched:null,baseGain:1};
let prepController=new AbortController(),prepTail=Promise.resolve(),decodeTail=Promise.resolve();
function advanceGeneration(reason){
  prepController.abort();prepController=new AbortController();const gen=++P.gen;
  diagnostic('generation',{reason});return gen;
}
function checkGeneration(gen,signal){if(gen!==P.gen||signal?.aborted)throw new Error('préparation remplacée')}
function queuePrep(gen,run){
  const signal=prepController.signal;
  const task=prepTail.then(async()=>{if(gen!==P.gen||signal.aborted)return;return run(signal)});
  prepTail=task.then(()=>{},e=>{if(gen===P.gen){diagnostic('prep-error',{message:String(e.message||e).slice(0,160)});console.error(e)}});
  return task;
}
function preparationEngine(gen,signal){
  const worker=createEngine('engine-worker.js?v=2701010003');
  const abort=()=>worker.terminate();signal.addEventListener('abort',abort,{once:true});
  return {call:async(...args)=>{checkGeneration(gen,signal);diagnostic('worker',{op:args[0].op});const r=await worker.call(...args);checkGeneration(gen,signal);return r},
    close(){signal.removeEventListener('abort',abort);worker.terminate()}};
}
let ctx=null,masterIn=null,engine=null,fxViews=[],fxPlan=null,lastLock=null,paused=false;

// Journal local borné, sans données audio ni identifiants de compte ajoutés. Aucun envoi réseau.
const DIAG_KEY='diagnostics-v1';let diagRows=[];
try{const rows=JSON.parse(ls(DIAG_KEY)||'[]');if(Array.isArray(rows))diagRows=rows.slice(-79)}catch{}
const previousDiag=diagRows.at(-1),diagSession=Date.now().toString(36);
let diagTimer=null;
function persistDiagnostics(){
  if(diagTimer!==null)clearTimeout(diagTimer);diagTimer=null;ls(DIAG_KEY,JSON.stringify(diagRows));
}
function diagnostic(event,detail={}){
  const bytes=S.tracks.reduce((n,t)=>n+(t.buffer?t.buffer.length*t.buffer.numberOfChannels*4:0),0);
  diagRows.push({at:new Date().toISOString(),session:diagSession,event,gen:P.gen,track:S.cur,next:S.nextIdx,playing:S.playing,bufferMB:Math.round(bytes/1048576),...detail});
  if(diagRows.length>80)diagRows.shift();
  if(event==='worker'){
    if(diagTimer===null)diagTimer=setTimeout(persistDiagnostics,400);
  }else persistDiagnostics();
}
diagnostic('startup',{previous:previousDiag?.event||null});
window.addEventListener('error',e=>diagnostic('error',{message:String(e.message||'erreur').slice(0,160)}));
window.addEventListener('unhandledrejection',e=>diagnostic('rejection',{message:String(e.reason?.message||e.reason||'erreur').slice(0,160)}));
window.addEventListener('pagehide',e=>diagnostic('pagehide',{persisted:e.persisted}));
setInterval(()=>{if(S.playing||S.loading)diagnostic('heartbeat',{audioState:ctx?.state,schedule:P.sched?.kind||null})},15000);
function status(t,bad=false){$('status').textContent=t;$('status').classList.toggle('error',bad)}
const grid=x=>Math.round(x*ctx.sampleRate)/ctx.sampleRate; // instants et positions alignés sur la grille d'échantillons : pas d'interpolation fractionnaire
// iOS / Safari : la session audio par défaut est « ambient », donc coupée par l'interrupteur silence ; « playback » la traite comme une lecture musicale.
// Le moteur audio peut passer à B alors que l'écran ne se redessine
// plus. L'horloge audio reste la seule référence, même après une pause.
function syncPlayback(sc=P.sched){
  if(!sc||sc!==P.sched||!ctx||ctx.state!=='running'||paused||!S.playing||
     !(ctx.currentTime>=sc.tSwap))return;
  handoff();
}
let backgroundClock=null;
function resumeIfNeeded(){
  if(backgroundClock!==null){clearInterval(backgroundClock);backgroundClock=null}
  if(document.hidden){
    // Secours pour une fin de clip différée ou un enchaînement sans clip.
    backgroundClock=setInterval(()=>syncPlayback(),1000);
  }else if(ctx&&!paused&&S.playing&&ctx.state!=='running'&&ctx.state!=='closed'){
    ctx.resume().then(()=>syncPlayback()).catch(()=>{});
  }
  syncPlayback();
}
document.addEventListener('visibilitychange',resumeIfNeeded);window.addEventListener('pageshow',resumeIfNeeded);
function ensureCtx(){
  if(ctx)return ctx;
  try{if(navigator.audioSession&&navigator.audioSession.type!=='playback')navigator.audioSession.type='playback'}catch{}
  ctx=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'playback'});
  ctx.onstatechange=()=>{if(ctx.state==='running')syncPlayback();else if(ctx.state!=='running'&&ctx.state!=='closed'&&!paused&&S.playing&&document.hidden)status('Lecture suspendue par le système · reprise à ton retour')};
  masterIn=ctx.createGain();
  // filet de sécurité seulement : seuil −0,3 dBFS, au-dessus de tout ce que produit Ondes (titres et clips plafonnés à −1 dBFS). L'ancien réglage (−1,5 dBFS, 2 ms / 80 ms)
  // agissait sur chaque crête des clips de transition et déformait l'onde des basses : une des causes des craquements.
  const lim=ctx.createDynamicsCompressor();lim.threshold.value=-0.3;lim.knee.value=0;lim.ratio.value=20;lim.attack.value=0.003;lim.release.value=0.25;
  masterIn.connect(lim);lim.connect(ctx.destination);
  return ctx;
}
function getEngine(){return engine||(engine=createEngine('engine-worker.js?v=2701010003'))}

/* ---------- Cache d'analyse (IndexedDB, empreinte SHA-256) ---------- */
const idb=()=>new Promise((res,rej)=>{const r=indexedDB.open(DB_NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore('a');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
async function cacheGet(k){let d;try{d=await idb();return await new Promise((res,rej)=>{const q=d.transaction('a').objectStore('a').get(k);q.onsuccess=()=>res(q.result||null);q.onerror=()=>rej(q.error)})}catch{return null}finally{d?.close()}}
async function cachePut(k,v){let d;try{d=await idb();await new Promise((res,rej)=>{const tx=d.transaction('a','readwrite');tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error);tx.onerror=()=>rej(tx.error);tx.objectStore('a').put(v,k)})}catch{}finally{d?.close()}}
async function sha256(buf){const h=await crypto.subtle.digest('SHA-256',buf);return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,'0')).join('')}

/* ---------- Bibliothèque ---------- */
const cleanName=n=>n.replace(/\.[^.]+$/,'').replace(/^\s*(?:[0-9a-f]{8}-)?\s*\d{1,3}\s*[._ -]+\s*/i,'').replace(/_/g,' ').replace(/\s+-\s+\d*\s*-?\s*/g,' — ').replace(/\s+/g,' ').trim()||n;
const ready=i=>!!S.tracks[i]&&S.tracks[i].status==='ok';
const keyTxt=t=>{const k=t?.analysis?.key;return k?k.name+' '+k.camelot+(k.conf<0.4?' ?':''):'—'};
const bpmOf=t=>t?.analysis?.grid?.beatBPM;
// Tempo affiché. L'analyse lit en demi-temps les morceaux dont la caisse claire tombe une fois par mesure (trap, drill : 140 → 70),
// ce qui ne change rien au mix (mêmes temps, mêmes mesures). On affiche la convention des DJ : en dessous de 75,3 en demi-temps → double.
// Un appui sur le tempo d'un titre dans la bibliothèque bascule entre les deux lectures (mémorisé pour ce fichier).
// Ordre de priorité : le choix de l'utilisateur, puis le tempo écrit dans le fichier (s'il tombe sur la même pulsation, à l'octave près),
// puis la règle ci-dessus.
const tagFactor=t=>{const tb=t?.tagBpm,b=bpmOf(t);if(!tb||!Number.isFinite(b))return null;for(const f of [1,2,0.5,4,0.25])if(Math.abs(b*f/tb-1)<0.04)return f;return null};
const bpmFactor=t=>{const o=t?.hash?ls('bpmX:'+t.hash):null;if(o==='2'||o==='1'||o==='0.5')return +o;const tf=tagFactor(t);if(tf)return tf;const g=t?.analysis?.grid;return g&&g.pulsesPerBar===8&&g.beatBPM>=55&&g.beatBPM<75.3?2:1}; // 75,3 : « Money in the Bank » (Lil Scrappy) est publié à 76, la trap à 140-150
const dispBpm=t=>{const b=bpmOf(t);return Number.isFinite(b)?b*bpmFactor(t):NaN};
const bpmTxt=t=>t?.analysis?.grid?.tempoStatus!=='unknown'&&Number.isFinite(dispBpm(t))?frNum(dispBpm(t),1)+' BPM'+(t?.analysis?.grid?.tempoStatus==='variable'?' (variable)':t?.analysis?.grid?.tempoStatus==='uncertain'||(t?.analysis?.grid?.confidence??0)<0.65?' ?':''):'—';
let musicCloudController=null;
function musicCloudEnabled(){
  let consent=ls('musicCloudConsent');
  if(consent==null){try{consent=localStorage.getItem('musicCloudConsent')}catch{}}
  return consent==='yes';
}
const MUSIC_API='https://ryw62y5nmj-lgtm--ondes-music-intelligence-api.us-east.modal.run/api/v2/audio';
async function enrichImportedAudio(file){
  if(!accountActive()||!musicCloudEnabled()||file.size>40*1024*1024)return null;
  const token=await A.accessToken();if(!token||!musicCloudEnabled())return null;
  const controller=musicCloudController=new AbortController(),timer=setTimeout(()=>controller.abort(),90000);
  try{
    const response=await fetch(MUSIC_API,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream'},body:file,signal:controller.signal});
    if(!response.ok)throw new Error('Analyse cloud HTTP '+response.status);
    const result=await response.json();
    return result.analysis?result:null;
  }finally{clearTimeout(timer);if(musicCloudController===controller)musicCloudController=null}
}
const pendingTempo=new Map();
function deferTempo(file,hash,key,r,ref,token){
  pendingTempo.set(hash,{file,hash,key,r,ref,token});
}
async function flushTempo(){
  if(P.srcA||S.loading||S.importing)return;
  for(const [hash,j] of pendingTempo){
    if(P.srcA||S.loading||S.importing)return;
    pendingTempo.delete(hash);
    try{
      if(!S.tracks.some(t=>t.hash===hash)||!accountActive()||await A.accessToken()!==j.token)continue;
      const corrected=await analyseFile(getEngine(),j.file,j.ref);
      if(P.srcA||S.loading||S.importing){pendingTempo.set(hash,j);return}
      if(!S.tracks.some(t=>t.hash===hash)||await A.accessToken()!==j.token)continue;
      if(Math.abs(corrected.analysis.grid.beatBPM/j.ref-1)>=.035)continue;
      const runtime=Object.fromEntries(['preGain','levelLUFS','levelReductionDb','truePeak','peak'].filter(k=>j.r.analysis[k]!=null).map(k=>[k,j.r.analysis[k]]));
      Object.assign(j.r.analysis,corrected.analysis,runtime,{tempoConsensusReference:j.ref});
      previewMemo.clear();autoMemo.clear();renderQueue();updatePairPick();deckInfo();
      await cachePut(j.key,j.r);
      await A.writeAnalysis(hash,{analysis:j.r.analysis,peaks:Array.from(j.r.peaks),duration:j.r.duration});
    }catch(e){console.warn('Correction tempo différée indisponible',e)}
  }
}
let musicEnrichmentTail=Promise.resolve();
function queueMusicEnrichment(file,hash,key,r){
  musicEnrichmentTail=musicEnrichmentTail.then(async()=>{
    if(!S.tracks.some(t=>t.hash===hash)||!accountActive()||!musicCloudEnabled())return;
    const token=await A.accessToken();
    if(!token)return;
    const cloud=await enrichImportedAudio(file);
    if(!cloud||!S.tracks.some(t=>t.hash===hash)||!accountActive()||await A.accessToken()!==token)return;
    const ref=cloud.analysis?.bpm,g=r.analysis.grid;
    if(Number.isFinite(ref)&&cloud.analysis.tempo_confidence>=2&&Math.abs(g.beatBPM/ref-1)>=.035&&!P.srcA){
      const corrected=await analyseFile(getEngine(),file,ref);
      if(Math.abs(corrected.analysis.grid.beatBPM/ref-1)<.035&&!P.srcA&&S.tracks.some(t=>t.hash===hash)&&await A.accessToken()===token){
        const runtime=Object.fromEntries(['preGain','levelLUFS','levelReductionDb','truePeak','peak'].filter(k=>r.analysis[k]!=null).map(k=>[k,r.analysis[k]]));
        Object.assign(r.analysis,corrected.analysis,runtime);previewMemo.clear();autoMemo.clear();
      }
    }
    if(Number.isFinite(ref)&&cloud.analysis.tempo_confidence>=2&&Math.abs(r.analysis.grid.beatBPM/ref-1)>=.035&&(P.srcA||S.loading))deferTempo(file,hash,key,r,ref,token);
    r.analysis.musicIntelligence=cloud;
    const track=S.tracks.find(t=>t.hash===hash);if(track){const tags=cloud.tags||{};track.coverTags={...tags,...Object.fromEntries(Object.entries(track.coverTags||{}).filter(([k,v])=>v))};if(!track.coverTags.artist&&cloud.metadata?.status==='matched')track.coverTags.artist=cloud.metadata.artist;if(!track.coverTags.title&&cloud.metadata?.status==='matched')track.coverTags.title=cloud.metadata.title;}
    renderQueue(track);if(!S.importing)updatePairPick();deckInfo();
    await cachePut(key,r);
    await A.writeAnalysis(hash,{analysis:r.analysis,peaks:Array.from(r.peaks),duration:r.duration});
  }).catch(e=>console.warn('Analyse cloud indisponible, analyse locale conservée',e));
}
// Structure is derived solely from existing bar features. Keep tempo, chroma and
// stem cache keys stable and save this additive upgrade only in local IndexedDB.
function upgradeCachedStructure(analysis){
  const {structure:s,grid,perBar:b,sections,durationSec}=analysis;
  if(s?.version===STRUCTURE_VERSION&&Number.isFinite(s.confidence)&&Array.isArray(s.sections)&&
    s.sections.every(x=>Number.isInteger(x?.startBar)&&Number.isInteger(x.endBar)))return false;
  if(!Number.isFinite(durationSec)||![grid?.downbeats,b?.barLUFS,b?.activity,b?.lowActivity,sections].every(Array.isArray))return false;
  try{
    analysis.structure=detectMusicStructure(analysis);
    return true;
  }catch{
    // Partial legacy features must not prevent playback of a valid cached track.
    return false;
  }
}
async function addFiles(list){
  ensureCtx();
  const files=[...list].filter(f=>f.type.startsWith('audio/')||/\.(mp3|flac|m4a|wav|ogg|opus|aac|aif|aiff)$/i.test(f.name));
  if(!files.length){status('Aucun fichier audio reconnu.',true);return}
  S.importing=true;$('import').setAttribute('aria-disabled','true');$('files').disabled=true;
  const first=S.tracks.length===0,fresh=[],dup=[],bad=[];
  for(const f of files){
    const t={id:S.nextId++,file:f,name:cleanName(f.name),status:'busy',buffer:null,analysis:null,peaks:null,duration:0,noMix:/\b(podcast|audiobook|livre audio)\b/i.test(f.name)};
    status('Analyse de '+f.name+'…');
    try{
      let bytes=await f.arrayBuffer();const hash=await sha256(bytes),key=CACHE_VER+':'+hash;
      if(S.tracks.some(x=>x.hash===hash)){dup.push(f.name);continue}
      t.hash=hash;t.tagBpm=readBpmTag(bytes);t.wordCues=readWordCues(bytes);t.coverTags=localAudioTags(bytes,f.name);try{const cover=embeddedCover(bytes);if(cover)coverCache.set(t,{url:URL.createObjectURL(cover)})}catch{}bytes=null;S.tracks.push(t);fresh.push(t);renderQueue(t);
      let r=await cacheGet(key),from='analyse',previousCloud=r?.analysis?.musicIntelligence||null;
      if(r?.analysis?.version!=='v9-tempo13')r=null;
      if(!r?.peaks&&accountActive()){
        try{
          const c=await A.readAnalysis(hash);
          previousCloud=c?.analysis?.musicIntelligence||previousCloud;
          if(c?.analysis?.version==='v9-tempo13'&&c.peaks){r=c;from='compte'}
        }catch(e){console.warn('cache du compte indisponible',e)}
      }
      if(r?.peaks){
        if(from!=='compte')from='mémoire';
        const upgraded=upgradeCachedStructure(r.analysis);
        if(upgraded||from==='compte')await cachePut(key,r);
      }else{
        r=await analyseFile(getEngine(),f,previousCloud?.analysis?.tempo_confidence>=2?previousCloud.analysis.bpm:t.tagBpm);
        if(previousCloud)r.analysis.musicIntelligence=previousCloud;
        await cachePut(key,r);
      }
      if(from==='analyse'&&accountActive())A.writeAnalysis(hash,{analysis:r.analysis,peaks:Array.from(r.peaks),duration:r.duration}).catch(e=>console.warn('analyse non enregistrée dans le compte',e));
      const savedCloud=r.analysis.musicIntelligence,ref=savedCloud?.analysis?.bpm;
      if(from!=='analyse'&&!P.srcA&&Number.isFinite(ref)&&savedCloud.analysis.tempo_confidence>=2&&Math.abs(r.analysis.grid.beatBPM/ref-1)>=.035&&r.analysis.tempoConsensusReference!==ref){
        const corrected=await analyseFile(getEngine(),f,ref);
        if(Math.abs(corrected.analysis.grid.beatBPM/ref-1)<.035){r.analysis=corrected.analysis;r.analysis.musicIntelligence=savedCloud;r.analysis.tempoConsensusReference=ref;}
        await cachePut(key,r);
        if(accountActive())A.writeAnalysis(hash,{analysis:r.analysis,peaks:Array.from(r.peaks),duration:r.duration}).catch(console.warn);
      }
      if((P.srcA||S.loading)&&Number.isFinite(ref)&&savedCloud.analysis.tempo_confidence>=2&&Math.abs(r.analysis.grid.beatBPM/ref-1)>=.035&&accountActive())deferTempo(f,hash,key,r,ref,await A.accessToken());
      if(!r.analysis.musicIntelligence)queueMusicEnrichment(f,hash,key,r);
      t.analysis=r.analysis;delete t.analysis.preGain;delete t.analysis.levelLUFS;delete t.analysis.levelReductionDb;delete t.analysis.truePeak;t.coverTags={...(r.analysis.musicIntelligence?.tags||{}),...Object.fromEntries(Object.entries(t.coverTags||{}).filter(([k,v])=>v))};t.analysis.id=t.name;if(t.peak)t.analysis.peak=t.peak;t.peaks=r.peaks;t.duration=r.duration||r.analysis.durationSec;t.status='ok';t.from=from;
    }catch(e){console.error(e);t.status='err';t.err=String(e.message||e);bad.push(f.name);if(!S.tracks.includes(t)){S.tracks.push(t)}}
    renderQueue(t);buttons();
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  for(let i=S.tracks.length-1;i>=0;i--)if(S.tracks[i].status==='err'){if(i===S.cur)continue;releaseTrackAssets(S.tracks[i]);S.tracks.splice(i,1)}
  S.importing=false;$('import').removeAttribute('aria-disabled');$('files').disabled=false;
  const ok=fresh.filter(t=>t.status==='ok').length;
  status(bad.length?'Fichiers illisibles : '+bad.join(', '):ok+' titre(s) analysé(s). '+(dup.length?dup.length+' doublon(s) ignoré(s). ':'')+(S.tracks.filter(t=>t.status==='ok').length>=2?'Sélectionne « Écouter la transition ».':'Ajoute un autre titre pour tester AutoMix.'),bad.length>0);
  if(S.cur<0&&S.tracks.some(t=>t.status==='ok'))showIdle();
  else if(S.cur>=0&&P.srcA&&!S.mix&&!P.sched)prepareNext({why:'titres ajoutés'});
  renderAll();if(!P.srcA)warmPlaylistChroma();
}
const pendingBuffers=new Map();
async function getBuffer(i){
  const t=S.tracks[i];if(!t)throw new Error('Titre introuvable');
  if(t.buffer)return t.buffer;
  if(pendingBuffers.has(t.id))return pendingBuffers.get(t.id);
  const task=decodeTail.then(()=>{if(!S.tracks.includes(t))throw new Error('Titre retiré');return decodeTrackBuffer(t)});decodeTail=task.then(()=>{},()=>{});pendingBuffers.set(t.id,task);
  try{return await task}finally{if(pendingBuffers.get(t.id)===task)pendingBuffers.delete(t.id)}
}
// Keep decoding independent of the import worker. Never detach playback PCM.
async function measureTrackPeak(buf){
  const meter=createEngine('engine-worker.js?v=2701010003');
  let peak=0;
  try{
    for(let ch=0;ch<buf.numberOfChannels;ch++){
      const data=new Float32Array(buf.length);
      let stamp=performance.now();
      for(let i=0;i<data.length;i+=262144){
        buf.copyFromChannel(data.subarray(i,i+262144),ch,i);
        if(performance.now()-stamp>5){
          await new Promise(resolve=>setTimeout(resolve,0));stamp=performance.now();
        }
      }
      const result=await meter.call({op:'peak',data},[data.buffer]);
      peak=Math.max(peak,result.peak);
    }
    return peak;
  }finally{meter.terminate()}
}
async function decodeTrackBuffer(t){
  const c=ensureCtx();diagnostic('decode-start',{id:t.id});let buf=await c.decodeAudioData(await t.file.arrayBuffer());if(!S.tracks.includes(t))throw new Error('Titre retiré');
  // crête d'échantillon : le gain de normalisation ne la fait jamais dépasser −1 dBFS (sinon le titre serait écrêté ou compressé en direct)
  let pk=await measureTrackPeak(buf);if(!S.tracks.includes(t))throw Error("Titre retiré");if(!Number.isFinite(pk))throw new Error("Signal audio non fini");
  // Mise à niveau : tous les titres visent le même niveau (−14 LUFS). Un titre trop faible dont la crête bloque le gain (plus de 0,5 dB)
  // est remonté une fois pour toutes ici, et ses crêtes sont rabotées par le limiteur à anticipation (jusqu'à 8 dB au-delà de la crête).
  // La lecture et les transitions utilisent ensuite ce son tel quel (gain 1).
  const a=t.analysis;
  if(a){delete a.preGain;delete a.levelLUFS;delete a.levelReductionDb;}
  if(a&&Number.isFinite(a.loudness?.integratedLUFS)&&SITE.leveling!==false){
    const gT=Math.min(2,Math.max(0.01,10**((CONFIG.targetLUFS-a.loudness.integratedLUFS)/20))),cap=PEAK_CEILING/Math.max(pk,1e-6);
    if(gT>cap*1.06){
      const gMax=Math.min(2,cap*10**(CONFIG.levelMaxDb/20)),g=Math.min(gT,gMax); // gain déjà trouvé : une seule passe au prochain décodage
      try{const L=buf.getChannelData(0).slice(),R=(buf.numberOfChannels>1?buf.getChannelData(1):buf.getChannelData(0)).slice();
        const r=await getEngine().call({op:'level',sr:buf.sampleRate,L,R,g,gMax,target:CONFIG.targetLUFS,ceil:PEAK_CEILING},[L.buffer,R.buffer]);
        const nb=c.createBuffer(2,r.L.length,buf.sampleRate);nb.getChannelData(0).set(r.L);nb.getChannelData(1).set(r.R);buf=nb;
        a.preGain=r.gain;a.levelLUFS=r.lufs;a.levelReductionDb=r.maxReductionDb;pk=r.peak;
        prepLog('mise à niveau de « '+t.name+' » : '+frNum(a.loudness.integratedLUFS)+' → '+frNum(r.lufs)+' LUFS (crêtes rabotées de '+frNum(-r.maxReductionDb)+' dB au plus)');
      }catch(e){console.warn('mise à niveau impossible',e);delete a.preGain}
    }else delete a.preGain;
  }
  if(a){a.peak=pk;a.truePeak=pk;}t.peak=pk;
  const i=S.tracks.indexOf(t);if(i>=0&&[S.cur,S.nextIdx,P.sched?.j].includes(i))t.buffer=buf;
  diagnostic('decode-end',{id:t.id});return buf;
}
function evictBuffers(){const keep=new Set([S.cur,S.nextIdx,P.sched?.j]);S.tracks.forEach((t,i)=>{if(!keep.has(i))t.buffer=null})}
function releaseFinishedMix(sc,keepIncoming=false){
  if(!sc)return;
  const nodes=keepIncoming?[sc.srcClip,sc.cg,sc.warm,sc.warmGain]:[sc.srcClip,sc.cg,sc.warm,sc.warmGain,sc.srcB,sc.gB,sc.gateB];
  for(const node of nodes)try{node?.disconnect()}catch{}
  sc.res=null; // ne jamais modifier un résultat partagé avec S.mix ou le repli IA
}

/* ---------- Choix du titre suivant (tour complet avant de rejouer, jamais le titre courant) ---------- */
const mixEnabled=()=>$('mixEnabled').checked||ultraOn();
const repeatOn=()=>$('repeatPlaylist').checked;
const orderMode=()=>$('playOrder').value==='sequence'?'sequence':'smart';
function markPlayed(i){
  const n=S.tracks.filter(t=>t.status==='ok').length;
  if(i!==S.cur&&S.played.size>=n&&n>1&&repeatOn())S.played.clear();
  S.played.add(S.tracks[i].id);
}
function candidates(){return S.tracks.map((t,i)=>i).filter(i=>ready(i)&&i!==S.cur)}
// Cloud evidence adjusts selection only; local beat grid remains authoritative.
function enrichedPairScore(a,b){
  const base=pairScore(a,b),x=a?.musicIntelligence?.analysis,y=b?.musicIntelligence?.analysis;
  if(!x||!y)return base;
  let sum=0,weight=0;
  if(Number.isFinite(x.bpm)&&Number.isFinite(y.bpm)&&x.bpm>0&&y.bpm>0&&x.tempo_confidence>=2&&y.tempo_confidence>=2){
    const gap=Math.min(...[0.5,1,2].map(f=>Math.abs(y.bpm*f/x.bpm-1)));
    sum+=0.6*Math.max(0,1-gap/0.15);weight+=0.6;
  }
  if(Number.isFinite(x.rms)&&Number.isFinite(y.rms)&&x.rms>0&&y.rms>0){
    sum+=0.4*Math.max(0,1-Math.abs(20*Math.log10(x.rms/y.rms))/12);weight+=0.4;
  }
  return weight?Math.round(Math.max(0,Math.min(100,0.85*base+15*sum/weight))):base;
}
function chooseNext(){
  const cur=S.cur;if(cur<0||!ready(cur))return -1;
  const ct=S.tracks[cur],mode=orderMode();
  if(S.override&&S.override.from===ct.id){const k=S.tracks.findIndex(t=>t.id===S.override.to);if(k>=0&&ready(k))return k}
  let pool=candidates().filter(i=>!S.played.has(S.tracks[i].id));
  if(mode==='sequence'){
    for(let k=cur+1;k<S.tracks.length;k++)if(ready(k)&&(repeatOn()||!S.played.has(S.tracks[k].id)))return k;
    if(repeatOn()){for(let k=0;k<cur;k++)if(ready(k))return k}
    return -1;
  }
  if(!pool.length){if(!repeatOn())return -1;pool=candidates()}
  if(!pool.length)return -1;
  if(mode==='shuffle'){
    const keep=S.shuffleChoice;if(keep&&keep.from===ct.id&&pool.includes(keep.to))return keep.to;
    const to=pool[Math.floor(Math.random()*pool.length)];S.shuffleChoice={from:ct.id,to};return to;
  }
  // aléatoire guidé par Ondes : tirage au sort parmi les titres qui donnent les meilleurs enchaînements avec le titre en cours
  // (tempo, tonalité, niveau), pondéré par leur score ; le choix reste fixe tant que le titre en cours ne change pas
  const keep=S.shuffleChoice;if(keep&&keep.from===ct.id&&pool.includes(keep.to))return keep.to;
  const sc=pool.map(i=>({i,s:enrichedPairScore(ct.analysis,S.tracks[i].analysis)})).sort((x,y)=>y.s-x.s),top=sc.filter(x=>x.s>=sc[0].s-12).slice(0,4);
  const w=top.map(x=>Math.exp((x.s-sc[0].s)/6)),tot=w.reduce((a,b)=>a+b,0);let r=Math.random()*tot,to=top[0].i;for(let k=0;k<top.length;k++){r-=w[k];if(r<=0){to=top[k].i;break}}
  S.shuffleChoice={from:ct.id,to};return to;
}
const pairKey=(i,j)=>S.tracks[i].id+'>'+S.tracks[j].id;
const intensitySetting=()=>'auto'; // Intensité et durée choisies par paire
const autoMemo=new Map();
function boundedSet(map,key,value,max=256){map.delete(key);map.set(key,value);while(map.size>max)map.delete(map.keys().next().value)}
function autoFor(i,j){const A=S.tracks[i]?.analysis,B=S.tracks[j]?.analysis;if(!A||!B)return {intensity:'equilibre',reason:''};const k=pairKey(i,j);if(!autoMemo.has(k))boundedSet(autoMemo,k,autoIntensity(A,B));return autoMemo.get(k)}
// intensité effective de la paire : « Automatique » est résolue ici, par paire, à partir du tempo, de l'harmonie et de la structure des deux titres
const intensityFor=(i,j)=>autoFor(i,j).intensity,lengthFor=intensityFor;
const autoReasonFor=(i,j)=>autoFor(i,j).reason;
/* ---------- Apprentissage local : mesures du vérificateur + avis 👍/👎, stockés sur cet appareil ---------- */
const uuid=()=>{try{return crypto.randomUUID()}catch{const h=[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,'0')).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32)}};
const learn=(()=>{let d={enabled:true,obs:[],fb:[]};try{const j=JSON.parse(ls('learn')||'null');if(j&&Array.isArray(j.obs)&&Array.isArray(j.fb))d={enabled:j.enabled!==false,obs:j.obs.slice(-400),fb:j.fb}}catch{}
  for(const o of d.obs){o.id??=uuid();o.kind='mesure'}for(const f of d.fb){f.id??=uuid();f.kind??='avis'}d.fb=trimFeedback(d.fb);return d})();
let lastGmDone=null;
let lastDone=null; // dernière transition jouée jusqu'au bout : {ctx,tech,a,b,voted}
let rankerMemo=null,gmRankerMemo=null;
const saveLearn=()=>{rankerMemo=null;gmRankerMemo=null;ls('learn',JSON.stringify(learn))};
function trimFeedback(rows){
  const keep=new Set([...rows.filter(x=>x.kind==='avis').slice(-300),...rows.filter(x=>x.kind!=='avis').slice(-100)]);
  return rows.filter(x=>keep.has(x));
}
const learningUid=()=>ACC.user?.id||null;
const shareLearning=uid=>!!uid&&ls('learnShare-'+uid)==='1';
const ownEvents=events=>events.filter(e=>!!learningUid()&&e.owner===learningUid());
function localRanker(){
  const uid=learningUid();
  if(!rankerMemo||rankerMemo.uid!==uid)rankerMemo={uid,model:fitRanker(ownEvents(learn.fb).filter(e=>!e.tech?.startsWith('gm-')))};
  return rankerMemo.model;
}
function localGmRanker(){
  const uid=learningUid();
  if(!gmRankerMemo||gmRankerMemo.uid!==uid)gmRankerMemo={uid,model:fitRanker(ownEvents(learn.fb).filter(e=>e.tech?.startsWith('gm-')))};
  return gmRankerMemo.model;
}
function serverBiasV3(ctx,tech){
  if(!learn.enabled||!learningUid()||ACC.statsUid!==learningUid())return 0;
  const r=ACC.statsV3.find(x=>x.ctx===ctx&&x.tech===tech);if(!r)return 0;
  const n=Math.max(0,Number(r.measured)||0),ok=Math.max(0,Math.min(n,Number(r.successes)||0));
  const measured=technicalBias(ownEvents(learn.obs),ctx,tech);
  const rating=r.rating==null?0:Math.max(-1,Math.min(1,Number(r.rating)||0));
  const pending=ownEvents(learn.fb).filter(f=>!f.sent&&f.ctx===ctx&&f.tech===tech&&f.kind==='avis');
  const recent=pending.length?pending.reduce((a,f)=>a+f.v,0)/pending.length:0;
  return .5*measured+.25*rating+.25*recent;
}
function gmDonorBias(source,donor,role){
  if(!learn.enabled||!source?.analysis||!donor?.analysis)return 0;
  const c=pairContext(source.analysis,donor.analysis),ctxKey=c.mode+'|'+c.harm,tech='gm-'+role;
  const ranker=localGmRanker(),local=ranker.ready?scoreRanker(ranker,ctxKey,tech):personalVoteBias(ownEvents(learn.fb),ctxKey,tech);
  const shared=ACC.model.find(m=>m.ctx===ctxKey&&m.tech===tech);
  return Math.max(-1,Math.min(1,(ACC.statsUid===learningUid()&&ACC.statsV3.some(r=>r.ctx===ctxKey&&r.tech===tech)?serverBiasV3(ctxKey,tech)+local*.5:local)+(shared?collectivePrior(shared,ACC.statsV3.find(r=>r.ctx===ctxKey&&r.tech===tech)?.observations||0):0)));
}
function renderGmFeedback(){
  const el=$('gmFeedback'),uid=learningUid(),d=lastGmDone;
  el.hidden=!(learn.enabled&&uid&&d?.owner===uid);
  if(el.hidden)return;
  for(const b of el.querySelectorAll('[data-gm-role]')){
    const r=d.roles[b.dataset.gmRole];b.disabled=!r||r.voted;
    b.setAttribute('aria-label',(b.dataset.v==='1'?'Apprécier ':'Critiquer ')+({melody:'la mélodie',drums:'la batterie',bass:'la basse'}[b.dataset.gmRole]));
  }
  $('gmFeedbackStatus').textContent=Object.values(d.roles).some(r=>!r.voted)?'Note les éléments disponibles.':'Merci pour tes avis.';
}
function voteGm(role,v){
  const d=lastGmDone,r=d?.roles[role];
  if(!learn.enabled||!r||r.voted||d.owner!==learningUid()||![-1,1].includes(v))return;
  learn.fb.push({id:uuid(),kind:'avis',owner:d.owner,ctx:r.ctx,tech:'gm-'+role,v,t:Date.now(),pair:r.pair});
  learn.fb=trimFeedback(learn.fb);r.voted=true;saveLearn();renderLearn();queueFlush();
}
const ctxOf=(i,j)=>{const A=S.tracks[i]?.analysis,B=S.tracks[j]?.analysis;if(!A||!B)return '';const c=pairContext(A,B);return c.mode+'|'+c.harm};
const CTX_TXT={direct:'tempos proches',ramp:'tempos à rapprocher',echo:'tempos éloignés',proche:'tonalités proches',moyen:'tonalités voisines',eloigne:'tonalités éloignées',inconnu:'tonalités incertaines'};
const ctxText=k=>k.split('|').map(x=>CTX_TXT[x]||x).join(', ');
// score par technique dans ce contexte : avis (👍 +1, 👎 −1,5 ; un quart du poids hors contexte) + taux de réussite mesuré (de −1 à +1, à partir de 3 essais)
function learnBias(ctx){
  if(!learn.enabled||!ctx)return null;
  const bias={},add=(t,v)=>{bias[t]=(bias[t]||0)+v};
  // Les interruptions et la durée d’écoute ne sont pas des avis musicaux.
  const by={};for(const o of ownEvents(learn.obs))if(o.ctx===ctx)(by[o.tech]=by[o.tech]||[]).push(o.passed?1:0);
  for(const t of Object.keys(by))add(t,technicalBias(ownEvents(learn.obs),ctx,t));
  const trained=localRanker();
  const votes=ownEvents(learn.fb);
  const preference=t=>trained.ready?2*scoreRanker(trained,ctx,t):personalVoteBias(votes,ctx,t);
  for(const t of new Set(votes.filter(f=>f.kind==='avis'&&!f.tech?.startsWith('gm-')).map(f=>f.tech)))add(t,preference(t));
  // modèle commun (tous les comptes, une voix par compte) : pèse pleinement à partir de 3 comptes
  for(const m of ACC.model)if(m.ctx===ctx)add(m.tech,collectivePrior(m,by[m.tech]?.length||0));
  if(ACC.statsUid===learningUid())for(const r of ACC.statsV3)if(r.ctx===ctx)bias[r.tech]=serverBiasV3(ctx,r.tech)+.5*preference(r.tech)+collectivePrior(ACC.model.find(m=>m.ctx===ctx&&m.tech===r.tech),r.observations);
  return bias;
}
function profileStats(ctx){
  const stats={};if(!learn.enabled||!ctx)return stats;
  for(const x of ownEvents(learn.obs))if(x.ctx===ctx&&Number.isInteger(x.dominanceProfile)){
    const k=x.tech+'|'+x.dominanceProfile,o=stats[k]||(stats[k]={n:0,ok:0});o.n++;o.ok+=x.passed?1:0;
  }
  for(const x of ownEvents(learn.obs))if(x.ctx===ctx&&Number.isInteger(x.sweepProfile)){const k='sweep|'+x.tech+'|'+x.sweepProfile,o=stats[k]||(stats[k]={n:0,ok:0});o.n++;o.ok+=x.passed?1:0}
  if(ACC.statsUid===learningUid())for(const r of ACC.curvesV31)if(r.ctx===ctx){const pending=ownEvents(learn.obs).filter(x=>!x.sent&&x.ctx===ctx&&x.tech===r.tech&&x.dominanceProfile===r.dominance_profile);stats[r.tech+'|'+r.dominance_profile]={n:Number(r.n)+pending.length,ok:Number(r.ok)+pending.filter(x=>x.passed).length};}
  return stats;
}
function recordAttempts(i,j,log){
  if(!learn.enabled||!learningUid()||!log)return;const ctx=ctxOf(i,j);if(!ctx)return;const pair=(S.tracks[i].hash||'?')+':'+(S.tracks[j].hash||'?');
  // Une seule observation par technique et par préparation, même après plusieurs essais.
  const attempts=new Map();
  for(const x of log)if(!x.skipped&&x.technique&&(!attempts.has(x.technique)||x.passed))attempts.set(x.technique,x);
  for(const x of attempts.values())learn.obs.push({id:uuid(),kind:'mesure',version:EVIDENCE_VERSION,owner:learningUid(),ctx,tech:x.technique,dominanceProfile:x.dominanceProfile,sweepProfile:x.sweepProfile,passed:!!x.passed,t:Date.now(),pair});
  learn.obs=learn.obs.slice(-400);saveLearn();renderLearn();queueFlush();
}
function renderLearn(){
  $('learnEnabled').checked=learn.enabled;
  const n=ownEvents(learn.obs).length,f=ownEvents(learn.fb).filter(x=>x.kind==='avis').length;
  const uid=learningUid();$('learnShare').disabled=!uid;$('learnShare').checked=shareLearning(uid);
  const model=localRanker(),gm=localGmRanker();
  $('rankerStatus').textContent='AutoMix · '+(model.ready?'modèle validé':'avis actifs · '+model.reason)+' GrandMix · '+(gm.ready?'modèle validé':'avis actifs · '+gm.reason);
  renderGmFeedback();
  const canVote=!!(learn.enabled&&lastDone&&!lastDone.voted&&lastDone.owner===uid&&uid);
  $('voteGood').disabled=$('voteBad').disabled=!canVote;
  $('feedbackStatus').textContent=canVote?'Évalue la dernière transition · '+techLabel(lastDone.tech):lastDone?.voted?'Merci pour ton avis.':'Évalue une transition après son passage.';
  $('learnStatus').textContent=n+' observation'+(n!==1?'s':'')+' locale'+(n!==1?'s':'')+' · '+f+' avis · '+(lastDone&&lastDone.owner===uid?(lastDone.voted?'Avis enregistré pour « '+techLabel(lastDone.tech)+' » ('+ctxText(lastDone.ctx)+')':'Dernière transition : '+techLabel(lastDone.tech)+' ('+lastDone.a+' → '+lastDone.b+')'):'Aucune transition terminée');
}
// Apprentissage automatique, sans demander d'avis : une transition écoutée jusqu'au bout sans toucher à rien pendant 30 s compte comme réussie ;
// passer au titre suivant, revenir ou se déplacer pendant le mélange ou dans les 20 s qui suivent compte comme ratée.
function autoFeedback(ctx,tech,pair,v){
  if(!learn.enabled||!learningUid()||!ctx||!tech)return;
  const id=uuid();learn.fb.push({id,kind:'auto',owner:learningUid(),ctx,tech,v,t:Date.now(),pair});learn.fb=trimFeedback(learn.fb);saveLearn();renderLearn();previewMemo.clear();queueFlush();return id;
}
let autoTimer=null;
function userInterrupted(){
  const sc=P.sched;
  if(sc?.plan?.scratch&&inMixSafe())return;
  if(sc&&sc.kind==='mix'&&sc.plan&&inMixSafe()){autoFeedback(ctxOf(S.cur,sc.j),sc.plan.technique,(S.tracks[S.cur].hash||'?')+':'+(S.tracks[sc.j].hash||'?'),-1);return}
  if(lastDone&&!lastDone.voted&&lastDone.owner===learningUid()&&Date.now()-lastDone.at<20000){clearTimeout(autoTimer);lastDone.autoId=autoFeedback(lastDone.ctx,lastDone.tech,lastDone.pair,-1)}
}
function vote(v){
  if(!lastDone||lastDone.voted||!learn.enabled||!learningUid()||lastDone.owner!==learningUid())return;
  if(lastDone.autoId){learn.fb=learn.fb.filter(f=>f.id!==lastDone.autoId);}
  learn.fb.push({id:uuid(),kind:'avis',owner:learningUid(),ctx:lastDone.ctx,tech:lastDone.tech,v,t:Date.now(),pair:lastDone.pair});learn.fb=trimFeedback(learn.fb);lastDone.voted=true;saveLearn();renderLearn();previewMemo.clear();
  queueFlush();
  // Les avis influencent les futurs calculs, sans détruire un mix déjà vérifié.
}
/* ---------- Compte Ondes : connexion, essai, abonnement, modèle commun (account.js, Supabase) ---------- */
let A=null; // module account.js, chargé après coup : sans réseau, la page reste affichée avec un message
const ACC={user:null,access:null,statsV3:[],curvesV31:[],statsUid:null,model:[],modelAt:0,recovery:false,paidPoll:0};
const accountActive=()=>!!(A&&ACC.user&&ACC.access&&ACC.access.active);
const fmtDate=d=>d?new Date(d).toLocaleDateString(document.documentElement.lang||'fr-FR',{day:'numeric',month:'long',year:'numeric'}):'—';
function gateMsg(t,bad=false){const el=$('gateMsg');el.textContent=t||'';el.classList.toggle('error',!!bad)}
function showGate(mode){ // 'login' | 'pay' | 'newpw' | 'wait' | null
  $('gate').hidden=!mode;document.querySelector('main').inert=!!mode;
  $('authForm').hidden=mode!=='login';$('payBox').hidden=mode!=='pay';$('newPwForm').hidden=mode!=='newpw';
  if(mode==='wait'){$('gateTitle').textContent='Ondes';$('gateText').textContent='Connexion à ton compte…'}
  if(mode==='login'){$('gateTitle').textContent='Connexion';$('gateText').textContent='Crée un compte pour profiter de '+SITE.trialDays+' jours d’essai gratuit, puis de l’accès complet pour '+SITE.priceLabel+'.'}
  if(mode==='newpw'){$('gateTitle').textContent='Nouveau mot de passe';$('gateText').textContent='Choisis ton nouveau mot de passe (8 caractères minimum).'}
  if(mode==='pay'){
    $('gateTitle').textContent='Ton essai est terminé';$('gateText').textContent='Continue avec l’accès complet à Ondes pour '+SITE.priceLabel+'.';
    const u=A&&A.paypalUrl(ACC.user?.id),a=$('payLink'),c=$('payConsent');
    // le lien PayPal ne s'ouvre qu'après la demande d'accès immédiat (case cochée, enregistrée avec sa date dans le compte)
    const lock=()=>{a.href='#';a.setAttribute('aria-disabled','true')};lock();
    if(!u){c.disabled=true;gateMsg('Le paiement n’est pas encore ouvert. Réessaie un peu plus tard.')}
    else{c.disabled=false;c.checked=false;c.onchange=async()=>{lock();if(!c.checked)return;
      try{await A.requestImmediateStart();a.href=u;a.removeAttribute('aria-disabled');gateMsg('')}catch(e){c.checked=false;gateMsg('Impossible d’enregistrer ta demande : '+A.frError(e),true)}}}
  }
}
// Vue client / vue administrateur : seul l'administrateur voit la technique, les courbes, les effets et les explications des transitions.
// Il peut afficher l'application exactement comme un client (réglage mémorisé sur cet appareil).
const isAdminView=()=>!document.body.classList.contains('vue-client');
// Séparation IA réservée à GrandMix et UltraMix : chargement seulement lors d’une demande.
let stemsMod=null;const loadStems=()=>stemsMod||(stemsMod=import('./stems.js?v=2612280100'));
// L’accès IA dépend de l’abonnement ; AutoMix reste toujours DSP local.
const clientAI=()=>!!(ACC.access?.active&&SITE.aiForClients!==false);
// Séparation dans le cloud (serveur Ondes sur Modal) : adresse dans config.js, remplaçable pour les essais (réglage « cloudUrl »)
const cloudUrl=()=>String(SITE.cloudStemsUrl||'').trim();
let cloudMB=0;
const cloudQual=()=> 'haute';
// chaque étape est aussi notée : si l'app ou la page se ferme, on sait à quelle étape au relancement
// journal des préparations (administrateur) : chaque relance de la préparation du prochain mix, avec sa raison
const PREP_LOG=[];
function prepLog(t){PREP_LOG.push(new Date().toLocaleTimeString('fr-FR')+' · '+t);if(PREP_LOG.length>12)PREP_LOG.shift();const e=$('prepLog');if(e)e.textContent='Journal des préparations :\n'+PREP_LOG.slice().reverse().join('\n')}
// Cache commun GrandMix/UltraMix. Identité SHA-256 exacte, qualité et backend inclus.
 // Les deux consommateurs copient les extraits avant de les modifier ou transférer ; le cache ne quantifie pas le son.
const STEM_MEMO=new Map(),STEM_CACHE_BYTES=32*1024*1024;
async function stemFp(L,R,sr,backend){
  if((L.byteLength+R.byteLength)*4>MAX_ENTRY_BYTES)return null;
  const uid=ACC.user?.id||'anonymous';
  try{return [STEM_MODEL_REV,uid,cacheRevision(uid),backend,sr,L.length,await sha256(L),await sha256(R)].join('|')}catch{return null}
}
function stemToMemo(fp,r){
  if(!fp)return;const bytes=Object.values(r).reduce((n,v)=>n+v.L.byteLength+v.R.byteLength,0);
  if(bytes>STEM_CACHE_BYTES)return;STEM_MEMO.delete(fp);
  let total=bytes;for(const e of STEM_MEMO.values())total+=e.bytes;
  while(STEM_MEMO.size>=2||total>STEM_CACHE_BYTES){const first=STEM_MEMO.keys().next().value;total-=STEM_MEMO.get(first).bytes;STEM_MEMO.delete(first)}
  STEM_MEMO.set(fp,{r,bytes});
}
function stemFromMemo(fp){
  const hit=fp&&STEM_MEMO.get(fp);if(!hit)return null;STEM_MEMO.delete(fp);STEM_MEMO.set(fp,hit);return hit.r;
}
// La persistance est facultative et propre au compte sur cet appareil.
let stemCacheEpoch=0;
const cacheUid=()=>ACC.access?.active||ACC.access?.is_admin?ACC.user?.id||null:null;
const cacheOpt=uid=>!!uid&&ls('stemCache-'+uid)==='1';
const cacheRevision=uid=>uid?ls('stemCacheRev-'+uid)||'0':'0';
const cacheTicket=()=>({uid:cacheUid(),epoch:stemCacheEpoch,rev:cacheRevision(cacheUid())});
const ticketValid=t=>t&&t.uid===cacheUid()&&t.epoch===stemCacheEpoch&&t.rev===cacheRevision(t.uid);
async function stemLookup(fp,n,t){
  const mem=stemFromMemo(fp);if(mem)return mem;
  if(!fp||!ticketValid(t)||!cacheOpt(t.uid))return null;
  const r=await readStems(t.uid,fp,n);
  if(!ticketValid(t)||!cacheOpt(t.uid))return null;
  if(r)stemToMemo(fp,r);
  return r;
}
function stemStore(fp,r,t){
  if(!ticketValid(t))return;
  stemToMemo(fp,r);
  if(fp&&cacheOpt(t.uid))writeStems(t.uid,fp,r,()=>ticketValid(t)&&cacheOpt(t.uid),t.rev).then(()=>renderStemCacheStatus());
}
async function renderStemCacheStatus(){
  const el=$('stemCacheStatus'),box=$('stemCacheOpt'),clear=$('stemCacheClear');if(!el||!box||!clear)return;
  const uid=cacheUid();box.disabled=!uid;box.checked=cacheOpt(uid);clear.disabled=!uid;
  if(!uid){el.textContent='Connecte-toi pour gérer le cache.';return}
  const u=await stemUsage(uid);if(uid!==cacheUid())return;
  el.textContent=u?u.count+' séparation(s) · '+(u.bytes/1024/1024).toFixed(1)+' Mo sur cet appareil.': 'Stockage local indisponible ou bloqué par le navigateur.';
}
function bindStemCache(){
  $('stemCacheOpt').onchange=async e=>{
    const uid=cacheUid();if(!uid)return;
    const on=e.target.checked;stemCacheEpoch++;ls('stemCache-'+uid,on?'1':'0');
    let cleared=true;
    if(!on){STEM_MEMO.clear();const rev=Date.now()+'-'+Math.random();ls('stemCacheRev-'+uid,rev);cleared=await clearStems(uid,rev,()=>cacheRevision(uid)===rev);}
    await renderStemCacheStatus();if(!cleared)$('stemCacheStatus').textContent='Effacement non confirmé. Vérifie le stockage du navigateur.';
  };
  $('stemCacheClear').onclick=async()=>{
    const uid=cacheUid();if(!uid)return;
    stemCacheEpoch++;STEM_MEMO.clear();const rev=Date.now()+'-'+Math.random();ls('stemCacheRev-'+uid,rev);const cleared=await clearStems(uid,rev,()=>cacheRevision(uid)===rev);await renderStemCacheStatus();if(!cleared)$('stemCacheStatus').textContent='Effacement non confirmé. Vérifie le stockage du navigateur.';
  };
}
const cloudStemBackend=(url,quality)=>'cloud|'+url+'|'+quality+'|direct4-v1';
// Compteurs partagés par les modes avancés. Aucun démarrage ni ping Modal pour AutoMix.
let stemsRuns=0,stemsSec=0,stemsAudioSec=0;
function applyView(){const adm=!!(ACC.access&&ACC.access.is_admin),asClient=adm&&ls('asClient')==='1';
  document.body.classList.toggle('vue-client',!adm||asClient);$('adminPanel').hidden=!adm||asClient;$('clientPreview').hidden=!(adm&&asClient);
  $('viewAsClient').textContent=asClient?'Revenir à la vue administrateur':'Voir comme un client';
  paper4d.sync({uid:ACC.user?.id,active:ACC.access?.active===true,isAdmin:ACC.access?.is_admin===true,asClient});
  const ultraVisible=ultraAdmin();syncUltraPanel();
  for(const id of ['quickUltraMix','ultraMixControl','ultraHelp','ultraStatus'])$(id).hidden=!ultraVisible;
  $('ultraMix').disabled=!ultraAllowed();
  $('quickUltraMix').disabled=!ultraAllowed();
  if(!ultraVisible){
    if($('ultraMix').checked||P.ultra){ultraGeneration++;ultraKill()}
    $('ultraMix').checked=false;ultraInfo('');$('ultraAvailability').hidden=true;
  }
  const melodyControl=$('incomingMelodyControl'),melodyToggle=$('incomingMelody'),melodyInfo=$('incomingMelodyInfo');
  const melodyAvailable=clientAI();
  melodyControl.hidden=!melodyAvailable;melodyToggle.checked=ls('grandMix')==='1'&&ls('incomingMelody')==='1';
  melodyToggle.disabled=ls('grandMix')!=='1'||!melodyAvailable||!cloudUrl();
  if(!cloudUrl())melodyInfo.textContent='Mélodie séparée indisponible : GrandMix conserve son annonce locale.';
  else melodyInfo.textContent='Privilégie la mélodie du titre suivant. Si elle ne convient pas, GrandMix choisit un autre accompagnement sans bloquer le mix.';
  if(typeof renderAll==='function')try{renderAll()}catch{}
  try{if(typeof gmOn==='function'&&!gmOn()&&GMS.sched)gmKill();if(P.ultra&&(!ultraOn()||P.ultra.owner!==cacheUid()))ultraKill()}catch{}}
function displayAccountLabel(){
  const u=ACC.user,a=ACC.access;
  let t='Non connecté';
  if(u&&a){
    const now=Date.now(),trial=a.trial_ends_at&&new Date(a.trial_ends_at).getTime()>now,prem=a.premium_until&&new Date(a.premium_until).getTime()>now;
    t='Connecté : '+(a.email||u.email||'')+' · '+(a.is_admin?'administrateur, accès complet':prem?'accès complet jusqu’au '+fmtDate(a.premium_until)+(a.subscribed?' · abonnement renouvelé automatiquement chaque mois (arrêt possible à tout moment dans PayPal, rubrique des paiements automatiques)':' · renouvellement arrêté, aucun nouveau prélèvement'):trial?'essai gratuit jusqu’au '+fmtDate(a.trial_ends_at):'essai terminé');
    t+=' · modèle commun : '+(ACC.model.length?ACC.model.length+' réglage'+(ACC.model.length>1?'s':'')+' appris':'pas encore de données');
  }
  $('accountStatus').textContent=t;
}
function renderAccount(){
  const a=ACC.access,u=ACC.user;
  if(!a?.is_admin){$('modalBillingStatus').textContent='';$('modalBillingHistory').replaceChildren();}
  $('adminPanel').hidden=!(a&&a.is_admin);applyView();$('logout').disabled=!u;
  displayAccountLabel();$('musicCloudOpt').checked=musicCloudEnabled();$('musicCloudOpt').disabled=!u;renderStemCacheStatus();renderLearn();
}
async function refreshAccess(){
  if(!A)return;
  const user=await A.currentUser().catch(()=>null);
  if(user?.id!==ACC.user?.id){ACC.access=null;ACC.user=user;applyView()}
  else ACC.user=user;
  if(!ACC.user){ACC.access=null;renderAccount();showGate(ACC.recovery?'newpw':'login');return false}
  try{ACC.access=await A.myAccess()}catch(e){ACC.access=null;renderAccount();showGate('login');gateMsg(A.frError(e),true);return false}
  renderAccount();
  if(ACC.recovery){showGate('newpw');return false}
  if(!accountActive()){showGate('pay');return false}
  showGate(null);gateMsg('');
  loadSharedModel(true);flushLearning();if(ACC.access.is_admin)loadAdmin();
  return true;
}
async function loadSharedModel(force=false){
  if(!accountActive()||(!force&&Date.now()-ACC.modelAt<5*60e3))return;
  const statsUid=learningUid();if(statsUid)Promise.all([A.learningStatisticsV3(statsUid),A.curveStatisticsV31(statsUid)]).then(([rows,curves])=>{if(statsUid!==learningUid())return;ACC.statsV3=rows;ACC.curvesV31=curves;ACC.statsUid=statsUid;previewMemo.clear()}).catch(e=>console.warn('statistiques V3 indisponibles',e));
  try{const uid=learningUid(),model=(await A.sharedModel())||[];if(uid!==learningUid())return;ACC.model=model;ACC.modelAt=Date.now();previewMemo.clear();renderAccount()}catch(e){console.warn('modèle commun indisponible',e)}
}
let flushing=false,flushTimer=0;
function queueFlush(){clearTimeout(flushTimer);flushTimer=setTimeout(flushLearning,2500)}
async function flushLearning(){
  const uid=learningUid();if(!accountActive()||flushing||!learn.enabled||!shareLearning(uid))return;
  const evs=ownEvents([...learn.obs,...learn.fb]).filter(e=>!e.sent&&(e.kind==='mesure'||e.kind==='avis'));if(!evs.length)return;
  flushing=true;
  try{await A.pushLearning(evs,uid);for(const e of evs)e.sent=true;saveLearn();if(uid===learningUid())loadSharedModel(true)}catch(e){console.warn('apprentissage non envoyé',e)}
  flushing=false;
}
async function loadModalBilling(){
  if(!ACC.access?.is_admin||!accountActive())return;
  const uid=ACC.user.id,button=$('modalBillingRefresh'),out=$('modalBillingStatus'),rows=$('modalBillingHistory');
  button.disabled=true;out.textContent='Lecture de la facturation Modal…';
  try{
    const token=await A.accessToken();if(!token||ACC.user?.id!==uid)return;
    const r=await fetch(MUSIC_API.replace('/audio','/admin/modal-billing'),{headers:{Authorization:'Bearer '+token},cache:'no-store'});
    if(!r.ok)throw Error('Facturation indisponible (HTTP '+r.status+')');
    const d=await r.json();if(ACC.user?.id!==uid||!ACC.access?.is_admin)return;
    const money=(usd,eur)=>Number.isFinite(usd)?(Number.isFinite(eur)?eur.toLocaleString('fr-FR',{style:'currency',currency:'EUR'})+' · ':'')+usd.toLocaleString('fr-FR',{style:'currency',currency:'USD'}):'—';
    out.textContent='Mois '+d.month+' · consommation brute : '+money(d.metered_usd,d.metered_eur)+' · coût net après ajustements : '+money(d.billed_usd,d.billed_eur)+(d.fx_date?' · conversion BCE du '+d.fx_date:' · conversion EUR indisponible')+' · estimation, hors éventuelles taxes.';
    const key='modalBilling:'+uid+':'+d.month;let h=[];try{h=JSON.parse(ls(key)||'[]')}catch{}
    h=h.filter(x=>x.day!==d.day);h.push(d);h=h.slice(-31);ls(key,JSON.stringify(h));
    rows.replaceChildren();for(const x of h.slice().reverse()){const tr=document.createElement('tr');for(const v of [x.day,money(x.metered_usd,x.metered_eur),money(x.billed_usd,x.billed_eur)]){const td=document.createElement('td');td.textContent=v;tr.append(td)}rows.append(tr)}
  }catch(e){if(ACC.user?.id===uid)out.textContent='Facturation Modal indisponible : vérifie les droits et le forfait dans le tableau de bord Modal. Aucun montant estimé.'}
  finally{button.disabled=false}
}
async function loadAdmin(){
  if(!(ACC.access&&ACC.access.is_admin))return;
  $('adminStatus').textContent='Chargement…';
  try{
    const [users,pays]=await Promise.all([A.adminUsers(),A.adminPayments()]);
    const tb=$('adminUsers');tb.replaceChildren();
    for(const u of users){
      const tr=document.createElement('tr');const cell=v=>{const td=document.createElement('td');td.textContent=v;tr.append(td);return td};
      cell(u.email||'—');cell(fmtDate(u.created_at));cell(fmtDate(u.trial_ends_at));cell(u.premium_until?fmtDate(u.premium_until)+(u.subscribed?' · PayPal':''):'—');cell(String(u.events??0));
      const act=cell('');
      for(const [label,months] of [['+1 mois',1],['+12 mois',12],['Retirer',0]]){const b=document.createElement('button');b.type='button';b.textContent=label;
        b.onclick=async()=>{b.disabled=true;try{await A.adminSetPremium(u.id,months);await loadAdmin()}catch(e){$('adminStatus').textContent=A.frError(e);b.disabled=false}};act.append(b)}
      tb.append(tr);
    }
    const tp=$('adminPayments');tp.replaceChildren();
    for(const x of pays){const tr=document.createElement('tr');for(const v of [new Date(x.created_at).toLocaleString(document.documentElement.lang||'fr-FR'),x.txn_type||'—',x.payment_status||'—',(x.amount||'—')+' '+(x.currency||''),x.payer_email||'—',x.applied||'—']){const td=document.createElement('td');td.textContent=v;tr.append(td)}tp.append(tr)}
    $('adminStatus').textContent=users.length+' compte'+(users.length>1?'s':'')+' · '+pays.length+' notification'+(pays.length>1?'s':'')+' PayPal récente'+(pays.length>1?'s':'');
  }catch(e){$('adminStatus').textContent=A.frError(e)}
}
function bindAccount(){
  bindStemCache();
  const email=()=>$('authEmail').value.trim(),pw=()=>$('authPw').value;
  const busy=(on)=>{for(const id of ['authLogin','authSignup','authForgot','payCheck'])$(id).disabled=on};
  $('authForm').addEventListener('submit',async e=>{e.preventDefault();if(!email()||!pw()){gateMsg('Entre ton adresse et ton mot de passe.',true);return}
    busy(true);gateMsg('Connexion…');try{await A.signIn(email(),pw());$('authPw').value='';await refreshAccess()}catch(err){gateMsg(A.frError(err),true)}busy(false)});
  $('authSignup').onclick=async()=>{if(!email()||pw().length<8){gateMsg('Entre ton adresse et un mot de passe de 8 caractères minimum.',true);return}
    busy(true);gateMsg('Création du compte…');try{const r=await A.signUp(email(),pw());if(r.needsConfirm)gateMsg('Compte créé. Ouvre le lien de confirmation reçu par e-mail, puis connecte-toi ici.');else await refreshAccess()}catch(err){gateMsg(A.frError(err),true)}busy(false)};
  $('authForgot').onclick=async()=>{if(!email()){gateMsg('Entre d’abord ton adresse e-mail.',true);return}
    busy(true);try{await A.resetPassword(email());gateMsg('Si un compte existe avec cette adresse, un lien pour changer le mot de passe vient d’être envoyé.')}catch(err){gateMsg(A.frError(err),true)}busy(false)};
  $('newPwForm').addEventListener('submit',async e=>{e.preventDefault();const v=$('newPw').value;if(v.length<8){gateMsg('8 caractères minimum.',true);return}
    try{await A.setPassword(v);$('newPw').value='';ACC.recovery=false;gateMsg('Mot de passe changé.');await refreshAccess()}catch(err){gateMsg(A.frError(err),true)}});
  $('payCheck').onclick=async()=>{busy(true);gateMsg('Vérification…');const ok=await refreshAccess();if(!ok&&ACC.user)gateMsg('Paiement pas encore reçu. La confirmation de PayPal peut prendre quelques minutes.');busy(false)};
  const out=async()=>{stemCacheEpoch++;STEM_MEMO.clear();await A.signOut().catch(()=>{});ACC.user=null;ACC.access=null;ACC.model=[];ACC.statsV3=[];ACC.curvesV31=[];ACC.statsUid=null;renderAccount();showGate('login');gateMsg('Déconnecté.')};
  $('gateLogout').onclick=out;$('logout').onclick=out;
  $('adminRefresh').onclick=loadAdmin;
  $('musicCloudOpt').onchange=()=>{ls('musicCloudConsent',$('musicCloudOpt').checked?'yes':'no');if(!$('musicCloudOpt').checked)musicCloudController?.abort()};
  $('modalBillingRefresh').onclick=loadModalBilling;
  // Ancienne préférence AutoMix IA retirée : aucun modèle local ni ping au démarrage.
  ls('stemsBusy','0');ls('stemsExp','0');
  $('stemsExpStatus').textContent='AutoMix : traitement DSP local, aucune séparation IA.';
  $('stemsCloudStatus').textContent=cloudUrl()?'Modal réservé à GrandMix et UltraMix lorsqu’ils sont activés.':'Serveur de séparation non configuré.';
  $('viewAsClient').onclick=()=>{ls('asClient',ls('asClient')==='1'?'0':'1');applyView();if(ls('asClient')==='1')window.scrollTo({top:0,behavior:'smooth'})};
  $('backToAdmin').onclick=()=>{ls('asClient','0');applyView()};
  A.onAuth((event)=>{ // pas d'appel réseau dans le rappel lui-même (recommandation de supabase-js)
    if(event==='PASSWORD_RECOVERY')ACC.recovery=true;
    if(['SIGNED_IN','SIGNED_OUT','USER_UPDATED','PASSWORD_RECOVERY'].includes(event))setTimeout(refreshAccess,0);
  });
  if(location.hash==='#paiement-ok'){
    history.replaceState(null,'',location.pathname);gateMsg('Merci ! PayPal confirme le paiement en général en moins d’une minute.');
    let n=0;ACC.paidPoll=setInterval(async()=>{n++;if(await refreshAccess()||n>=12)clearInterval(ACC.paidPoll)},10000);
  }
  setInterval(()=>{if(accountActive())loadSharedModel(true)},10*60e3);
  setInterval(()=>{if(ACC.user)refreshAccess()},30*60e3); // fin d'essai ou d'abonnement pendant l'écoute
}
const entryMode=()=>'dj'; // Ondes choisit le point d'entrée (début du titre ou après l'intro) selon le score du plan
const techniqueFor=()=>null; // aucune technique imposée par l'utilisateur
const mixAllowed=(i,j)=>mixEnabled()&&!S.tracks[i]?.noMix&&!S.tracks[j]?.noMix;

/* ---------- Lecture ---------- */
function curPos(){
  if(!ctx||!P.srcA)return S.cur>=0?(P.startPos||0):0;
  const d=S.tracks[S.cur]?.buffer?.duration||S.tracks[S.cur]?.duration||1e9;
  return audioClockPosition(P.startPos,P.startedAt,ctx.currentTime,d);
}
function killSched(){
  ultraKill();
  const sc=P.sched;if(!sc)return;
  if(ctx)recordAutoMix(sc,ctx.currentTime);
  for(const n of [sc.srcClip,sc.srcB,sc.warm]){if(n){try{n.onended=null;n.stop()}catch{}try{n.disconnect()}catch{}}}
  if(P.gainA){const t=ctx.currentTime;P.gainA.gain.cancelScheduledValues(t);P.gainA.gain.setValueAtTime(P.baseGain??1,t)}
  P.sched=null;releaseFinishedMix(sc);
}
function stopAll(fade=0.06){
  if(!ctx)return;
  gmKill();
  const t=ctx.currentTime;
  killSched();
  if(P.srcA){const src=P.srcA,g=P.gainA;src.onended=()=>{try{src.disconnect()}catch{}};try{g.gain.cancelScheduledValues(t);g.gain.setTargetAtTime(0,t,fade/3);src.stop(t+fade+0.02)}catch{};setTimeout(()=>{if(ctx.currentTime>=t+fade){try{src.disconnect()}catch{}}},Math.ceil((fade+0.15)*1000))}
  if(P.gainA){const n=P.gainA;setTimeout(()=>{try{n.disconnect()}catch{}},Math.ceil((fade+0.15)*1000))}
  if(P.gateA){const n=P.gateA;setTimeout(()=>{try{n.disconnect()}catch{}},Math.ceil((fade+0.15)*1000))}
  P.srcA=null;P.gainA=null;P.gateA=null;
}
async function startTrack(i,pos=0,opts={}){
  if(!ready(i))return;
  const c=ensureCtx(),gen=advanceGeneration('start-track');
  stopAll(0.06);P.preview=!!opts.preview;S.cur=i;S.mix=opts.mix?{i,j:opts.j,res:opts.mix,inten:opts.mix.plan.intensity}:null;paused=false;
  if(!opts.keepNext)S.nextIdx=-1;
  S.loading=true;S.playing=false;evictBuffers();status('Préparation du mix…');renderAll();
  let buf;try{buf=await getBuffer(i)}catch(e){if(gen!==P.gen)return;S.loading=false;status('Lecture impossible. '+(e.message||'Réessaie.'),true);renderAll();return}
  if(gen!==P.gen)return;
  const tr=S.tracks[i],src=c.createBufferSource(),g=c.createGain();
  P.baseGain=normGain(tr.analysis);g.gain.value=P.baseGain;src.buffer=buf;src.connect(g);const gate=c.createGain();g.connect(gate);gate.connect(masterIn);
  const when=grid(c.currentTime+0.06);pos=grid(clamp(pos,0,buf.duration-0.1));src.start(when,pos);
  P.srcA=src;P.gainA=g;P.gateA=gate;P.startedAt=when;P.startPos=pos;src.onended=()=>onNativeEnded(src);
  markPlayed(i);
  try{await c.resume()}catch{}
  if(gen!==P.gen)return;
  S.playing=true;S.loading=false;evictBuffers();renderAll();
  status('Lecture · préparation du prochain titre');
  if(opts.mix){
    await ensureNextBuffer();if(gen!==P.gen)return;
    if(scheduleMix()){
      if(opts.mix.plan.scratch){status(uiPhrase('Cuts · Boucle · Scratch'));renderAll();return}
      if(ultraOn()&&!(opts.ultra&&scheduleUltra(opts.ultra,P.sched))&&P.sched.tStart-ctx.currentTime>ULTRA.minListen+ULTRA.margin+4){
        void queuePrep(gen,async signal=>{const worker=preparationEngine(gen,signal);try{await enrichLocalMix(gen,signal,worker)}finally{worker.close()}});
      }
      const gm=gmOn()&&restoreGrandMix(opts.mix.grandMixPrepared,P.sched);
      status(gm?'GrandMix et AutoMix conservés · lecture continue':'Mix préparé conservé · lecture continue');
      if(gmOn()&&!gm&&!opts.mix.grandMixPrepared)void queuePrep(gen,async signal=>{const worker=preparationEngine(gen,signal);try{await prepareGrandMix('mix conservé',signal,worker,{localOnly:true})}finally{worker.close()}});
      return
    }
  }
  if(opts.gapless&&gmOn()&&opts.gapless.j===S.nextIdx){
    await scheduleGapless(opts.gapless.j,gen,{trimTail:opts.gapless.trimTail});if(gen!==P.gen)return;
    if(P.sched?.kind==='gapless'){
      P.sched.grandMixPrepared=opts.gapless.prepared;
      const gm=restoreGrandMix(opts.gapless.prepared,P.sched);
      status(gm?'GrandMix conservé · lecture continue':'Raccord conservé · lecture continue');return
    }
  }
  prepareNext({why:pos>0?'lecture déplacée à '+Math.round(pos)+' s':'début du titre',skipAdvanced:!!opts.seek});
}
async function ensureNextBuffer(){if(S.nextIdx>=0)try{await getBuffer(S.nextIdx)}catch{}}
function onNativeEnded(src){
  if(src===P.srcA&&P.sched){syncPlayback();return}
  if(src!==P.srcA||P.sched||S.loading)return;
  diagnostic('ended');const j=S.nextIdx>=0&&ready(S.nextIdx)?S.nextIdx:chooseNext();if(j>=0){S.history.push(S.cur);startTrack(j,0);return}S.playing=false;advanceGeneration('ended');stopAll();S.mix=null;S.nextIdx=-1;evictBuffers();status('Mix terminé.');renderAll();
}

function proposeFinish(i,j,minStart=0){
  if(!vocalAllowed(i,j))return null;
  return scratchProposal(S.tracks[i].analysis,S.tracks[j].analysis,S.previewFinishes||S.finishes,{minStart,grand:gmOn(),preferOverlap:true,preferResponse:true,wordCues:S.tracks[i].wordCues});
}

function vocalAllowed(i,j){
  return mixAllowed(i,j)&&!ultraOn()&&gmOn()&&cloudUrl()&&cacheUid()&&[null,'','auto'].includes(ls('djFxMode'));
}

// Une fenêtre de B, puis celle de A pour un relais vérifié. Réserver du temps et
// annuler la requête si la lecture ou la session qui l'a demandée disparaît.
async function vocalFinish(i,j,A,B,c,proposal,remaining,{gen,signal,worker,deferStems},attempt={}){
  const owner=cacheUid(),track=S.tracks[j],current=S.tracks[i],control=new AbortController(),deadline=Date.now()+remaining*1000;
  const cancel=()=>control.abort();
  const cancelled=()=>control.signal.aborted||signal?.aborted||gen!==P.gen||
    !gmOn()||cacheUid()!==owner||S.tracks[j]!==track||S.tracks[i]!==current;
  if(!owner||cancelled()||attempt.owner&&attempt.owner!==owner)return null;
  attempt.owner=owner;
  signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,remaining*1000);
  try{
    const stopped=new Promise(resolve=>control.signal.addEventListener('abort',()=>resolve(null),{once:true}));
    const separate=advancedSepFor('GrandMix',cancelled,control.signal,cloudQual());
    const voice=attempt.voice??await Promise.race([stopped,incomingVoice({buffer:B.buffer,analysis:B.analysis,
      wordCues:track.wordCues,preferChorus:true,separate,cancelled,remaining})]);
    if(!voice||cancelled())return null;
    attempt.voice=voice;
    if(proposal.lead){
      const prepared=await buildVocalLead(c,worker,A.buffer,B,proposal,normGain(A.analysis),voice,attempt.mix);
      return !prepared||cancelled()||(deferStems&&prepared.start<=curPos()+.45)?null:{...prepared,owner,i,j};
    }
    const bars=proposal.relay?relayBars(A.analysis,B.analysis,proposal,voice,c.sampleRate):[];
    if(proposal.extended&&!bars.length)return null;
    const left=(deadline-Date.now())/1000-4;
    let outgoing=null;
    if(bars.length&&left>=6){
      // Si A tarde, réutiliser la prise de B avant le fondu ou pour la sortie courte.
      const optional=new AbortController(),abort=()=>optional.abort();
      control.signal.addEventListener('abort',abort,{once:true});
      const limit=setTimeout(abort,left*1000);
      try{
        const expired=new Promise(resolve=>optional.signal.addEventListener('abort',()=>resolve(null),{once:true}));
        const stale=()=>optional.signal.aborted||cancelled();
        outgoing=await Promise.race([expired,outgoingVoice({buffer:A.buffer,proposal,
          separate:advancedSepFor('GrandMix',stale,optional.signal,cloudQual()),cancelled:stale,remaining:left})]);
      }catch{outgoing=null}
      finally{clearTimeout(limit);control.signal.removeEventListener('abort',abort)}
    }
    if(cancelled())return null;
    if(proposal.extended&&!outgoing)return null;
    const res=await buildScratchTransition(c,worker,A.buffer,B.buffer,proposal,normGain(A.analysis),normGain(B.analysis),voice,outgoing,bars);
    if(!res||cancelled()||(deferStems&&res.plan.clipStart<=curPos()+.35))return null;
    res.grandMixPrepared={kind:'vocal',owner,i,j};
    return res;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
}

/* Construit (sans programmer) la transition i → j. Retourne {res} ou {none:raison}. */
async function buildMix(i,j,planOpts={},buildOpts={}){
  const c=ensureCtx(),{gen,signal,worker}=buildOpts;
  checkGeneration(gen,signal);const bufA=await getBuffer(i);checkGeneration(gen,signal);const bufB=await getBuffer(j);checkGeneration(gen,signal);
  const A={analysis:S.tracks[i].analysis,buffer:bufA,name:S.tracks[i].name},B={analysis:S.tracks[j].analysis,buffer:bufB,name:S.tracks[j].name};
  // Le relais chanté est une alternative complète. Si le signal ne s'y
  // prête pas, continuer ici avec la préparation habituelle de la même paire.
  const attempt={};
  let voiceAttempted=false;
  if(S.finishes&&worker?.call&&!buildOpts.skipAdvanced){
    const proposal=proposeFinish(i,j,buildOpts.deferStems?curPos()+.8:0);
    if(proposal){
      const remaining=buildOpts.deferStems?Math.min(proposal.relay?70:50,proposal.start-curPos()-32):40;
      if(remaining>=1)try{
        voiceAttempted=true;
        const res=await vocalFinish(i,j,A,B,c,proposal,remaining,buildOpts,attempt);
        checkGeneration(gen,signal);
        if(res)return {res};
      }catch(e){checkGeneration(gen,signal);diagnostic('scratch-fallback',{message:String(e.message||e).slice(0,120)})}
    }
  }
  const finish=async res=>{
    // Le fondu est déjà rendu. Garder ses deux points de raccord et ne
    // demander la voix de B qu'une seule fois pour cette paire de titres.
    if(S.finishes&&worker?.call&&!buildOpts.skipAdvanced&&res.plan?.vocalOnly&&
        Number.isFinite(res.plan.clipStart??res.plan.exit?.time)&&(!voiceAttempted||attempt.voice)&&vocalAllowed(i,j)){
      try{
        const p=vocalLeadProposal(A.analysis,B.analysis,res.plan,S.previewFinishes||S.finishes,
          S.tracks[i].wordCues,buildOpts.deferStems?curPos()+2:0,true);
        if(p){
          const remaining=buildOpts.deferStems?Math.min(34,p.start-curPos()-3):30;
          if(remaining>=(attempt.voice?1:6)){
            voiceAttempted=true;
            attempt.mix=res;
            const prepared=await vocalFinish(i,j,A,B,c,p,remaining,buildOpts,attempt);
            checkGeneration(gen,signal);
            if(prepared){
              // Publier le retour seulement après vérification de la paire,
              // de la session et du délai. Lecture et WAV partagent le rendu.
              if(prepared.echo){
                const {sound,taps,peak}=prepared.echo;
                for(let c=0;c<2;c++)res.buffer.getChannelData(c).set(sound[c]);
                res.plan={...res.plan,vocalEcho:taps,vocalResponse:!!prepared.echo.response};
                if(res.plan.verifier)res.plan.verifier={...res.plan.verifier,
                  truePeakDb:Math.max(res.plan.verifier.truePeakDb??-Infinity,20*Math.log10(peak))};
                delete prepared.echo;
              }
              res.grandMixPrepared=prepared;
              res.plan={...res.plan,grandMixIntegrated:true,grandMixPlacement:'before'};
              return {res};
            }
          }
        }
      }catch(e){checkGeneration(gen,signal);diagnostic('scratch-lead-fallback',{message:String(e.message||e)})}
    }
    if(voiceAttempted)res.vocalFallback=true;
    return {res};
  };
  const grandMixFeasible=!voiceAttempted&&gmOn()&&cloudUrl()&&buildOpts.deferStems?p=>{
    const handoff=grandMixHandoffEnd(p),limit=Math.min(A.analysis.durationSec,handoff+240/A.analysis.grid.beatBPM+1.25);
    return joinedGrandMixWindow(grandMixGrid(A.analysis,p.exit.time,p,true),grandMixGrid(B.analysis,p.entry.time,p,true),p,{earliest:curPos()+2,limit,handoff,estimateSec:(_nb,sec)=>gmEstimateSec(cloudQual(),sec)+Math.min(CONFIG.buildBudgetMs/1000,Math.max(8,GMS.baseBuildSec||12)),maxBars:8,melodyOnly:false,allowShort:true,beforeRequired:true});
  }:null;
  const inten=intensityFor(i,j);let pl;
  try{const context=ctxOf(i,j),options={...planOpts,adaptive:true,fixedAutoMix:true,vocalOnly:true,...mixHistory(),recentGesturePairs:S.recentGesturePairs,grandMix:gmOn(),ultraMix:ultraOn(),grandMixLongRelay:gmOn(),djFxMode:ls('djFxMode')==='off'?'auto':ls('djFxMode')||'auto',stemsLikely:false,recentTechniques:S.recentTechniques,technique:techniqueFor(i,j),autoReason:autoReasonFor(i,j),length:lengthFor(i,j),entryMode:entryMode(),learnBias:learnBias(context),learningObservations:learn.enabled?ownEvents(learn.obs).filter(o=>o.ctx===context).slice(-80):[],profileStats:profileStats(context),recentProfiles:S.recentProfiles};
    if(worker?.call){
      const timing=grandMixFeasible?{earliest:curPos()+2,base:GMS.baseBuildSec||12,override:+ls('gmPrepSec'),rate:(gmEstimateSec(cloudQual(),30)-10)/30}:null;
      pl=(await worker.call({op:'plan',a:A.analysis,b:B.analysis,inten,options,timing})).plan;
      checkGeneration(gen,signal);
    }else pl=planTransition(A.analysis,B.analysis,inten,{...options,grandMixFeasible});
  }catch(e){checkGeneration(gen,signal);pl={ok:false,reason:String(e.message||e)}}
  const check=()=>checkGeneration(gen,signal);
  let failure=pl.reason||pl.code,attemptLog;
  const shouldYield=()=>!!buildOpts.deferStems&&Number.isFinite(bufA.duration)&&bufA.duration-curPos()<9;
  if(pl.ok&&!shouldYield())try{return finish(await buildBest(c,worker,A,B,pl.plans,{grandMixFeasible,requireAligned:true,requireMeasuredAlign:true,allowContinuity:true,shouldYield,check}))}
  catch(e){check();failure=e.message;attemptLog=e.attemptLog}
  const minStart=buildOpts.deferStems?curPos()+Math.min(3,Math.max(.5,(bufA.duration-curPos())*.2)):0;
  const res=buildContinuityMix(c,A,B,{minStart,vocalOnly:true,intensity:inten,check,recentGesturePairs:S.recentGesturePairs,recentProfiles:S.recentProfiles});
  res.plan.attemptLog=attemptLog;res.plan.explanation.push('Rendu synchronisé non retenu : '+(failure||'grille indisponible'));
  return finish(res);
}
async function scheduleContinuityBackup(i,j,gen,signal,inten){
  try{
    checkGeneration(gen,signal);const bufA=await getBuffer(i),bufB=await getBuffer(j);checkGeneration(gen,signal);
    const res=buildContinuityMix(ensureCtx(),{analysis:S.tracks[i].analysis,buffer:bufA,name:S.tracks[i].name},{analysis:S.tracks[j].analysis,buffer:bufB,name:S.tracks[j].name},{minStart:curPos()+1.5,vocalOnly:true,intensity:inten,check:()=>checkGeneration(gen,signal),recentGesturePairs:S.recentGesturePairs,recentProfiles:S.recentProfiles});
    checkGeneration(gen,signal);S.mix={i,j,res,inten};
    if(scheduleMix()){renderAll();status('AutoMix de secours prêt');prepLog('→ mélange de secours programmé');return true}
    S.mix=null;
  }catch(e){if(gen!==P.gen||signal.aborted)return false;diagnostic('continuity-unavailable',{message:String(e.message||e).slice(0,120)})}
  return false;
}
const BUILD_MARGIN={discret:6,equilibre:8,dj:12,long:22};
function prepareNext(o={}){
  if(S.cur<0||!P.srcA)return;
  if(typeof previewJob!=='undefined'&&previewJob){previewJob.worker.terminate();previewJob=null}
  const gen=advanceGeneration('prepare-next');
  killSched();gmKill();ultraInfo('');S.mix=null;S.nextIdx=chooseNext();evictBuffers();
  return queuePrep(gen,async signal=>{const worker=preparationEngine(gen,signal);try{await prepareNextRun(o,gen,signal,worker)}finally{worker.close();evictBuffers();if(!o.skipAdvanced)warmUpcomingGrandMix(gen,signal)}});
}
// Un échec du complément ne doit jamais effacer le mix A→B déjà armé.
async function enrichLocalMix(gen,signal,worker){
  if(gen!==P.gen||signal.aborted)return;
  try{
    if(ultraOn())await prepareUltraMix(gen,signal,worker,true);
    else if(gmOn())await prepareGrandMix('raccord local',signal,worker,{localOnly:true});
  }catch(e){if(gen===P.gen&&!signal.aborted)diagnostic('local-mode-error',{message:String(e.message||e).slice(0,120)})}
}
async function prepareNextRun(o,gen,signal,worker){
  const i=S.cur;if(i<0||!P.srcA||gen!==P.gen)return;
  const j=chooseNext();S.nextIdx=j;prepLog((o.why||'autre')+' · '+(S.tracks[i]?.name||'?').slice(0,24)+' → '+(j>=0?(S.tracks[j]?.name||'?').slice(0,24):'aucun'));renderAll();
  if(j<0){showNone('Aucun titre restant','Fin de liste');status('Dernier titre de la file');if(!o.skipAdvanced)await prepareGrandMix('dernier titre',signal,worker);return}
  if(!mixAllowed(i,j)){showNone('Lecture originale','Original');status(mixEnabled()?'Lecture originale · prochain titre préchargé':'Lecture originale · AutoMix désactivé');{await scheduleGapless(j,gen);if(gen===P.gen&&!o.skipAdvanced)await prepareGrandMix('lecture originale',signal,worker);return}}
  setCycle('Préparation…');resetPlanView('Préparation…','Calcul du plan de transition…');
  const inten=intensityFor(i,j);
  try{
    const minStart=o.minStart??(curPos()+BUILD_MARGIN[inten]);
    const r=await buildMix(i,j,{minStart},{deferStems:true,skipAdvanced:!!o.skipAdvanced,gen,signal,worker});
    if(gen!==P.gen)return;
    if(r.none){if(await scheduleContinuityBackup(i,j,gen,signal,inten)){await enrichLocalMix(gen,signal,worker);return;}if(gen!==P.gen||signal.aborted)return;showNone(r.none,'Sans mix');status('Transition indisponible · passage sans mélange');await scheduleGapless(j,gen,{trimTail:true});if(gen===P.gen&&!o.skipAdvanced){if(ultraOn())await prepareUltraMix(gen,signal,worker);else await prepareGrandMix('sans transition',signal,worker)};return}
    recordAttempts(i,j,r.res.plan.attemptLog);
    if(!r.res.plan.scratch)GMS.baseBuildSec=Math.max(1,(r.res.plan.buildTotalMs??r.res.plan.verifier?.buildMs??12000)/1000);
    S.mix={i,j,res:r.res,inten};renderAll();
    if(!scheduleMix()){
      if(await scheduleContinuityBackup(i,j,gen,signal,inten)){await enrichLocalMix(gen,signal,worker);return;}
      if(gen!==P.gen||signal.aborted)return;
      S.mix=null;showNone('Transition prête trop tard pour ce titre : enchaînement sans mélange.','Sans mix');prepLog('→ trop tard : enchaînement sans mélange');await scheduleGapless(j,gen,{trimTail:true});if(gen===P.gen&&!o.skipAdvanced){if(ultraOn())await prepareUltraMix(gen,signal,worker);else await prepareGrandMix('sans transition',signal,worker)};
    }else if(r.res.plan.scratch){status(uiPhrase('Cuts · Boucle · Scratch'));renderAll();return}
    else if(r.res.grandMixPrepared?.gm?.vocalLead&&restoreGrandMix(r.res.grandMixPrepared,P.sched)){
      status(uiPhrase('Cuts · Boucle · Scratch'));renderAll();return
    }
    else{status('Prochain mix prêt');prepLog('→ mix prêt ('+r.res.plan.technique+')');
      if(r.res.vocalFallback||r.res.grandMixPrepared?.gm?.vocalLead||o.skipAdvanced||r.res.plan.continuity){await enrichLocalMix(gen,signal,worker)}else await enrichPreparedMix(r.res,gen,signal,worker)}
  }catch(e){if(gen!==P.gen)return;(e&&e.attemptLog?console.warn:console.error)(e);if(gen===P.gen){
    S.mix=null;if(await scheduleContinuityBackup(i,j,gen,signal,inten)){await enrichLocalMix(gen,signal,worker);return;}
    if(gen!==P.gen||signal.aborted)return;const refused=!!e.attemptLog;if(refused)recordAttempts(i,j,e.attemptLog);
    const reasons=[...new Set((e.attemptLog||[]).flatMap(x=>x.violations||[]))];
    if(refused){diagnostic('mix-refused',{reasons:reasons.slice(0,12)});prepLog('AutoMix · '+reasons.slice(0,4).join(' · '))}
    showNone('Mélange impossible : aucun recouvrement audio sûr disponible.','Sans mix');
    status('Mélange impossible · continuité de lecture préservée',true);await scheduleGapless(j,gen,{trimTail:true});if(gen===P.gen&&!o.skipAdvanced){if(ultraOn())await prepareUltraMix(gen,signal,worker);else await prepareGrandMix('sans transition',signal,worker)}}}
}

// AutoMix reste le rendu DSP validé ; seuls les modes avancés peuvent demander une séparation.
async function enrichPreparedMix(base,gen,signal,worker){
  base.upgrade=null; // aucune amélioration IA d'AutoMix, même après un repli
  if(gen!==P.gen||signal.aborted||S.mix?.res!==base)return;
  try{
    if(ultraOn()){await prepareUltraMix(gen,signal,worker);return}
    if(gmOn())await prepareGrandMix('transition prête · priorité GrandMix',signal,worker);
  }catch(e){if(gen===P.gen&&!signal.aborted){diagnostic('enrich-error',{message:String(e.message||e).slice(0,120)});prepLog('→ mode avancé indisponible : AutoMix classique conservé')}}
}

/* ---------- GrandMix (expérimental, compte administrateur) ----------
   Pendant le titre en cours, sa voix reste la piste principale ; la mélodie ou la batterie et la basse du titre suivant sont annoncées.
   Le calage, les niveaux et la vérification sont gérés par grandmix.js. Le passage remixé est préparé à l'avance (séparation dans le
   cloud), puis joué à la place du titre : ses bords sont le son d'origine, le raccord se fait par un fondu de 6 ms entre deux signaux
   identiques. Il mène jusqu'à la transition : l'original revient sur le dernier temps fort avant elle, puis la transition se joue normalement. */
const GMS={previewEntries:[],previewRemixes:[],previewVariant:null,baseBuildSec:0,recentVariants:previousMix.variants,recentRemixes:previousMix.remixes,recentCombinations:previousMix.combos,recentPlacements:previousMix.placements,recentPatterns:previousMix.patterns,recentVocalCuts:previousMix.vocalCuts,recentUltraProfiles:previousMix.ultraProfiles,recentUltraDonors:previousMix.ultraDonors,gen:0,sched:null,chroma:new Map(),lastMs:0,rateByQuality:new Map(),note:''};
// Une seule chronologie pour les entrées, y compris les aperçus entendus.
// Les sept remixes conservent aussi leur propre historique de sélection.
function mixHistory(){
  const preview=GMS.previewEntries||[];
  return {
    recentEntries:[...(S.recentEntries||[]),...preview].slice(-8),
    recentEntryVariant:preview.length?GMS.previewVariant:S.recentEntryVariant,
    recentRemixes:[...(GMS.recentRemixes||[]),...(GMS.previewRemixes||[])].slice(-8)
  };
}
function entryFamily(gm){
  const id=gm?.remix?.id;
  return id==='beatJuggling'?'cuts':id==='loopRoll'?'loop':id||gm?.djEntry?.family;
}
function clearPreviewHistory(){
  GMS.previewEntries=[];GMS.previewRemixes=[];GMS.previewVariant=null;
}
function rememberPreview(owner,entry,remixId){
  if(owner.previewHeard)return;
  owner.previewHeard=true;
  if(!entry)return;
  GMS.previewEntries=[...GMS.previewEntries,entry.family].slice(-8);
  GMS.previewVariant=entry.variant??null;
  if(remixId)GMS.previewRemixes=[...GMS.previewRemixes,remixId].slice(-8);
}
function recordAutoMix(sc,now){
  if(S.finishes&&sc?.kind==='mix'&&P.sched===sc&&sc.res&&!sc.res.finishHeard){
    const state=P.preview?(S.previewFinishes??={...S.finishes}):(S.previewFinishes||S.finishes);
    if(heardFinish(state,sc,now)&&!P.preview){
      S.finishes=state;S.previewFinishes=null;
      ls('dj-finishes',state.regular+','+state.variant+(state.streak===2?','+Number(!!state.relay)+',2':state.relay?',1':''));
    }
  }
  const entry=sc?.plan?.djEntry,res=sc?.res;
  if(!entry||!res||res.entryCounted||sc.kind!=='mix'||sc.plan.ultra||P.sched!==sc)return;
  const end=sc.tClip+entry.end;
  if(!(now>=end&&P.startedAt<end))return;
  if(P.preview){rememberPreview(res,entry);return}
  res.entryCounted=true;
  rememberEntry(entry);
  saveDiversity();
}
function rememberEntry(entry){
  if(!entry||!(['cuts','loop','combo'].includes(entry.family)||remixIds.has(entry.family)))return;
  clearPreviewHistory();
  S.recentEntryVariant=[0,1,2].includes(entry.variant)?entry.variant:null;
  S.recentEntries=[...(S.recentEntries||[]),entry.family].slice(-8);
}
function saveDiversity(){
  ls(diversityKey,JSON.stringify({entryVariant:S.recentEntryVariant,entries:(S.recentEntries||[]).slice(-8),tech:S.recentTechniques.slice(-8),profiles:S.recentProfiles.slice(-12),gestures:S.recentGesturePairs.slice(-12),
    variants:GMS.recentVariants.slice(-8),remixes:GMS.recentRemixes.slice(-8),combos:GMS.recentCombinations.slice(-12),placements:GMS.recentPlacements.slice(-6),patterns:GMS.recentPatterns.slice(-6),vocalCuts:GMS.recentVocalCuts.slice(-6),ultraProfiles:GMS.recentUltraProfiles.slice(-6),ultraDonors:GMS.recentUltraDonors.slice(-6)}));
}
const gmTrackKey=t=>t.hash||('id'+t.id);
function gmEstimateSec(quality,sec){
  const override=+ls('gmPrepSec');if(override>0)return override;
  const saved=+ls('gmRate:'+quality),rate=GMS.rateByQuality.get(quality)??(saved>=0.2&&saved<=6?saved:1.25);
  return Math.max(12,10+rate*sec);
}
// Préparer la chroma du prochain titre après les rendus prioritaires.
// Une génération annulée ne doit jamais bloquer la préparation suivante.
function warmUpcomingGrandMix(gen,signal){
  if(!gmOn()||!cloudUrl()||gen!==P.gen||signal.aborted||S.nextIdx<0)return;
  const idx=S.nextIdx,tr=S.tracks[idx];if(!tr?.analysis||GMS.chroma.has(gmTrackKey(tr)))return;
  const cancelled=()=>gen!==P.gen||signal.aborted||!gmOn()||S.nextIdx!==idx||S.tracks[idx]!==tr;
  const worker=preparationEngine(gen,signal);
  void (async()=>{try{
    if(cancelled())return;
    await precomputeGrandMixChroma({key:gmTrackKey(tr),analysis:tr.analysis,load:()=>getBuffer(idx)},worker,GMS.chroma,
      {cancelled,loadChroma,saveChroma});
  }catch(e){if(!cancelled())diagnostic('gm-warm-error',{message:String(e.message||e).slice(0,100)})}
  finally{worker.close()}})();
}
function gmRecordTiming(quality,duration,ms,partial=false){
  if(!(duration>0&&ms>0))return;
  const sample=clamp((ms/1000-5)/duration,0.2,6),prior=GMS.rateByQuality.get(quality);
  const saved=+ls('gmRate:'+quality),prev=prior??(saved>=0.2&&saved<=6?saved:1.25),next=clamp(partial?Math.max(prev,sample*1.15):prev*0.65+sample*0.35,0.2,6);GMS.rateByQuality.set(quality,next);ls('gmRate:'+quality,String(next));
}
// Cache harmonique local, sans PCM. Versionné d'après le rendu/normalisation et la fréquence du contexte,
// isolé par compte, borné à 96 entrées (64 Mo maximum même pour de très longs fichiers).
const gmChromaDB=()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('ondes-gm-chroma',1);
  req.onupgradeneeded=()=>{const store=req.result.createObjectStore('frames',{keyPath:'key'});store.createIndex('at','at')};
  req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
});
const gmDiskKey=key=>['chroma-v1',CACHE_VER,ACC.user?.id||'local',ctx?.sampleRate||0,SITE.leveling!==false?'level':'raw',key].join(':');
async function loadChroma(key){
  const diskKey=gmDiskKey(key);let db;try{db=await gmChromaDB();return await new Promise((resolve,reject)=>{
    const req=db.transaction('frames').objectStore('frames').get(diskKey);req.onsuccess=()=>{const f=req.result?.frames;resolve(f instanceof Float32Array&&f.length>0&&f.byteLength<=524288?f:null)};req.onerror=()=>reject(req.error)
  })}catch{return null}finally{db?.close()}
}
async function saveChroma(key,frames){
  if(!(frames instanceof Float32Array)||!frames.length||frames.byteLength>524288)return;
  const diskKey=gmDiskKey(key);let db;try{db=await gmChromaDB();await new Promise((resolve,reject)=>{
    const tx=db.transaction('frames','readwrite'),st=tx.objectStore('frames');
    st.put({key:diskKey,frames,at:Date.now()});const count=st.count();
    count.onsuccess=()=>{let excess=count.result-96;if(excess<=0)return;const q=st.index('at').openCursor();q.onsuccess=()=>{const c=q.result;if(!c||excess<=0)return;c.delete();excess--;c.continue()}};
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)
  })}catch{}finally{db?.close()}
}
const gmAllowed=()=>!!clientAI();
const melodyPreviewOn=()=>ls('grandMix')==='1'&&ls('incomingMelody')==='1'&&!!cloudUrl();
const ultraAdmin=()=>!!(accountActive()&&ACC.access?.is_admin===true&&ls('asClient')!=='1');
const ultraAllowed=()=>ultraAdmin()&&gmAllowed();
const ultraOn=()=>!!(ultraAllowed()&&$('ultraMix')?.checked);
const gmOn=()=>!ultraOn()&&gmAllowed()&&ls('grandMix')==='1';
function warmPlaylistChroma(){
  if(!gmOn()||!cloudUrl()||P.srcA||S.loading||S.importing)return;
  const priority=[S.tracks[S.cur],S.tracks[S.nextIdx]];
  const tracks=[...new Set([...priority,...S.tracks])].filter(t=>t?.status==='ok'&&t.analysis).slice(0,4);
  const gen=advanceGeneration('playlist-chroma');
  if(!tracks.length)return;
  return queuePrep(gen,async signal=>{
    const worker=preparationEngine(gen,signal),cancelled=()=>signal.aborted||gen!==P.gen||!!P.srcA||S.importing||!gmOn();
    let hits=0,done=0;
    try{for(const t of tracks){
      if(cancelled())break;const key=gmTrackKey(t);
      if(GMS.chroma.has(key)){hits++;continue}
      const idx=S.tracks.indexOf(t);if(idx<0)continue;
      try{const frames=await precomputeGrandMixChroma({key,analysis:t.analysis,load:()=>getBuffer(idx)},worker,GMS.chroma,{cancelled,loadChroma,saveChroma});
        if(cancelled())break;if(frames?.length)done++
      }catch(e){if(cancelled())break;console.warn('Préanalyse GrandMix',e)}
    }}finally{worker.close();evictBuffers();if(!cancelled())diagnostic('gm-preanalysis',{hits,done})}
  });
}
const gmInside=()=>{
  const g=GMS.sched;
  return !!(g&&ctx&&g.idx===S.cur&&ctx.currentTime>=g.audibleStart+(g.gm.gestureStart??0)&&
    ctx.currentTime<(g.gm.gestureEnd!=null?g.audibleStart+g.gm.gestureEnd:g.tG1));
};
function gmKill(advance=true){
  if(GMS.sched?.prepared&&ctx)recordGrandMix(GMS.sched,GMS.sched.prepared,ctx.currentTime);
  if(advance)GMS.gen++;GMS.note='';const g=GMS.sched;GMS.sched=null;if(!g)return;
  const t=ctx?ctx.currentTime:0;
  try{g.g.gain.cancelScheduledValues(t);g.g.gain.setValueAtTime(g.g.gain.value,t);g.g.gain.linearRampToValueAtTime(0,t+0.02);g.src.stop(t+0.03)}catch{}
  if(g.gate)try{g.gate.gain.cancelScheduledValues(t);g.gate.gain.setValueAtTime(g.gate.gain.value,t);g.gate.gain.linearRampToValueAtTime(1,t+0.02)}catch{}
  setTimeout(()=>{try{g.src.disconnect();g.g.disconnect()}catch{}},300);renderGm(true);
}
// Séparation cloud réservée au propriétaire de la préparation (mode, session et génération).
// Une actualisation du compte ne change pas la génération UltraMix ; un vrai changement
// de titre, compte, mode ou une annulation arrête immédiatement les nouvelles requêtes.
const advancedSepFor=(mode,cancelled,signal,quality)=>{
  const url=cloudUrl(),owner=cacheUid(),active=mode==='UltraMix'?ultraOn:gmOn;
  const check=()=>{if(cancelled()||signal.aborted||!active()||!owner||cacheUid()!==owner)throw new Error(mode+' remplacé ou désactivé')};
  const ultra=mode==='UltraMix',owned=r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,{L:v.L.slice(),R:v.R.slice()}]));
  const run=async(L,R,sr,remaining=120)=>{
    check();
    const ticket=cacheTicket(),fp=await stemFp(L,R,sr,cloudStemBackend(url,quality));check();
    const hit=await stemLookup(fp,L.length,ticket);check();if(hit){diagnostic('advanced-stems-cache-hit',{mode});return ultra?owned(hit):hit}
    const m=await loadStems();check();
    // Anciennes séparations déjà payées : garder les données originales en cache
    // et traiter une copie sans rappeler le GPU ni modifier les buffers partagés.
    if(fp){
      const key=cloudStemBackend(url,quality),legacy=fp.replace(key,key.slice(0,-'|direct4-v1'.length));
      const saved=await stemLookup(legacy,L.length,ticket);check();
      if(saved){
        const refined=m.refineStems(owned(saved),L,R,sr);
        check();stemStore(fp,refined,ticket);
        return ultra?owned(refined):refined;
      }
    }
    // Lire le jeton actuel à chaque fenêtre : ne pas conserver un jeton expiré pendant un long rendu.
    const tok=await (A&&A.accessToken?A.accessToken():Promise.resolve(null)),t0=performance.now();
    check();
    const r=await m.cloudSeparate(L,R,sr,null,{url,token:tok,qual:quality,timeoutMs:Math.min(120000,Math.max(1000,remaining*1000)),signal});
    check();stemStore(fp,r,ticket);
    const c=m.info.cloud||{};cloudMB+=((c.up||0)+(c.down||0))/1e6;stemsRuns++;stemsSec+=(performance.now()-t0)/1000;stemsAudioSec+=L.length/sr;
    // A transfer must never detach a memoized or asynchronously persisted
    // stem. Large uncached responses can move directly to the worker.
    return ultra&&fp&&(stemFromMemo(fp)===r||cacheOpt(ticket.uid))?owned(r):r;
  };
  run.ownsBuffers=ultra;return run;
};
// Le repli est un clip natif synchronisé à A, terminé AVANT AutoMix.
// Il ne peut ni remplacer ni chevaucher le clip AutoMix validé.
function scheduleGrandMixRecovery(res,sc,i){
  if(!res?.ok||P.sched!==sc||!ctx||!P.gateA||GMS.sched)return false;
  const sr=S.tracks[i].buffer.sampleRate,tG0=grid(P.startedAt+res.a0/sr-P.startPos),tG1=grid(tG0+res.n/sr),boundary=sc.kind==='mix'?sc.tStart:sc.tSwap,now=ctx.currentTime;
  if(tG0<now+.2||tG1>boundary-.045||tG1<=tG0+.5)return false;
  const buf=ctx.createBuffer(2,res.n,sr);buf.copyToChannel(res.L,0);buf.copyToChannel(res.R,1);
  const src=ctx.createBufferSource(),g=ctx.createGain(),gate=P.gateA,base=P.baseGain??1,fade=.06;
  src.buffer=buf;src.connect(g);g.connect(masterIn);
  try{
    g.gain.setValueAtTime(0,now);g.gain.setValueAtTime(0,tG0);g.gain.linearRampToValueAtTime(base,tG0+fade);
    g.gain.setValueAtTime(base,tG1-fade);g.gain.linearRampToValueAtTime(0,tG1);
    gate.gain.cancelScheduledValues(now);gate.gain.setValueAtTime(1,now);gate.gain.setValueAtTime(1,tG0);
    gate.gain.linearRampToValueAtTime(0,tG0+fade);gate.gain.setValueAtTime(0,tG1-fade);gate.gain.linearRampToValueAtTime(1,tG1);
    src.start(tG0);src.stop(tG1);
  }catch(e){try{src.stop();src.disconnect();g.disconnect()}catch{}gate.gain.cancelScheduledValues(now);gate.gain.setValueAtTime(1,now);return false}
  const sourceTime=t=>res.a0/sr+t-tG0;
  const finish=()=>{const slot=GMS.sched;if(slot?.src===src)finishRestoredGrandMix(slot,slot.prepared)};
  src.onended=()=>{try{src.disconnect();g.disconnect()}catch{}finish()};
  GMS.sched={tG0,tG1,audibleStart:tG0+(res.gm.w0-res.a0/sr),sourceTime,finish,src,g,gate,gm:res.gm,clipT0:res.clipT0??0,idx:i,metrics:res.metrics,recovery:true};
  retainGrandMix(GMS.sched,sc,'local');
  GMS.note='';prepLog('GrandMix · '+(res.gm.remix?.label||FX_LABEL.djEntry(null,res.gm.djEntry))+' · 0 séparation cloud');renderGm(true);return true;
}
// Le rendu prêt appartient au résultat de la paire, pas aux AudioBufferSourceNode
// à usage unique. Aucune copie PCM, aucune séparation au déplacement du curseur.
function retainGrandMix(slot,sc,kind,extra={}){
  const prepared={owner:cacheUid(),i:slot.idx,j:sc.j,kind,gm:slot.gm,metrics:slot.metrics,
    clipT0:slot.clipT0,buffer:slot.src?.buffer||null,
    start:P.startPos+slot.tG0-P.startedAt,
    audibleOffset:slot.audibleStart-(sc.tStart??sc.tSwap),endOffset:slot.tG1-(sc.tStart??sc.tSwap),
    ...extra};
  slot.prepared=prepared;
  if(sc.kind==='gapless')sc.grandMixPrepared=prepared;
  if(sc.kind==='mix'&&S.mix?.res)S.mix.res.grandMixPrepared=prepared;
  return prepared;
}
function finishRestoredGrandMix(slot,prepared){
  if(GMS.sched!==slot)return;
  recordGrandMix(slot,prepared);
  GMS.sched=null;renderGm(true);
}
// Un geste peut finir longtemps avant le raccord. Le mémoriser dès la fin
// audible, même si on passe au titre suivant sans attendre la fin d'AutoMix.
function recordGrandMix(slot,prepared,now){
  if(!prepared||prepared.counted||(P.preview&&prepared.previewHeard)||GMS.sched!==slot)return;
  const {gm}=prepared,remix=gm.remix,gesture=remix||gm.djEntry||gm.vocalLead;
  const lastSound=gesture?.events?.at(-1)?.end??gesture?.end;
  if(now!=null&&(!gesture||slot.sourceTime(now)-gm.w0<lastSound))return;
  const firstPlayed=slot.src?P.startedAt:Math.max(P.startedAt,P.sched?.tStart??P.startedAt);
  if(gesture&&slot.sourceTime(firstPlayed)-gm.w0>=lastSound)return;
  const id=remix&&(!gm.recovery||gm.localDrums)&&remixIds.has(remix.id)?remix.id:null;
  const entry=id?{family:entryFamily(gm)}:gm.djEntry;
  if(P.preview){rememberPreview(prepared,entry,id);return}
  prepared.counted=true;
  if(entry)rememberEntry(entry);
  if(id)GMS.recentRemixes=[...GMS.recentRemixes,id].slice(-8);
  if(prepared.kind!=='local'){
    const plan=P.sched?.plan;
    rememberGrandMixPlacement(plan?.grandMixPlacement||gm.placement);
    if(gm.vocalRelay){GMS.recentVocalCuts.push(gm.pattern);GMS.recentVocalCuts=GMS.recentVocalCuts.slice(-6)}
    if(gm.variant){GMS.recentVariants.push(gm.variant);GMS.recentVariants=GMS.recentVariants.slice(-8);GMS.recentCombinations.push(plan?.technique+'|'+gm.variant);GMS.recentCombinations=GMS.recentCombinations.slice(-12)}
    if(prepared.gmOwner&&prepared.gmOwner===learningUid()&&Object.keys(prepared.gmRoles||{}).length){lastGmDone={owner:prepared.gmOwner,roles:prepared.gmRoles};renderGmFeedback()}
  }
  saveDiversity();
}
function restoreGrandMix(prepared,sc){
  if(!prepared||!gmOn()||prepared.owner!==cacheUid()||prepared.i!==S.cur||prepared.j!==sc?.j||P.sched!==sc||GMS.sched)return false;
  const boundary=sc.tStart??sc.tSwap,now=ctx.currentTime,tG0=grid(P.startedAt+prepared.start-P.startPos),
    audibleStart=boundary+prepared.audibleOffset,tG1=boundary+prepared.endOffset;
  if(tG1<=Math.max(now,P.startedAt)+.12){GMS.note='GrandMix : passage déjà dépassé · raccord conservé';renderGm(true);return false}
  let src=null,g=null,gate=null;
  const clipEnd=prepared.kind==='local'?tG1:boundary;
  if(prepared.buffer&&clipEnd>Math.max(tG0,P.startedAt)+.12){
    const when=Math.max(tG0,P.startedAt,grid(now+.01)),offset=Math.max(0,when-tG0),fade=.06;
    if(clipEnd>when+2*fade&&offset<prepared.buffer.duration){
      try{
        src=ctx.createBufferSource();g=ctx.createGain();gate=P.gateA;const base=prepared.gainApplied?1:(P.baseGain??1);
        src.buffer=prepared.buffer;src.connect(g);g.connect(masterIn);
        g.gain.setValueAtTime(0,now);g.gain.setValueAtTime(0,when);g.gain.linearRampToValueAtTime(base,when+fade);
        gate.gain.cancelScheduledValues(now);gate.gain.setValueAtTime(1,now);gate.gain.setValueAtTime(1,when);gate.gain.linearRampToValueAtTime(0,when+fade);
        if(prepared.kind==='local'){
          g.gain.setValueAtTime(base,clipEnd-fade);g.gain.linearRampToValueAtTime(0,clipEnd);
          gate.gain.setValueAtTime(0,clipEnd-fade);gate.gain.linearRampToValueAtTime(1,clipEnd);
        }else gate.gain.setValueAtTime(1,clipEnd);
        src.start(when,offset);src.stop(clipEnd);
      }catch(e){try{src?.stop();src?.disconnect();g?.disconnect()}catch{}try{gate?.gain.cancelScheduledValues(now);gate?.gain.setValueAtTime(1,now)}catch{}return false}
    }
  }
  // Pour un repli autonome, aucun affichage si aucun échantillon ne peut jouer.
  if((prepared.kind==='local'||prepared.gm?.vocalLead)&&!src)return false;
  if(prepared.gm?.vocalLead){
    const first=prepared.gm.vocalLead.events.find(e=>e.kind==='scratch');
    sc.res.leadPlayed=!!first&&Math.max(now+.01,P.startedAt)<audibleStart+first.end;
  }
  const gm=prepared.gm,sourceTime=prepared.kind==='integrated'?t=>t-audibleStart:
    prepared.kind==='local'?t=>prepared.start+t-tG0:
    t=>grandMixSourceTime(sc.plan,sc,t,prepared.start,tG0);
  const slot={prepared,tG0,tG1,audibleStart,sourceTime,src,g,gate,gm,idx:S.cur,clipT0:prepared.clipT0,metrics:prepared.metrics,
    recovery:prepared.kind!=='joined',integrated:prepared.kind==='integrated'};
  slot.finish=()=>finishRestoredGrandMix(slot,prepared);
  if(src)src.onended=()=>{try{src.disconnect();g.disconnect()}catch{}if(prepared.kind==='local'||prepared.gm?.vocalLead)slot.finish()};
  GMS.sched=slot;GMS.note='';renderGm(true);return true;
}
function rememberGrandMixPlacement(mode){
  if(!mode)return;GMS.recentPlacements.push(mode);GMS.recentPlacements=GMS.recentPlacements.slice(-6);
}
function scheduleJoinedRecovery(r,sc,i){
  if(!r.ok||P.sched!==sc||!S.mix||!ctx||ctx.currentTime>=sc.tStart-.5)return false;
  const old=S.mix.res,sr=old.buffer.sampleRate,buffer=ctx.createBuffer(2,r.L.length,sr);
  buffer.copyToChannel(r.L,0);buffer.copyToChannel(r.R,1);
  let prefix=null;
  if(r.prefix){
    if(ctx.currentTime>=sc.tStart-r.prefix.duration-.15)return false;
    prefix=ctx.createBuffer(2,r.prefix.L.length,sr);prefix.copyToChannel(r.prefix.L,0);prefix.copyToChannel(r.prefix.R,1);
  }
  const plan={...old.plan,grandMixPlacement:r.gm.placement,verifier:{...old.plan.verifier,truePeakDb:r.metrics.truePeakDb},grandMixIntegrated:true};
  S.mix.res={...old,buffer,plan,upgrade:null};
  if(!scheduleMix()){S.mix.res=old;return false}
  old.upgrade=null;const clip=P.sched,gm=r.gm,t0=clip.tStart+r.offset,t1=clip.tSwap;
  gm.displayStart=grandMixSourceTime(plan,clip,t0,plan.clipStart??plan.exit.time,clip.tStart);
  gm.displayEnd=plan.exit.time+plan.Lo*(plan.aRate?.rA??1);
  if(gm.gestureEnd!=null){
    const source=t=>grandMixSourceTime(plan,clip,t0+t,plan.clipStart??plan.exit.time,clip.tStart);
    gm.gestureSourceStart=source(gm.gestureStart);gm.gestureSourceEnd=source(gm.gestureEnd);
  }
  const cueStart=clip.tStart-(r.prefix?.duration??0);
  const prepared={owner:cacheUid(),i,j:clip.j,kind:'integrated',gm,metrics:r.metrics,clipT0:cueStart-t0,buffer:prefix,gainApplied:true,
    start:P.startPos+cueStart-P.startedAt,audibleOffset:r.offset,endOffset:t1-clip.tStart};
  S.mix.res.grandMixPrepared=prepared;
  if(!restoreGrandMix(prepared,clip)){
    // Le clip AutoMix et son annonce intégrée restent programmés.
    if(t0<clip.tStart)gm.displayStart=plan.clipStart??plan.exit.time;
    const slot={tG0:clip.tStart,tG1:t1,audibleStart:Math.max(t0,clip.tStart),sourceTime:t=>t-t0,gm,idx:i,clipT0:Math.min(0,clip.tStart-t0),metrics:r.metrics,recovery:true,integrated:true,prepared};
    slot.finish=()=>finishRestoredGrandMix(slot,prepared);GMS.sched=slot;
  }
  GMS.note='';prepLog('GrandMix · '+(gm.remix?.label||FX_LABEL.djEntry(null,gm.djEntry))+' · 0 séparation cloud');renderGm(true);
  return true;
}
let ultraNote='',ultraGeneration=0;
let ultraReview=null;
const ultraNames=Object.freeze({
 juggle:'Beat juggling','false-drop':'Faux départ','half-time':'Demi-tempo','a-cappella':'A cappella',recall:'Rappel rythmique',
 'vocal-chop':'Découpe vocale',toneplay:'Réponse tonale','double-drop':'Double drop',
 scratch:'Scratch',spinback:'Retour disque',brake:'Frein',cut:'Cut',gater:'Cut rythmique',roll:'Roll',
 'filter-up':'Filtre montant','filter-down':'Filtre descendant',echo:'Écho'
});
const voiceOnlyMoves=['cut','scratch','roll','gater','vocal-chop','juggle','recall'];
const ultraTechniques=Object.freeze({
 scratch:{baby:'Baby scratch',chirp:'Chirp scratch',flare:'Flare scratch'},cut:{transformer:'Cut transformer','accent-cut':'Cut à contretemps'},
 juggle:{chase:'Beat chase'},'vocal-chop':{'word-echo':'Rappel de mot'},
 echo:{'echo-out':'Écho de sortie'},spinback:{spinback:'Spinback'}
});
const isUltraMove=t=>Object.hasOwn(ultraNames,t);
// A fallback can change the effect. Only name a technique belonging to the rendered family.
function ultraFxLabel(g){
  if(!g||g.applied===false||!isUltraMove(g.type))return '';
  const variants=ultraTechniques[g.type];
  return variants&&Object.hasOwn(variants,g.technique)?variants[g.technique]:ultraNames[g.type];
}
function ultraFxAt(plan,elapsed){
  if(plan.local)return '';
  return ultraFxLabel(plan.gestures?.find(g=>g.applied!==false&&elapsed>=g.start&&elapsed<g.end));
}
const ultraPatternName=id=>({contretemps:'Contretemps',reponse:'Réponse',roulement:'Roulement',
 espace:'Temps espacés',syncope:'Syncope',relance:'Relance'}[id]||id);
function ultraResultLabel(p){
  if(p.local)return 'Percussions locales · '+ultraPatternName(p.pattern);
  if(p.percussionOnly)return 'Batterie seule';
  if(p.adaptive&&p.instruments?.length)return p.instruments.map(role=>({drums:'Batterie',bass:'Basse',other:'Mélodie'})[role]).join(' · ');
  return ULTRA_STYLES[p.style];
}
const ultraStorage=uid=>'ultra-remix-v2-'+uid;
function ultraPrefs(){
  const owner=cacheUid();let saved={};
  if(owner)try{saved=JSON.parse(ls(ultraStorage(owner))||'{}')||{}}catch{}
  const style=Object.hasOwn(ULTRA_STYLES,saved.style)?saved.style:'auto';
  const recent=Array.isArray(saved.recent)?saved.recent.slice(-4):[];
  const patterns=Array.isArray(saved.patterns)?saved.patterns.slice(-3):[];
  const votes=learn.enabled&&Array.isArray(saved.votes)?saved.votes.filter(v=>v&&[1,-1].includes(v.value)).slice(-40):[];
  const ratings=Object.create(null),donors=Object.create(null);
  for(const v of votes){
    ratings[v.style]=(ratings[v.style]||0)+v.value;
    for(const k of Array.isArray(v.donors)?v.donors:[])donors[k]=(donors[k]||0)+v.value;
  }
  // The effects and the records have independent preferences. Only a
  // completed playback can write a vote. Vetoes also work without learning.
  const excluded=Array.isArray(saved.excluded)?saved.excluded.filter(isUltraMove):[];
  const memory=Array.isArray(saved.memory)?saved.memory.slice(-3).map(row=>
    Array.isArray(row)?row.filter(v=>typeof v==='string'&&v.length<96).slice(0,8):[]):[];
  const moveVotes=learn.enabled&&Array.isArray(saved.moveVotes)?saved.moveVotes.filter(v=>v&&isUltraMove(v.type)&&[1,-1].includes(v.value)).slice(-40):[];
  const moveRatings=Object.create(null);
  for(const v of moveVotes)moveRatings[v.type]=(moveRatings[v.type]||0)+v.value;
  return {style,recent,patterns,votes,ratings,donors,excluded,memory,moveVotes,moveRatings};
}
function writeUltraPrefs(changes){
  const owner=cacheUid();
  if(!owner||!ultraAdmin())return;
  // A new style can be chosen even when the learning switch is off.
  let saved={};try{saved=JSON.parse(ls(ultraStorage(owner))||'{}')||{}}catch{}
  ls(ultraStorage(owner),JSON.stringify({...saved,...changes}));
}
function setUltraExclusion(type,blocked){
  if(!ultraAdmin()||!cacheUid()||!isUltraMove(type))return;
  const ids=new Set(ultraPrefs().excluded);
  if(blocked)ids.add(type);else ids.delete(type);
  writeUltraPrefs({excluded:[...ids]});
  syncUltraPanel();
  status('Réglage enregistré pour la prochaine transition');
}
function syncUltraPanel(){
  const owner=cacheUid(),visible=ultraAdmin()&&!!owner;
  $('ultraPanel').hidden=!visible;
  if(!visible||ultraReview?.owner!==owner||!learn.enabled)ultraReview=null;
  $('ultraVote').hidden=!ultraReview;
  const target=$('ultraTarget');
  if(!visible){
    $('ultraExpert').open=false;
    target.replaceChildren?.();$('ultraVoteLabel').textContent='';
    return;
  }
  const prefs=ultraPrefs();
  $('ultraStyle').value=prefs.style;
  $('ultraChoice').textContent=ULTRA_STYLES[prefs.style]||'Surprise automatique';
  const list=$('ultraEffects');
  if(!list.childElementCount&&document.createElement){
    for(const [id,title] of Object.entries(ultraNames)){
      if(voiceOnlyMoves.includes(id))continue;
      const row=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';check.value=id;
      row.append(check,document.createTextNode(title));list.append(row);
    }
  }
  for(const check of list.querySelectorAll?.('input')||[])check.checked=prefs.excluded.includes(check.value);
  $('ultraVoteLabel').textContent=ultraReview?.label||'';
  if(target.replaceChildren){
    const choices=ultraReview?.moves||[];
    const key=JSON.stringify(choices.map(id=>[id,ultraReview.labels[id]]));
    if(!target.length||target.dataset.moves!==key){
      target.replaceChildren(new Option('Ensemble du passage',''));
      for(const type of choices)target.add(new Option(ultraReview.labels[type],type));
      target.dataset.moves=key;
    }
  }
  $('ultraNever').hidden=!ultraReview?.moves.includes(target.value)||prefs.excluded.includes(target.value);
}
function finishUltra(slot){
  if(!ultraOn()||slot.owner!==cacheUid()||!ultraAdmin())return;
  const p=slot.plan,prefs=ultraPrefs();
  if(p.local)writeUltraPrefs({patterns:[...prefs.patterns,p.pattern].slice(-3)});
  else writeUltraPrefs({recent:[...prefs.recent,p.style].slice(-4),memory:[...prefs.memory,p.signatures||[]].slice(-3)});
  // Keep the existing family IDs for votes and exclusions, even for named variants.
  const labels=Object.create(null);
  if(!p.local)for(const g of p.gestures||[]){
    const title=ultraFxLabel(g);
    if(title)labels[g.type]=title;
  }
  const moves=Object.keys(labels);
  ultraReview=learn.enabled?{owner:slot.owner,label:ultraResultLabel(p),style:p.local?p.pattern:p.percussionOnly?'rhythm':p.style,donors:p.donors.map(d=>d.key),moves,labels}:null;
  syncUltraPanel();
  $('ultraTarget').value='';
  $('ultraNever').hidden=true;
}
function rateUltra(value){
  if(!ultraReview||!learn.enabled||!ultraAdmin()||ultraReview.owner!==cacheUid()||![1,-1,'never'].includes(value))return;
  const {style,donors,moves}=ultraReview,target=$('ultraTarget').value;
  if(target){
    if(!moves.includes(target))return;
    if(value==='never')setUltraExclusion(target,true);
    else writeUltraPrefs({moveVotes:[...ultraPrefs().moveVotes,{type:target,value}].slice(-40)});
    ultraReview.moves=moves.filter(t=>t!==target);
    $('ultraTarget').value='';
  }else{
    if(value==='never')return;
    writeUltraPrefs({votes:[...ultraPrefs().votes,{style,donors,value}].slice(-40)});
    ultraReview=null;
  }
  syncUltraPanel();status('Avis enregistré');
}
function ultraParts(p,b,t){
  if(!b?.roles?.length)return 'A original';
  const name=key=>p.donors.find(d=>d.key===key)?.name||'A';
  return ['drums','bass','other'].map((role,i)=>{
    const source=role==='drums'?b.donor:b.layer?.donor??b.donor;
    const active=b.roles.includes(role)&&(role!=='other'||!b.replies||b.replies.some(r=>t>=r.start&&t<r.end));
    const label=['Batterie','Basse','Mélodie'][i];
    return (globalThis.OndesLanguage?.text(label)||label)+' — '+(active?name(source):'A');
  }).join(' · ');
}
function ultraInfo(note){ultraNote=note;const el=$('ultraStatus');if(el)el.textContent=note;}
function ultraInside(){const u=P.ultra;return !!(u&&ctx&&ctx.currentTime>=u.t0&&ctx.currentTime<u.t1)}
function ultraKill(){
  const u=P.ultra;if(!u)return;P.ultra=null;const t=ctx.currentTime;
  // Gate A is independent of the gain automation of the preloaded AutoMix.
  const playing=t>=u.t0&&t<u.t1;
  try{const a=u.gate.gain.value;u.gate.gain.cancelScheduledValues(t);u.gate.gain.setValueAtTime(playing?a:1,t);if(playing)u.gate.gain.linearRampToValueAtTime(1,t+.02)}catch{}
  try{u.src.onended=()=>{try{u.src.disconnect();u.g.disconnect()}catch{}};if(playing){const a=u.g.gain.value;u.g.gain.cancelScheduledValues(t);u.g.gain.setValueAtTime(a,t);u.g.gain.linearRampToValueAtTime(0,t+.02);u.src.stop(t+.025)}else{u.src.stop();u.src.disconnect();u.g.disconnect()}}catch{}
}
function scheduleUltra(r,sc){
  if(!ultraOn()||!r.ok||P.sched!==sc||P.ultra||!P.gateA||!ctx)return false;
  const p=r.plan,sr=ctx.sampleRate,n=r.buffer?.length??r.L.length,t0=grid(P.startedAt+p.start-P.startPos),t1=grid(t0+n/sr),now=ctx.currentTime;
  const boundary=sc.kind==='mix'?sc.tStart:sc.tSwap;
  if(t0<now+.2||t1>boundary-ULTRA.margin+.001||Math.abs(p.resume-p.start-n/sr)>1/sr)return false;
  const gate=P.gateA,fade=.06;let src,g;
  try{
    const buffer=r.buffer||ctx.createBuffer(2,n,sr);if(!r.buffer){buffer.copyToChannel(r.L,0);buffer.copyToChannel(r.R,1)}
    src=ctx.createBufferSource();g=ctx.createGain();src.buffer=buffer;src.connect(g);g.connect(masterIn);
    g.gain.setValueAtTime(0,now);g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(1,t0+fade);
    g.gain.setValueAtTime(1,t1-fade);g.gain.linearRampToValueAtTime(0,t1);
    // Allocation and the two PCM copies can consume the scheduling lead.
    // A past start would play sample zero late while A keeps advancing.
    const lead=t0-ctx.currentTime;
    if(lead<.05){
      src.disconnect();g.disconnect();
      diagnostic('ultra-late',{leadMs:Math.round(lead*1000),local:!!p.local});return false;
    }
    src.start(t0);src.stop(t1);
    gate.gain.cancelScheduledValues(now);gate.gain.setValueAtTime(1,now);gate.gain.setValueAtTime(1,t0);
    gate.gain.linearRampToValueAtTime(0,t0+fade);gate.gain.setValueAtTime(0,t1-fade);gate.gain.linearRampToValueAtTime(1,t1);
  }catch(e){try{src?.stop();src?.disconnect();g?.disconnect()}catch{}try{gate.gain.cancelScheduledValues(now);gate.gain.setValueAtTime(1,now)}catch{}return false}
  const slot={src,g,gate,t0,t1,owner:cacheUid(),plan:p,metrics:r.metrics,gestureLabelAt:elapsed=>ultraFxAt(p,elapsed)};
  P.ultra=slot;
  src.onended=()=>{try{src.disconnect();g.disconnect()}catch{}if(P.ultra!==slot)return;P.ultra=null;
    if(p.local)GMS.recentUltraProfiles.push(p.pattern);
    else GMS.recentUltraProfiles.push(...p.gestures.filter(g=>ultraFxLabel(g)).map(g=>g.type));
    GMS.recentUltraProfiles=GMS.recentUltraProfiles.slice(-6);
    GMS.recentUltraDonors.push(...p.donors.map(d=>d.key));GMS.recentUltraDonors=GMS.recentUltraDonors.slice(-6);saveDiversity();
    finishUltra(slot);
    ultraInfo('UltraMix terminé · retour à A · AutoMix conservé')};
  return true;
}
// UltraMix ne dispose pas de la voix de B. Garder les préférences enregistrées intactes.
function ultraPlaybackPrefs(){
  const prefs=ultraPrefs();
  return {...prefs,excluded:[...new Set([...(prefs.excluded||[]),...voiceOnlyMoves])]};
}
async function calculateUltra(i,j,gen,signal,worker,position,exitLimit){
  if(!ultraOn())throw Error('UltraMix réservé à l’administration');
  const tr=S.tracks[i],next=S.tracks[j],g=++ultraGeneration,owner=cacheUid(),sc=P.sched;
  const cancelled=()=>gen!==P.gen||signal.aborted||g!==ultraGeneration||!ultraOn()||!owner||cacheUid()!==owner||P.sched!==sc;
  const a=await getBuffer(i);if(cancelled())throw Error('UltraMix remplacé');
  const key=gmTrackKey,kind=cloudQual();
  // Only metadata for B. Candidate decoding is lazy and never retains a full
  // extra decoded title; the library order and AutoMix pair are not modified.
  const candidates=S.tracks.filter(t=>t!==tr&&t!==next&&t.status==='ok').map(t=>({key:key(t),name:t.name,noMix:t.noMix,analysis:t.analysis,
    load:()=>getBuffer(S.tracks.indexOf(t)),release:()=>{if(!cancelled()&&t!==S.tracks[S.cur]&&t!==S.tracks[S.nextIdx])t.buffer=null},gain:()=>normGain(t.analysis)}));
  return buildUltraMix({engine:worker,A:{key:key(tr),analysis:tr.analysis,wordCues:tr.wordCues,buffer:a,noMix:tr.noMix},B:{key:key(next),noMix:next.noMix},candidates,
    separate:advancedSepFor('UltraMix',cancelled,signal,kind),earliest:Math.max(position()+5,P.startPos+ULTRA.minListen),exitLimit,position,
    recent:GMS.recentUltraProfiles,recentDonors:GMS.recentUltraDonors,prefs:ultraPlaybackPrefs(),gainA:P.baseGain??normGain(tr.analysis),
    cancelled,chroma:GMS.chroma,loadChroma,saveChroma,log:note=>{if(!cancelled()){ultraInfo(note);prepLog(note)}}});
}
// A+C only. A transient kit, no cloud, no GrandMix announcement, no B PCM.
async function localUltra(i,j,worker,exitLimit,cancelled){
  const a=S.tracks[i],b=S.tracks[j],key=gmTrackKey;
  if(!a?.buffer||!b||a.noMix||b.noMix||key(a)===key(b))return null;
  const prefs=ultraPlaybackPrefs(),bpm=t=>t.analysis?.grid?.beatBPM;
  const rank=t=>{
    const log=Math.log2(bpm(t)/bpm(a));
    const gap=Number.isFinite(log)?Math.abs(log-Math.round(log)):.5;
    return gap+Number(GMS.recentUltraDonors.includes(key(t)))-.05*Math.tanh(prefs.donors[key(t)]||0);
  };
  const tracks=S.tracks.filter(t=>t.status==='ok'&&!t.noMix&&t.analysis&&key(t)!==key(a)&&key(t)!==key(b)).sort((x,y)=>rank(x)-rank(y));
  return buildLocalUltra({A:{key:key(a),analysis:a.analysis,buffer:a.buffer},B:{key:key(b)},engine:worker,
    candidates:tracks.map(t=>({key:key(t),name:t.name,analysis:t.analysis,load:()=>getBuffer(S.tracks.indexOf(t)),
      release:()=>{if(!cancelled()&&t!==S.tracks[S.cur]&&t!==S.tracks[S.nextIdx])t.buffer=null}})),
    earliest:P.startPos+ULTRA.minListen,exitLimit,position:curPos,cancelled,gainA:P.baseGain??normGain(a.analysis),prefs});
}
async function prepareUltraMix(gen,signal,worker,localOnly=false){
  const sc=P.sched,i=S.cur,j=sc?.j,owner=cacheUid();
  if(!ultraOn()||!sc||!ready(j)||!mixAllowed(i,j))return;
  // No valid AutoMix: UltraMix must not replace the scheduled gapless fallback.
  if(sc.kind!=='mix'){ultraInfo('UltraMix non retenu · AutoMix non validé · lecture native conservée');return}
  const exitLimit=P.startPos+sc.tStart-P.startedAt;
  const invalid=()=>gen!==P.gen||signal.aborted||P.sched!==sc||!ultraOn()||cacheUid()!==owner||!!P.ultra;
  const rescue=async why=>{
    if(invalid())return;
    const r=await localUltra(i,j,worker,exitLimit,invalid);
    if(invalid())return;
    if(r?.ok&&scheduleUltra(r,sc)){
      ultraInfo('UltraMix local · '+ultraResultLabel(r.plan)+' · '+time(r.plan.T)+' · '+why);
      renderAll();return;
    }
    ultraInfo('AutoMix prêt · UltraMix sans passage exploitable · '+why);
  };
  if(localOnly||!cloudUrl())return rescue('mode local');
  ultraInfo('UltraMix · préparation du réarrangement…');
  try{
    const r=await calculateUltra(i,j,gen,signal,worker,curPos,exitLimit);
    if(gen!==P.gen||signal.aborted||P.sched!==sc||!ultraOn()||cacheUid()!==owner)return;
    if(!r.ok){const why=String(r.why||'préparation impossible');diagnostic('ultra-refused',{message:why.slice(0,160)});return rescue(why.split('\n')[0].slice(0,90))}
    if(!scheduleUltra(r,sc))return rescue('préparation tardive');
    // No spoilers. Show the technique at its audible instant, then in the review.
    ultraInfo('UltraMix prêt · '+Math.round(r.plan.verifiedSec??r.plan.T)+' s · '+(r.plan.percussionOnly?'Batterie seule · ':'')+'début '+time(r.plan.start)+' · retour à A '+time(r.plan.resume));
    const checks=r.metrics.phase.flatMap(x=>[x.alignment,x.layer?.alignment]).filter(Boolean);
    if(checks.length){
      const maxMs=Math.round(Math.max(...checks.map(x=>x.maxMs)));
      const measured=checks.reduce((n,x)=>n+x.measured,0);
      const over20ms=checks.reduce((n,x)=>n+x.over20ms,0);
      diagnostic('ultra-clock',{measured,over20ms,maxMs});
      prepLog('UltraMix · '+measured+' attaques mesurées avant effets · écart maximal '+maxMs+' ms · '+over20ms+' au-delà de 20 ms');
    }
    prepLog('UltraMix · '+r.metrics.cloudCalls+' fenêtres · '+Math.round(r.metrics.requestSec)+' s traitées · AutoMix intact');renderAll();
  }catch(e){return rescue(String(e.message||e).slice(0,100))}
}
async function prepareGrandMix(why,signal,worker,{localOnly=false}={}){
  if(!gmOn()||S.cur<0||!P.srcA||!ctx||!P.gateA)return;
  const gen=++GMS.gen,pgen=P.gen,i=S.cur,tr=S.tracks[i];if(!tr?.analysis||!tr.buffer)return;
  const owner=cacheUid(),cancelled=()=>signal.aborted||gen!==GMS.gen||pgen!==P.gen||S.cur!==i||!gmOn()||!owner||cacheUid()!==owner;
  let sc=P.sched;const join=sc?.kind==='mix'&&sc.plan;
  if(!sc||!S.tracks[sc.j]?.analysis){GMS.note='Aucun titre suivant disponible';renderGm(true);return}
  if(tr.noMix||S.tracks[sc.j].noMix){GMS.note='Annonce désactivée pour ce titre (lecture originale choisie)';renderGm(true);return}
  const boundary=P.startPos+(sc.kind==='mix'?sc.tStart:sc.tSwap)-P.startedAt;
  const keyOf=gmTrackKey;
  const cands=S.tracks.map((t,k)=>({t,k})).filter(({t,k})=>k!==i&&k===sc.j&&t.status==='ok'&&t.analysis).map(({t,k})=>({key:keyOf(t),idx:k,name:t.name,analysis:join?grandMixGrid(t.analysis,sc.plan.entry.time,sc.plan):t.analysis,isNext:k===sc.j,
    load:()=>{if(cancelled())throw new Error('GrandMix remplacé');return getBuffer(k)},release:()=>{if(S.tracks[k]===t&&k!==S.cur&&k!==S.nextIdx&&k!==P.sched?.j)t.buffer=null}}));
  GMS.note='Préparation du passage remixé…';renderGm(true);
  const history=mixHistory();
  let reserve=null,recoveryWhy='';
  if(join&&sc.plan.spectralSweep)sc.plan.grandMixPlacement=joinedRecoveryPlacement(sc.plan,GMS.recentPlacements).mode;
  // Toujours préparer le filet musical AVANT de lancer une séparation cloud.
  // Une panne, un délai ou un verdict IA ne font plus disparaître l'annonce.
  {
    try{
      if(join&&sc.plan.spectralSweep){
        try{const trB=S.tracks[sc.j],r=await buildJoinedGrandMixRecovery({engine:worker,recentVariants:GMS.recentVariants,...history,base:S.mix.res,A:{analysis:tr.analysis,buffer:tr.buffer},B:{key:keyOf(trB),idx:sc.j,name:trB.name,analysis:trB.analysis,buffer:await getBuffer(sc.j)},recent:GMS.recentPlacements,earliest:curPos()+3,cancelled});
        if(cancelled()||P.sched!==sc)return;
        if(r.ok&&scheduleJoinedRecovery(r,sc,i)){sc=P.sched;reserve=GMS.sched}
        else recoveryWhy=r.why||'annonce intégrée prête trop tard';
        }catch(e){if(cancelled()||P.sched!==sc)return;recoveryWhy=String(e.message||e);diagnostic('gm-integrated-error',{message:recoveryWhy.slice(0,120)})}
      }
      if(!reserve){
        const r=await buildGrandMixRecovery({engine:worker,...history,incomingPlan:sc.plan||{vocalOnly:true},A:{key:keyOf(tr),analysis:tr.analysis,buffer:tr.buffer},cands,incomingKey:keyOf(S.tracks[sc.j]),
          entry:join?sc.plan.entry.time:sc.resume,earliest:curPos(),boundary,position:curPos,playbackGain:P.baseGain??1,cancelled});
        if(cancelled()||P.sched!==sc)return;
        if(r.ok&&scheduleGrandMixRecovery(r,sc,i))reserve=GMS.sched;
        else recoveryWhy=r.why||'annonce prête trop tard';
      }
    }catch(e){if(cancelled())return;recoveryWhy=String(e.message||e);diagnostic('gm-recovery-error',{message:recoveryWhy.slice(0,120)})}
  }
  const keep=reason=>{if(reserve){prepLog('GrandMix · annonce locale conservée : '+reason);diagnostic('gm-recovery-kept',{reason:String(reason).slice(0,160)});renderGm(true);return}
    const detail=reason==='préparation locale'?(recoveryWhy||reason):[reason,recoveryWhy].filter(Boolean).join(' · ');
    GMS.note=(join?'AutoMix conservé · ':'Lecture originale · ')+detail;renderGm(true)};
  if(localOnly||!join||sc.plan.continuity||sc.plan.policy?.grandMix===false||!cloudUrl()||!tr.analysis.grid?.beatBPM){
    keep('préparation locale');return;
  }
  const handoff=grandMixHandoffEnd(sc.plan);
  const limit=Math.min(tr.duration,handoff+4*60/tr.analysis.grid.beatBPM+1.25);
  const quality=cloudQual(),at=curPos(),maxBars=8;
  const reserveDeadline=reserve?P.startPos+reserve.tG0-P.startedAt:Infinity;
  // Ne pas demander une séparation qui arriverait après le début du repli.
  if(reserve&&at+gmEstimateSec(quality,Math.min(16,Math.max(4,handoff-sc.plan.exit.time)))+2>=reserveDeadline){keep('délai de calcul cloud insuffisant');return}
  diagnostic('gm-start',{availableSec:Math.max(0,Math.round(limit-at)),quality});
  prepLog('GrandMix · préparation avancée ('+(why||'titre en cours')+')');
  const common={engine:worker,...history,maxBars,allowShort:true,rhythmPriority:true,recoverVariants:true,beforeRequired:true,deadline:reserveDeadline,recentVariants:GMS.recentVariants,recentCombinations:GMS.recentCombinations,recentPatterns:GMS.recentVocalCuts,originalGrid:tr.analysis.grid,donorBias:(c,role)=>gmDonorBias(tr,c,role),incomingMelodyOnly:false,preferMelody:melodyPreviewOn(),localReserveReady:!!reserve,A:{key:keyOf(tr),name:tr.name,analysis:grandMixGrid(tr.analysis,sc.plan.exit.time,sc.plan),buffer:tr.buffer},cands, separate:advancedSepFor('GrandMix',cancelled,signal,quality),
    estimateSec:(_nb,sec)=>gmEstimateSec(quality,sec),position:curPos,loadChroma,saveChroma,seed:(Date.now()&0xffff)^(i*7919),chroma:GMS.chroma,log:t=>prepLog(t),cancelled};
  let res;
  try{
    res=await buildGrandMix({...common,incomingKey:S.tracks[sc.j]?keyOf(S.tracks[sc.j]):null,
      incomingPlan:sc.plan,earliest:at+2,limit,handoff});
  }catch(e){if(cancelled())return;console.warn(e);keep(String(e.message||e).slice(0,160));return}
  if(cancelled()||P.sched!==sc)return;
  if(reserve&&ctx.currentTime>=reserve.tG0-.5){keep('version avancée prête trop tard');return}
  if(res.metrics)gmRecordTiming(quality,res.metrics.durationSec,res.metrics.ms,!!res.metrics.partial);
  // Ne pas remplacer un geste local déjà validé par la répétition du
  // dernier geste lorsque la séparation ne laisse qu'une seule possibilité.
  if(res.ok&&reserve?.gm){
    const previous=history.recentEntries.at(-1),local=entryFamily(reserve.gm);
    if(previous&&local&&local!==previous&&entryFamily(res.gm)===previous){
      keep('autre geste déjà prêt');return;
    }
  }
  const bsr=tr.buffer.sampleRate;
  let joinedMode=!!(join&&res.joined),installed=false;
  // Le raccord validé reste intact tant que le nouveau rendu n'est pas prêt.
  if(res.ok&&joinedMode){
    const p=sc.plan,trackB=S.tracks[sc.j],old=S.mix?.res;
    // A reste continu si les gestes sont réservés à la voix isolée.
    const ownEntry=p.vocalOnly||res.gm.remix||res.gm.djEntry;
    const extra=ownEntry?0:Math.max(0,Math.min(Math.round(2.5*bsr),res.a0,Math.floor(res.a0-(curPos()+3)*bsr)));
    if(extra){const at=res.a0-extra,L=new Float32Array(extra+res.n),R=new Float32Array(extra+res.n);L.set(tr.buffer.getChannelData(0).subarray(at,res.a0));R.set(tr.buffer.getChannelData(Math.min(1,tr.buffer.numberOfChannels-1)).subarray(at,res.a0));L.set(res.L,extra);R.set(res.R,extra);Object.assign(res,{a0:at,n:L.length,L,R,clipT0:res.clipT0-extra/bsr})}
    const skip=res.a0/bsr,cueEnd=Math.max(0,res.gm.w0-skip),cueBeats=(tr.analysis.grid?.beats||[]).filter(t=>t>=skip&&t<res.gm.w0).map(t=>t-skip);
    const cueCuts=ownEntry?[]:applyGrandMixCueCuts(res.L,res.R,bsr,{end:cueEnd,beat:res.gm.beat,beatTimes:cueBeats,pattern:res.gm.pattern});
    res.gm.cuts=[...cueCuts.map(c=>({...c,t0:c.t0-cueEnd,t1:c.t1-cueEnd})),...(res.gm.cuts||[])];
    const t0=grid(P.startedAt+(skip-P.startPos));
    if(trackB?.buffer&&old&&P.sched===sc&&res.gm.w0<p.exit.time-.05&&res.gm.w1>=handoff-0.01&&t0<=sc.tStart+.025&&t0>=ctx.currentTime+1&&(!reserve||ctx.currentTime<reserve.tG0-.5)){
      try{
        const length=Math.min(tr.buffer.length-res.a0,Math.max(res.n,Math.ceil((handoff-skip+p.T*1.6+4)*bsr)));
        const a=ctx.createBuffer(2,length,bsr);
        for(let ch=0;ch<2;ch++){
          const target=a.getChannelData(ch);
          target.set(tr.buffer.getChannelData(Math.min(ch,tr.buffer.numberOfChannels-1)).subarray(res.a0,res.a0+length));
          target.set((ch?res.R:res.L).subarray(0,length));
        }
        const local={...p,exit:{...p.exit,time:p.exit.time-skip},clipStart:p.clipStart==null?null:p.clipStart-skip};
        // Un ancien plan AutoMix peut contenir sa propre entrée. Seul le
        // nouveau clip la neutralise, le repli demeure disponible tel quel.
        if(res.gm.remix){
          delete local.grandMixIntegrated;
          local.djEntry=null;
          local.effects=(p.effects||[]).filter(e=>e.type!=='djEntry');
          local.explanation=['GrandMix · '+res.gm.remix.label,...(p.explanation||[]).slice(1)];
        }
        const render=()=>buildTransition(ctx,worker,{analysis:tr.analysis,buffer:a},{analysis:trackB.analysis,buffer:trackB.buffer},local,
          {requireMeasuredAlign:true,lockClock:true,check:()=>{if(cancelled()||P.sched!==sc)throw Error('Raccord remplacé')}});
        let rendered=await render();
        if(!res.gm.remix&&!res.gm.vocalRelay&&!rendered.plan.verifier.passed&&!cancelled()&&P.sched===sc&&t0-ctx.currentTime>4){
          // Refaire uniquement le rendu local, sans nouvel appel cloud. Conserver
          // le même tempo, le même point de reprise et les mêmes contrôles.
          for(let ch=0;ch<2;ch++){
            const data=a.getChannelData(ch),original=tr.buffer.getChannelData(Math.min(ch,tr.buffer.numberOfChannels-1));
            const part=ch?res.R:res.L;
            for(let k=0;k<Math.min(length,part.length);k++)data[k]=original[res.a0+k]+.6*(part[k]-original[res.a0+k]);
          }
          rendered=await render();
          if(rendered.plan.verifier.passed){
            for(let ch=0;ch<2;ch++){const part=ch?res.R:res.L;part.set(a.getChannelData(ch).subarray(0,part.length))}
            res.gm.amount=.6;
          }
        }
        if(cancelled()||P.sched!==sc||S.mix?.res!==old)return;
        if(rendered.plan.verifier.passed&&t0>=ctx.currentTime+1&&(!reserve||ctx.currentTime<reserve.tG0-.5)){
          // Même horloge de reprise pour B. Une technique séparée remplace
          // toute l'annonce de secours, y compris ses extraits sur la fin.
          if(res.gm.remix||old.plan.grandMixIntegrated){
            if(old.buffer.length!==rendered.buffer.length||!(Math.abs(old.resume-rendered.resume)<1/bsr+.00001)){
              keep('point de reprise différent');return;
            }
            const peak=await measureTrackPeak(rendered.buffer);
            if(cancelled()||P.sched!==sc||S.mix?.res!==old||t0<ctx.currentTime+1||(reserve&&ctx.currentTime>=reserve.tG0-.5))return;
            if(!Number.isFinite(peak)||peak>PEAK_CEILING*10**(.05/20)){keep('annonce locale conservée : crête du raccord avancé');return}
            rendered.plan.verifier.truePeakDb=20*Math.log10(Math.max(peak,1e-9));
          }else if(reserve?.integrated){keep('annonce locale complète conservée');return}
          Object.assign(rendered.plan,{exit:p.exit,clipStart:p.clipStart,grandMixJoined:true,grandMixPlacement:'before'});
          S.mix.res=rendered;
          if(scheduleMix()){installed=true;old.upgrade=null;if(reserve&&GMS.sched===reserve)gmKill(false)}else S.mix.res=old;
        }
      }catch(e){if(cancelled()||P.sched!==sc)return;console.warn('Raccord GrandMix',e)}
    }
  }
  if(!installed&&res.ok){keep('version avancée non raccordée');return}
  if(!res.ok){keep(res.why||'passage avancé indisponible');return}
  const tG0=grid(P.startedAt+(res.a0/bsr-P.startPos));
  const tG1=P.sched.tStart;
  if(tG0<ctx.currentTime+0.5){GMS.note='GrandMix prêt trop tard pour ce titre';renderGm(true);return}
  let src=null,g=null,gate=null;
  if(tG1>tG0+.06){
    const buf=ctx.createBuffer(2,res.n,bsr);buf.copyToChannel(res.L,0);buf.copyToChannel(res.R,1);
    src=ctx.createBufferSource();g=ctx.createGain();gate=P.gateA;const base=P.baseGain??1;
    src.buffer=buf;src.connect(g);g.connect(masterIn);
    g.gain.setValueAtTime(0,ctx.currentTime);g.gain.setValueAtTime(0,tG0+.01);g.gain.linearRampToValueAtTime(base,Math.min(tG1,tG0+.11));
    gate.gain.cancelScheduledValues(ctx.currentTime);gate.gain.setValueAtTime(1,ctx.currentTime);
    gate.gain.setValueAtTime(1,tG0+.01);gate.gain.linearRampToValueAtTime(0,Math.min(tG1,tG0+.11));gate.gain.setValueAtTime(1,tG1);
  }
  const gmOwner=learningUid(),gmRoles={};
  if(gmOwner&&tr.hash)for(const d of res.gm.donors||[]){
    const donor=S.tracks[d.idx];if(!donor?.hash||donor.hash===tr.hash)continue;
    const c=pairContext(tr.analysis,donor.analysis),key=c.mode+'|'+c.harm;
    for(const role of d.roles||[]){const name=role==='other'?'melody':role;
      if(['melody','drums','bass'].includes(name))gmRoles[name]={ctx:key,pair:tr.hash+':'+donor.hash,voted:false};}
  }
  const clip=P.sched,plan=clip.plan,skipStart=res.a0/bsr;
  const sourceTime=t=>grandMixSourceTime(plan,clip,t,skipStart,tG0);
  const audioTime=source=>grandMixAudioTime(plan,clip,source,skipStart,tG0);
  const audibleStart=audioTime(res.gm.w0);
  const audibleEnd=audioTime(res.gm.w0+res.gm.melodyRelease.t+res.gm.melodyRelease.duration);
  if(src){src.start(tG0);src.stop(tG1);src.onended=()=>{try{src.disconnect();g.disconnect()}catch{}};}
  const slot={tG0,tG1:audibleEnd,audibleStart,sourceTime,src,g,gate,gm:res.gm,clipT0:res.clipT0,idx:i,metrics:res.metrics};
  const prepared=retainGrandMix(slot,clip,'joined',{gmOwner,gmRoles});
  slot.finish=()=>finishRestoredGrandMix(slot,prepared);
  GMS.sched=slot;GMS.note='';
  const M=res.metrics;prepLog('GrandMix · '+(res.gm.remix?res.gm.remix.label+' · ':'')+'programmé à '+time(res.gm.w0)+' : '+res.gm.nb+' mesures · '+M.sepCalls+' séparations · '+Math.round(M.ms/1000)+' s de préparation · niveau '+M.medianDevDb+' dB (bosse max '+M.bumpDb+') · limiteur '+M.limitDb+' dB');
  renderGm(true);
}
const GM_COL={voice:'#8dd8ff',original:'#97ac9e',mel:'#6ee7b7',full:'#f472b6',grv:'#f5c26b'};
const gmKind=s=>s.src.vocals===0?'voice':s.src.other==='A'&&s.src.drums==='A'?'original':s.src.other!=='A'&&s.src.drums==='A'?'mel':s.src.other!=='A'?'full':'grv';
let gmBuilt=null;
function renderGm(force=false){
  const el=$('gmPanel');if(!el)return;
  const g=GMS.sched&&GMS.sched.idx===S.cur?GMS.sched:null;
  if(!gmOn()){if(!el.hidden){el.hidden=true;gmBuilt=null}return}
  if(!g){if(!GMS.note){el.hidden=true;gmBuilt=null;return}
    if(gmBuilt===GMS.note&&!force)return;gmBuilt=GMS.note;el.hidden=false;el.replaceChildren();
    const h=document.createElement('div');h.className='gm-head';h.innerHTML='<b>GrandMix</b>';const p=document.createElement('div');p.className='gm-note';p.textContent=GMS.note;el.append(h,p);return}
  if(gmBuilt===g&&!force)return;gmBuilt=g;el.hidden=false;el.replaceChildren();
  const gm=g.gm,nm=d=>esc((gm.donors[d]?.name||'?').replace(/\.(mp3|flac|wav|m4a|aac)$/i,''));
  const h=document.createElement('div');h.className='gm-head';
  const label=gm.remix?gm.remix.label:gm.vocalLead?uiPhrase('Cuts · Boucle · Scratch'):gm.localPerformance?FX_LABEL.djEntry(null,gm.djEntry):gm.vocalRelay?'relais vocal':'';
  const from=gm.gestureSourceStart??gm.displayStart??gm.w0,to=gm.gestureSourceEnd??gm.displayEnd??gm.w1;
  const length=gm.localPerformance||gm.localDrums?
    ((gm.vocalLead?gm.beatT.length:gm.djEntry?.beatTimes?.length)-1||gm.remix.beats||Math.round((gm.remix.end-gm.remix.start)/gm.beat))+' temps':
    gm.nb?gm.nb+' mesures':g.metrics.events+' attaques';
  h.innerHTML='<b>GrandMix'+(label?' · '+esc(label):'')+'</b><span>'+time(from)+' → '+time(to)+' · '+length+'</span>';
  const strip=document.createElement('div');strip.className='gm-strip';
  for(const s of gm.stages){
    const duration=Math.min(s.t1,gm.gestureEnd??gm.T)-Math.max(s.t0,gm.gestureStart??0);
    if(duration<=0)continue;
    const d=document.createElement('span');d.style.flexGrow=String(duration);d.style.background=GM_COL[gmKind(s)];strip.append(d);
  }
  const cur=document.createElement('i');cur.id='gmCursor';strip.append(cur);
  const sc=document.createElement('div');sc.id='gmScene';sc.className='gm-scene';
  if(gm.localPerformance){
    const who=document.createElement('div');who.className='gm-note';
    who.innerHTML='<b>Platine B</b> · '+nm(0);
    el.append(h,strip,sc,who);gmLive();return;
  }
  const rows=document.createElement('div');rows.className='gm-rows';
  for(const [k,lab] of [['vocals','Voix'],['other','Mélodies'],['drums','Batterie'],['bass','Basse']]){
    const r=document.createElement('div');r.className='gm-row';r.style.setProperty('--c',STEM_COL[k]);
    r.innerHTML='<span>'+lab+'</span><span id="gmSrc_'+k+'" class="gm-src"></span><span class="sm-bar"><i id="gmBar_'+k+'"></i></span>';rows.append(r)}
  const who=document.createElement('div');who.className='gm-note';
  who.innerHTML=gm.donors.map((d,i)=>{const r=[];if(gm.stages.some(s=>s.src.other===i))r.push('mélodies');if(gm.stages.some(s=>s.src.drums===i))r.push(gm.localDrums?'batterie estimée localement':gm.variant==='percussion'?'percussions':'batterie');if(gm.stages.some(s=>s.src.bass===i))r.push('basse');
    return '<b>'+nm(i)+'</b> : '+r.join(' + ')+(d.shift&&Math.abs(d.shift)>=0.5?' (transposé de '+(d.shift>0?'+':'')+Math.round(d.shift)+' demi-ton'+(Math.abs(Math.round(d.shift))>1?'s':'')+')':'')}).join(' · ');
  el.append(h,strip,sc,rows,who);gmLive();
}
function gmLive(){
  const g=GMS.sched;if(!g||g.idx!==S.cur||!ctx||$('gmPanel').hidden)return;
  if(ctx.currentTime>=g.tG1){g.finish();return}
  const gm=g.gm,t=g.sourceTime(ctx.currentTime)-gm.w0,nm=d=>(gm.donors[d]?.name||'?').replace(/\.(mp3|flac|wav|m4a|aac)$/i,'');
  const start=gm.gestureStart??0,duration=(gm.gestureEnd??gm.T)-start;
  const cs=$('gmCursor');if(cs)cs.style.left=(100*clamp((t-start)/duration,0,1)).toFixed(1)+'%';
  const scn=$('gmScene');if(scn)scn.textContent=t<start?(gm.cuts?.some(c=>c.kind==='announcement'&&t>=c.t0&&t<c.t1)?'Cuts rythmiques · annonce de GrandMix':'Commence dans '+time(start-t+0.5)):t>gm.T+0.3?'Terminé : morceau original':gmScene(gm,t);
  if(gm.localPerformance)return;
  const G=gmGains(gm,clamp(t,g.clipT0,gm.T+0.3)),pre=t<0||t>gm.T;
  for(const k of ['vocals','other','drums','bass']){
    let who=gm.integrated?'mélange A/B':'titre en cours',v=k==='vocals'?1:G.A[k];
    if(k!=='vocals')G.D.forEach((d,i)=>{if(d[k]>v+1e-3||(d[k]>0.5&&v<0.5)){v=d[k];who=nm(i)}});
    if(gm.localDrums){
      const active=t>=gm.remix.start&&t<gm.remix.end;
      who=active&&k==='drums'?'B estimée':!active&&t>=gm.autoStart?'AutoMix':'titre en cours';
    }
    if(gm.remix&&!gm.recovery&&!pre){
      if(v<.001)who='—';
      else if(k!=='vocals'&&G.A[k]>.01&&G.D[0]?.[k]>.01)who='mélange A/B';
    }
    if(pre){v=1;who='titre en cours'}
    const s=$('gmSrc_'+k),b=$('gmBar_'+k);if(s&&s.textContent!==who)s.textContent=who;if(b)b.style.width=Math.round(100*clamp(v,0,1))+'%'}
}
function drawGmBand(cv,tr){
  if(document.documentElement.dataset.skin==='tape')return;
  const g=GMS.sched;if(!g||g.idx!==S.cur||!tr)return;
  const c=cv.getContext('2d'),{w,h,d}=fit(cv),dur=tr.duration||tr.analysis.durationSec,X=t=>Math.round((g.gm.integrated?(g.gm.displayStart+(g.gm.displayEnd-g.gm.displayStart)*clamp(t/g.gm.T,0,1)):g.gm.w0+t)/dur*w);
  for(const s of g.gm.stages){if(g.gm.gestureEnd!=null&&gmKind(s)==='original')continue;c.fillStyle=GM_COL[gmKind(s)];c.fillRect(X(s.t0),0,Math.max(1,X(s.t1)-X(s.t0)),3*d)}
  c.fillStyle='#fff';for(const x of g.gm.cuts)c.fillRect(X(x.t0),0,Math.max(d,X(x.t1)-X(x.t0)),5*d);
}
function scheduleMix(){
  const m=S.mix;if(!m||!P.srcA||!ctx)return false;
  const prepared=m.res.grandMixPrepared;
  if((prepared?.kind==='vocal'||prepared?.gm?.vocalLead)&&(!gmOn()||prepared.owner!==cacheUid()||prepared.i!==m.i||prepared.j!==m.j))return false;
  const res=m.res,plan=res.plan,t=ctx.currentTime,sr=ctx.sampleRate,a0=Math.round((plan.clipStart??plan.exit.time)*sr),tStart=grid(P.startedAt+(a0/sr-P.startPos)),tClip=tStart+(plan.preSec||0);
  const tb=S.tracks[m.j];if(tStart<t+0.2||!res.buffer||!tb?.buffer)return false;
  // Préparer le nouveau graphe avant d'annuler l'ancien : un échec d'allocation de l'upgrade IA
  // ne doit pas détruire une transition déjà vérifiée et programmée.
  const next={kind:'mix',tStart,tClip,j:m.j,plan,res,resume:res.resume,hz:200};
  const discard=()=>{for(const n of [next.srcClip,next.srcB,next.warm])if(n){try{n.onended=null;n.stop()}catch{}}releaseFinishedMix(next)};
  try{
    if(!plan.scratch){next.aG=viewCurve(plan,'A',plan.T,next.hz);next.bG=viewCurve(plan,'B',plan.T,next.hz)}
    const clip=next.srcClip=ctx.createBufferSource(),cg=next.cg=ctx.createGain();clip.buffer=res.buffer;clip.connect(cg);cg.connect(masterIn);
    const w=next.warm=ctx.createBufferSource(),z=next.warmGain=ctx.createGain();z.gain.value=0;w.buffer=res.buffer;w.connect(z);z.connect(masterIn);
    const srcB=next.srcB=ctx.createBufferSource(),gB=next.gB=ctx.createGain();srcB.buffer=tb.buffer;gB.gain.value=normGain(tb.analysis);srcB.connect(gB);const gateB=next.gateB=ctx.createGain();gB.connect(gateB);gateB.connect(masterIn);
    const tSwap=next.tSwap=grid(tStart+res.buffer.length/sr);
    if(tStart<ctx.currentTime+0.05){discard();return false}
    // Seul le clip encore programmé peut déclencher le prochain calcul.
    clip.onended=()=>syncPlayback(next);
    clip.start(tStart);srcB.start(tSwap,res.resume);srcB.onended=()=>onNativeEnded(srcB);
    if(tStart>t+1.2)w.start(tStart-1,0,0.03);else w.start(t+0.05,0,0.03);w.onended=()=>{try{w.disconnect();z.disconnect()}catch{}};
  }catch(e){discard();diagnostic('schedule-error',{message:String(e.message||e).slice(0,120)});return false}
  killSched();P.sched=next;
  const now=ctx.currentTime;P.gainA.gain.cancelScheduledValues(now);P.gainA.gain.setValueAtTime(P.baseGain,now);P.gainA.gain.setValueAtTime(0,tStart);
  setCycle('Programmée');return true;
}
async function scheduleGapless(j,gen,o={}){
  if(!P.srcA||!ctx)return;
  let buf;try{buf=await getBuffer(j)}catch{return}
  if(gen!==P.gen||!P.srcA||P.sched)return;
  const cb=S.tracks[S.cur].buffer;if(!cb)return;
  const sr=ctx.sampleRate,ca=S.tracks[S.cur].analysis,endSec=o.trimTail&&ca?.audible?.end?Math.min(cb.length/sr,ca.audible.end+0.25):cb.length/sr; // repli : on enchaîne sur la fin audible (pas de silence de fin de fichier)
  const tEnd=grid(P.startedAt+(endSec-P.startPos)),tb=S.tracks[j],off=grid(clamp((tb.analysis.audible?.start??0)-0.1,0,3));
  const srcB=ctx.createBufferSource(),gB=ctx.createGain();srcB.buffer=buf;gB.gain.value=normGain(tb.analysis);srcB.connect(gB);const gateB=ctx.createGain();gB.connect(gateB);gateB.connect(masterIn);
  srcB.start(tEnd,off);srcB.onended=()=>onNativeEnded(srcB);
  if(endSec<cb.length/sr-0.05&&tEnd>ctx.currentTime){try{P.gainA.gain.setValueAtTime(P.baseGain,tEnd-0.03);P.gainA.gain.linearRampToValueAtTime(0,tEnd)}catch{}} // la traîne inaudible de A est coupée
  P.sched={kind:'gapless',trimTail:!!o.trimTail,gateB,tClip:null,tSwap:tEnd,srcB,gB,j,resume:off};setCycle('Sans mix');
}
function handoff(){
  const sc=P.sched;if(!sc)return;
  diagnostic('handoff',{hidden:document.hidden,delayMs:Math.round((ctx.currentTime-sc.tSwap)*1000)});
  if(GMS.sched&&ctx.currentTime>=GMS.sched.tG1)GMS.sched.finish();
  const old=P.srcA,oldGain=P.gainA,oldGate=P.gateA;advanceGeneration('handoff');
  ultraKill();
  if(sc.kind==='mix'&&sc.plan&&!sc.plan.ultra)recordAutoMix(sc,ctx.currentTime);
  if(sc.plan?.scratch){clearTimeout(autoTimer);lastDone=null;renderLearn()}
  if(sc.kind==='mix'&&sc.plan&&!sc.plan.ultra&&!sc.plan.scratch){
    S.recentTechniques.push(sc.plan.technique);S.recentTechniques=S.recentTechniques.slice(-8);const pair=(sc.plan.djSequence||[]).map(g=>g.type).join('>');if(pair){S.recentGesturePairs.push(pair);S.recentGesturePairs=S.recentGesturePairs.slice(-12)}if(Number.isInteger(sc.plan.sweepProfile??sc.plan.dominanceProfile)){S.recentProfiles.push(sc.plan.technique+'|'+(sc.plan.sweepProfile??sc.plan.dominanceProfile));S.recentProfiles=S.recentProfiles.slice(-12);}saveDiversity();
    lastDone={owner:learningUid(),ctx:ctxOf(S.cur,sc.j),tech:sc.plan.technique,a:S.tracks[S.cur].name,b:S.tracks[sc.j].name,pair:(S.tracks[S.cur].hash||'?')+':'+(S.tracks[sc.j].hash||'?'),voted:false,at:Date.now()};renderLearn();
    {const d=lastDone;clearTimeout(autoTimer);if(!sc.plan.continuity)autoTimer=setTimeout(()=>{if(lastDone===d&&!d.voted&&d.owner===learningUid()&&S.playing){d.autoId=autoFeedback(d.ctx,d.tech,d.pair,1)}},30000)}} // anti-répétition : seules les transitions jouées comptent
  S.history.push(S.cur);if(S.history.length>50)S.history.shift();
  markPlayed(sc.j);
  gmKill();P.preview=false;P.srcA=sc.srcB;P.gainA=sc.gB;P.gateA=sc.gateB||null;P.baseGain=sc.gB.gain.value;P.startedAt=sc.tSwap;P.startPos=sc.resume;S.cur=sc.j;
  S.mix=null;P.sched=null;S.nextIdx=-1;S.override=null;
  try{old.onended=null;old.stop();old.disconnect()}catch{}
  for(const n of [oldGain,oldGate])try{n?.disconnect()}catch{};releaseFinishedMix(sc,true);evictBuffers();renderAll();status('Lecture · préparation du prochain titre');prepareNext({why:'après la transition'});
}

async function togglePlay(){
  if(S.loading)return;
  if(!S.tracks.some(t=>t.status==='ok')){status('Ajoute au moins deux titres pour tester AutoMix.');return}
  ensureCtx();
  if(S.cur<0||!P.srcA){
    const first=S.tracks.findIndex((t,i)=>ready(i)),from=S.cur>=0&&ready(S.cur)?S.cur:first;
    if(S.played.size>=S.tracks.filter(t=>t.status==='ok').length&&!repeatOn())S.played.clear();
    return startTrack(from,S.cur>=0?P.startPos:0);
  }
  if(ctx.state==='running'){await ctx.suspend();paused=true;S.playing=false;status('En pause')}else{await ctx.resume();paused=false;S.playing=true;status('Lecture reprise')}
  renderAll();
}
function inMix(){const sc=P.sched;return !!(ctx&&sc&&sc.kind==='mix'&&ctx.currentTime>=(sc.tStart??sc.tClip)&&ctx.currentTime<sc.tSwap)}
function seekTo(sec){
  if(S.cur<0||!P.srcA||S.loading||!Number.isFinite(sec))return;
  if(inMix()||ultraInside()){status('Transition en cours : déplacement impossible avant la fin.');return}
  const m=S.mix,u=P.ultra,opts={keepNext:true,seek:true,preview:!!P.preview};
  const prepared=m?.res?.grandMixPrepared;
  const reusable=!prepared||prepared.kind==='local'||(gmOn()&&prepared.owner===cacheUid());
  if(reusable&&m?.i===S.cur&&m.j===S.nextIdx&&m.res?.buffer&&P.sched?.kind==='mix'&&sec+.5<(m.res.plan.clipStart??m.res.plan.exit.time)){
    opts.mix=m.res;opts.j=m.j;
    if(u?.src?.buffer&&u.owner===cacheUid()&&sec+ULTRA.minListen<=u.plan.start)opts.ultra={ok:true,plan:u.plan,metrics:u.metrics,buffer:u.src.buffer};
  }
  const sc=P.sched;
  if(sc?.kind==='gapless'&&sc.grandMixPrepared&&sec+.5<P.startPos+sc.tSwap-P.startedAt)
    opts.gapless={j:sc.j,trimTail:sc.trimTail,prepared:sc.grandMixPrepared};
  startTrack(S.cur,sec,opts);
}
function nextTrack(){userInterrupted();if(S.cur<0){togglePlay();return}const j=S.nextIdx>=0?S.nextIdx:chooseNext();if(j<0){status('Pas de titre suivant.');return}S.history.push(S.cur);S.override=null;startTrack(j,0)}
function prevTrack(){
  userInterrupted();
  if(S.cur<0)return;
  if(curPos()>3||!S.history.length){startTrack(S.cur,0,{keepNext:true});return}
  S.override=null;startTrack(S.history.pop(),0);
}
async function tryMix(){
  if(S.tracks.filter((t,i)=>ready(i)).length<2){status('Il faut au moins deux titres analysés.');return}
  if(S.cur<0||!P.srcA){const first=S.tracks.findIndex((t,i)=>ready(i));S.cur=first;P.startPos=0;S.played.clear()}
  const i=S.cur;
  const approved=S.mix,prepared=approved?.res?.grandMixPrepared;
  if(approved?.res.plan?.scratch&&(!prepared||(gmOn()&&prepared.owner===cacheUid()))&&!approved.res.finishHeard&&approved.i===i&&approved.j===S.nextIdx&&
     ready(approved.j)&&mixAllowed(i,approved.j)&&!ultraOn()){
    return startTrack(i,Math.max(0,approved.res.plan.clipStart-4*(approved.res.plan.beatSec||.5)),{mix:approved.res,j:approved.j,keepNext:true,preview:true});
  }
  // Seul le premier aperçu reprend le son encore inédit. Déplacer le
  // curseur garde toujours le rendu programmé, sans relancer de calcul.
  if(prepared&&!prepared.previewHeard&&!prepared.counted&&gmOn()&&approved.i===i&&approved.j===S.nextIdx&&
     (approved.res.plan?.grandMixJoined||approved.res.plan?.grandMixIntegrated)&&approved.res.buffer&&
     prepared.owner===cacheUid()&&ready(approved.j)){
    const p=approved.res.plan,begin=Math.min(p.clipStart??p.exit.time,prepared.start);
    return startTrack(i,Math.max(0,begin-2),{mix:approved.res,j:approved.j,keepNext:true,preview:true});
  }
  let j=chooseNext();
  if(j<0)j=candidates()[0];if(j==null||j<0){status('Pas de titre suivant.');return}
  if(S.tracks[i].noMix||S.tracks[j].noMix){status('Un des deux titres est réglé sur « Lire sans mix ».');return}
  setCycle('Préparation…');status(!gmOn()&&ultraOn()?'Aperçu AutoMix · UltraMix seulement en lecture continue':'Préparation de la transition à écouter…');S.nextIdx=j;S.loading=true;renderAll();
  const gen=advanceGeneration('preview');killSched();gmKill();S.mix=null;
  return queuePrep(gen,async signal=>{const worker=preparationEngine(gen,signal);try{
    const r=await buildMix(i,j,{minStart:0,allowEarly:true},{gen,signal,worker});checkGeneration(gen,signal);
    S.loading=false;
    if(r.none){status('Transition impossible : '+r.none,true);renderAll();return}
    S.nextIdx=j;
    const lead=r.res.plan.scratch||r.res.grandMixPrepared?.gm?.vocalLead?.response?4*(r.res.plan.beatSec||.5):gmOn()?clamp(12*(r.res.plan.beatSec||.5)+3.5,8,16):8;
    startTrack(i,Math.max(0,Math.min(r.res.plan.clipStart??r.res.plan.exit.time,r.res.grandMixPrepared?.start??Infinity)-lead),{mix:r.res,j,keepNext:true,preview:true});
  }catch(e){if(gen===P.gen){S.loading=false;console.error(e);status((e&&e.attemptLog?'Transition refusée : ':'Lecture impossible. ')+(e.message||'Réessaie.'),true);renderAll()}}finally{worker.close()}})
}

/* ---------- Plan affiché ---------- */
function setCycle(t){
  const n=S.tracks.filter(x=>x.status==='ok').length;
  $('cycleStatus').textContent=n?S.played.size+' / '+n+' titres joués'+(repeatOn()&&S.played.size>=n&&n>1?' · prochain tour':'')+(t&&t!=='—'?' · '+t:''):'';
}
function resetPlanView(label,reason){
  $('strategyName').textContent=label;$('overlapDuration').textContent='—';$('loopCount').textContent='—';
  $('mixReason').textContent=reason;$('tempoRoute').textContent=S.nextIdx>=0?'Tempos natifs conservés':'Importe deux titres pour afficher le tempo commun';
  $('stemStatus').textContent='Signal original';$('stemStatus').className='stem-status admin-only';
  $('planDetail').textContent=S.tracks.filter(t=>t.status==='ok').length<2?'':reason;
  $('graphLabel').textContent='Gains du plan';$('transitionClock').textContent='—';$('transitionPhase').textContent='En attente du plan';
  setFx(null);$('exportClip').disabled=true;graphCache.plan=undefined;drawGraph(null,0);
}
function showNone(reason,cycle='—'){
  const n=S.tracks.filter(t=>t.status==='ok').length;
  resetPlanView(S.cur<0||n<2?'—':'Original',reason);
  if(n<2){$('tempoRoute').textContent='Importe deux titres pour afficher le tempo commun';$('stemStatus').textContent='Signal original'}
  setCycle(cycle);
}
const FX_LABEL={voxOut:()=>'Sortant en instrumental : sa voix part (IA)',voxIn:()=>'Voix de l\'entrant (IA)',percBreak:()=>'Percussions seules : mélodies et basses coupées (IA)',melX:()=>'Mélodies croisées (IA)',melCut:()=>'Mélodies échangées net, sans superposition (IA)',stemCut:()=>'Coupe : batterie et basse du sortant (IA)',spectralSweep:()=>'Partage spectral commun 9 kHz → 25 Hz',exitPrep:(p,e)=>p.spectralSweep?'Préparation des aigus du sortant · 20 kHz → 9 kHz':'Sortie travaillée, sortant seul ('+({hpf:'passe-haut qui monte',lpf:'passe-bas qui se referme',bands:'graves et aigus adoucis'}[e&&e.fam]||'effets')+')',midSwap:()=>'Passage des voix (médiums)',lowpassOut:(p,e)=>(p.fixedAutoMix?'Balayage sortant 20 kHz → ':'Filtre passe-bas du sortant 20 kHz → ')+((e&&e.floorHz)||p.floorHz||CONFIG.intensities[p.intensity].floorHz)+' Hz',highpassIn:(p,e)=>p.fixedAutoMix?'Balayage entrant 20 kHz → 25 Hz':'Ouverture du filtre entrant',bassEQ:()=>'EQ graves progressif (basses alternées)',bass:p=>p.fixedAutoMix?'Transfert progressif des graves':'Échange des basses',echo:()=>'Écho sur le tempo',tempoBack:()=>'Retour au tempo d\'origine',
  eqHighOut:()=>'Aigus du sortant retirés',eqMidOut:()=>'Médiums du sortant retirés',eqHighIn:()=>'Aigus de l\'entrant ajoutés',eqMidIn:()=>'Médiums de l\'entrant ajoutés',
  highpassOut:()=>'Passe-haut du sortant qui monte',lowpassIn:()=>'Ouverture du filtre entrant (passe-bas)',loop:()=>'Boucle sur la dernière mesure',brake:()=>'Frein du sortant',teaser:()=>'Aperçu filtré de l\'entrant',cut:()=>'Bascule nette',reverb:()=>'Réverbération du sortant',crossfade:()=>'Fondu à puissance constante',
  runIn:p=>'Annonce filtrée de l\'entrant'+(p.stemsUsed&&p.vox?(p.vox.bRun==='drums'?' (sa batterie)':' (ses mélodies)'):''),stripOut:p=>'Mélodies du sortant retirées'+(p.stemsUsed?' (IA)':''),bassOut:p=>'Basse du sortant coupée'+(p.stemsUsed?' (IA)':''),
  keepPV:p=>p.stemsUsed&&p.vox?(p.vox.keepVox===false?'Batterie et demi-mélodies du sortant (IA)':'Batterie et voix du sortant seules (IA)'):'Percussions et voix du sortant (filtre)',dropCut:()=>'Gros cut',vocOut:p=>p.stemsUsed?'Voix du sortant éteinte en fin de phrase (IA)':'Médiums du sortant baissés',
  vocIn:p=>p.stemsUsed&&p.vox?(p.vox.bLead==='vocals'||!p.vox.bLead?'Voix de l\'entrant sur le sortant (IA)':'Annonce de l\'entrant : '+(p.vox.bLead==='drums'?'sa batterie':'ses mélodies')+' (IA)'):'Médiums de l\'entrant en avance',
  vocMel:()=>'Mélodies et basse du sortant coupées (IA)',vocDrop:()=>'L\'entrant tombe en entier',cutSwap:()=>'Coupure nette avant l\'échange',cutsA:()=>'Coupes du sortant sur le 4',chop:()=>'Hachures avant le cut',pulseB:()=>'Annonce de l\'entrant hachée',drop:()=>'Relance de l\'entrant en entier'};
FX_LABEL.djGesture=(p,e)=>'Geste DJ · '+(e.mode==='highpass'?'Passe-haut '+(e.gesture==='filter-up'?'montant':'descendant'):({gater:'Gater',cut:'Cut rythmique',roll:'Boucle courte','filter-up':'Filtre ouvrant','filter-down':'Filtre fermant',scratch:'Scratch',spinback:'Retour disque',brake:'Frein'}[e.gesture]||e.gesture));
FX_LABEL.djEntry=(p,e)=>uiPhrase(e.family==='drumSwap'?'Drum Swap · estimation locale':e.family==='cuts'?'Cuts A/B':e.family==='combo'?'Cuts + boucle':'Boucle resserrée');
FX_LABEL.scratchAction=(_,e)=>uiPhrase(scratchLabel(e));
FX_LABEL.doubleDrop=()=>'Double relance';
const A_SIDE=new Set(['djGesture','vocOut','vocMel','cutsA','chop','stripOut','bassOut','keepPV','dropCut','voxOut','stemCut','exitPrep','lowpassOut','bass','highpassOut','eqHighOut','eqMidOut','loop','brake','cut','reverb']);
function setFx(p){
  const target=$('effectsList');target.replaceChildren();fxViews=[];fxPlan=p;
  if(!p){const el=document.createElement('span');el.className='fx-empty';el.textContent='Effets calculés avec le plan';target.append(el);return}
  const list=(p.effects||[]).filter(e=>FX_LABEL[e.type]);
  if(!list.length){const el=document.createElement('span');el.className='fx-empty';el.textContent='Aucun effet supplémentaire';target.append(el);return}
  for(const e of list){const el=document.createElement('span');el.className='fx-chip'+(A_SIDE.has(e.type)?' t-a':'');el.textContent=FX_LABEL[e.type](p,e)+' · '+seconds(e.start)+' – '+seconds(e.end);target.append(el);fxViews.push({e,el,active:false})}
}
const HTIER={identical:'identiques',relative:'relatives',adjacent:'voisines',energy:'à deux crans',diagonal:'en diagonale',clash:'éloignées'};
function harmonyPart(p,a,b){const hm=p.harmony;if(!hm)return '';return ' · '+(hm.known&&a?.analysis?.key&&b?.analysis?.key?'tonalités '+a.analysis.key.camelot+' → '+b.analysis.key.camelot+' ('+HTIER[hm.tier]+')':'tonalité incertaine')}
function playedTempo(track,value){
  const detected=bpmTxt(track);
  return detected==='—'||!Number.isFinite(value)?'—':frNum(value,1)+' BPM'+(detected.includes('?')?' ?':detected.includes('variable')?' (variable)':'');
}
function tempoSummary(p){
  const tm=p.tempo;
  if(p.continuity==='native')return 'AutoMix de secours · tempos natifs';
  if(p.continuity==='phase-reserve')return 'Tempo commun '+frNum(commonBPM(p))+' BPM · calage approximatif';
  if(!p.align)return 'Vitesses originales';
  if(Math.abs(tm.gapPct)<0.3)return 'Tempos identiques · '+frNum(tm.tA)+' BPM';
  return 'Tempo commun '+frNum(commonBPM(p))+' BPM';
}
// tempo réellement joué pendant le mélange : avec le partage, le sortant y va aussi (jamais l'entrant seul)
const commonBPM=p=>p.aRate&&p.aRate.tempo?p.aRate.tempo:p.tempo.tA;
const pctTxt=(from,to)=>frNum(Math.abs(to/from-1)*100)+' %';
const previewMemo=new Map();
let previewJob=null;
function previewPlan(){ // plan prévu (sans audio) quand rien n'est encore calculé : mêmes règles que le rendu
  const history=mixHistory();
  const proposal=proposeFinish(S.cur,S.nextIdx);
  if(proposal){
    resetPlanView(uiPhrase('Cuts · Boucle · Scratch'),uiPhrase('Avec GrandMix, les cuts, boucles et scratchs utilisent uniquement la voix du titre suivant, graves coupés.'));
    $('overlapDuration').textContent=seconds(proposal.end-proposal.start);setCycle('Prévu');return;
  }
  const i=S.cur,j=S.nextIdx,inten=intensityFor(i,j),tech=techniqueFor(i,j),auto=autoReasonFor(i,j),k=[S.tracks[i].id,S.tracks[j].id,inten,tech,!!auto,entryMode(),gmOn(),ultraOn(),S.recentTechniques.join(','),S.recentProfiles.join(','),S.recentGesturePairs.join(','),history.recentEntries.join(','),history.recentEntryVariant,ls('djFxMode')].join('|');
  let pl=previewMemo.get(k);
  if(!pl){
    if(previewJob?.key===k)return;
    previewJob?.worker.terminate();
    const job=previewJob={key:k,worker:createEngine('engine-worker.js?v=2701010003')};
    const context=ctxOf(i,j),options={minStart:0,allowEarly:true,adaptive:true,fixedAutoMix:true,vocalOnly:true,...history,recentGesturePairs:S.recentGesturePairs,grandMix:gmOn(),ultraMix:ultraOn(),grandMixLongRelay:gmOn(),djFxMode:ls('djFxMode')==='off'?'auto':ls('djFxMode')||'auto',stemsLikely:false,technique:tech,autoReason:auto,length:lengthFor(i,j),entryMode:entryMode(),recentTechniques:S.recentTechniques,learnBias:learnBias(context),learningObservations:learn.enabled?ownEvents(learn.obs).filter(o=>o.ctx===context).slice(-80):[],profileStats:profileStats(context),recentProfiles:S.recentProfiles};
    resetPlanView('Préparation…','Calcul du plan de transition…');
    job.worker.call({op:'plan',a:S.tracks[i].analysis,b:S.tracks[j].analysis,inten,options})
      .then(r=>r.plan,e=>({ok:false,reason:String(e.message||e)})).then(result=>{
        job.worker.terminate();
        if(previewJob!==job)return;
        previewJob=null;
        boundedSet(previewMemo,k,result,64);
        if(!P.srcA&&!S.mix&&S.cur===i&&S.nextIdx===j)renderMix();
      });
    return;
  }
  if(!pl.ok||!pl.plans?.length){resetPlanView('Original',pl.reason||'Pas de mélange possible pour cette paire');setCycle('Sans mix');return}
  const p=pl.plans[0],tm=p.tempo;
  resetPlanView(techLabel(p.technique)+' (prévu)',frText(p.explanation[0]));
  $('overlapDuration').textContent=p.fixedAutoMix?seconds(p.T):seconds(p.Lo)+(p.overlapBars?' ('+p.overlapBars+' mes.)':'');
  $('mixReason').textContent=tempoSummary(p)+harmonyPart(p,S.tracks[S.cur],S.tracks[S.nextIdx])+(p.route?' · '+p.route.reason:'');
  $('tempoRoute').textContent=!p.align?'Vitesses originales':'A : '+frNum(tm.tA)+' BPM · B : '+frNum(tm.tB*tm.k)+' BPM'+(Math.abs(tm.gapPct)<0.3?' · tempos identiques':' · les deux calés sur '+frNum(commonBPM(p))+' BPM pendant le mélange');
  $('stemStatus').textContent='Plan estimé · les mesures sont prises sur le clip rendu pendant la lecture';
  $('planDetail').innerHTML=p.explanation.map(x=>'<span class="line">'+esc(frText(x))+'</span>').join('');
  $('graphLabel').textContent=p.spectralSweep?'Faders · '+(p.sweepProfileName||'séparation spectrale'):'Gains du plan';setFx(p);drawGraph(p,0);
  setCycle(S.playing?'Calcul à venir':'Prévu');
}
function renderMix(){
  const m=S.mix;
  if(!m){
    const n=S.tracks.filter(t=>t.status==='ok').length;
    if(n<2||S.nextIdx<0||S.cur<0){if(!P.sched||P.sched.kind!=='gapless')showNone('Aucun titre restant',n<2?'—':'Fin de liste');return}
    if(P.sched&&P.sched.kind==='gapless')return;
    if(S.loading||(P.srcA&&mixAllowed(S.cur,S.nextIdx)))return; // un plan est en cours de calcul
    if(!mixAllowed(S.cur,S.nextIdx)){showNone('Lecture originale','Original');return}
    previewPlan();return;
  }
  if(m.res.plan.scratch){
    const p=m.res.plan;
    resetPlanView(uiPhrase(p.response?'Boucle vocale · Scratch':p.relay?'Relais vocal':'Cuts · Boucle · Scratch'),p.relay?
      uiPhrase('La voix du titre suivant prend le relais avant la coupure et le départ en boucle.'):
      uiPhrase('Avec GrandMix, les cuts, boucles et scratchs utilisent uniquement la voix du titre suivant, graves coupés.'));
    $('overlapDuration').textContent=p.beats>16?seconds(p.Lo):uiPhrase(p.beats===16?'Sortie sur 16 temps':p.beats===8?'Sortie sur 8 temps':'Sortie sur 4 temps');
    $('loopCount').textContent=String(p.effects.filter(e=>e.kind==='loop').length);
    $('graphLabel').textContent=uiPhrase('Cuts · Boucle · Scratch');
    $('exportClip').disabled=!DL;
    setFx(p);setCycle(P.sched?'Programmée':'Prête');drawGraph(p,0);return;
  }
  const p=m.res.plan,v=p.verifier,a=S.tracks[m.i],b=S.tracks[m.j],tm=p.tempo,al=v.align,viol=v.violations||[];
  $('strategyName').textContent=techLabel(p.technique);
  $('overlapDuration').textContent=p.fixedAutoMix?seconds(p.T):seconds(p.Lo)+(p.overlapBars?' ('+p.overlapBars+' mes.)':'');
  $('loopCount').textContent=p.loop?.repeats>0?'+'+p.loop.repeats+' répét.':'Aucune';
  const keyPart=harmonyPart(p,a,b);
  $('mixReason').textContent=tempoSummary(p)+keyPart+(p.route?' · '+p.route.reason:'');
  $('graphLabel').textContent=p.spectralSweep?'Faders · '+(p.sweepProfileName||'séparation spectrale'):'Gains du plan · coupures en pointillés';
  if(!p.align)$('tempoRoute').textContent='A · '+bpmTxt(a)+'   B · '+bpmTxt(b)+'   Vitesses originales';
  else{const bNat=tm.tB*tm.k;$('tempoRoute').textContent=Math.abs(tm.gapPct)<0.3?'A : '+frNum(tm.tA)+' BPM · B : '+frNum(bNat)+' BPM · tempos identiques, calage des temps seulement':(()=>{const C=commonBPM(p),aMoves=Math.abs(C/tm.tA-1)>0.0005,bMoves=Math.abs(C/bNat-1)>0.0005;return 'A : '+frNum(tm.tA)+(aMoves?' → '+frNum(C)+' BPM ('+pctTxt(tm.tA,C)+', avant le mélange)':' BPM')+' · B : '+(bMoves?frNum(C)+' → '+frNum(bNat)+' BPM ('+pctTxt(bNat,C)+' pendant le mélange, retour après '+p.holdBars+' + '+p.rampBars+' mesures)':frNum(bNat)+' BPM, tempo d\'origine')})()}
  const parts=[];
  if(al.measured)parts.push('calage kick/clap '+frNum(al.firstHalfMs)+' / '+frNum(al.secondHalfMs)+' ms');else parts.push('calage non applicable');
  parts.push('chevauchement des basses '+frNum(v.stems.bassOverlapSec)+' s');parts.push('volume ±'+frNum(v.loudness.maxDevAfterLU)+' LU');parts.push('pic '+frNum(v.truePeakDb)+' dB');
  const el=$('stemStatus');el.className='stem-status admin-only '+(viol.length?'warn':'ok');el.textContent=(viol.length?'Réserves : '+viol.join(' ; ')+' — ':'Vérifié sur le clip rendu · ')+parts.join(' · ');
  const lines=p.explanation.map(frText);
  if(p.overlapBars)lines.push('Sortie de « '+a.name+' » à la mesure '+p.exit.bar+' ('+time(p.exit.time)+'), entrée de « '+b.name+' » à la mesure '+p.entry.bar+' ('+time(p.entry.time)+'). Score du plan '+p.scores.total+'.');
  lines.push('Mesures sur le clip : décalage moyen avant recalage '+frNum(al.beforeMs)+' ms, tempo de B '+(v.tempo.errPct==null?'non mesuré':'à '+frNum(v.tempo.errPct,3)+' % de la cible')+', écart de volume avant correction '+frNum(v.loudness.maxDevBeforeLU)+' LU, calcul '+(v.buildMs/1000).toFixed(1)+' s'+(p.attempts>1?' ('+p.attempts+' essais, '+((p.buildTotalMs||0)/1000).toFixed(1)+' s au total)':'')+'.');
  $('planDetail').innerHTML=lines.map(x=>'<span class="line">'+esc(x)+'</span>').join('');
  $('transitionClock').textContent='0:00 / '+time(p.T);$('transitionPhase').textContent=P.sched?'Prêt à jouer':'En attente du plan';
  if(fxPlan!==p)setFx(p);
  $('exportClip').disabled=!DL;
  setCycle(P.sched?'Programmée':'Prête');drawGraph(p,0);
}
function phaseLabel(p,dt){
  if(p.spectralSweep){const pre=p.effects.find(e=>e.type==='exitPrep');return dt<0?(dt>=(pre?.start??0)?'Préparation des aigus du sortant':'Calage du tempo sortant'):dt<p.Lo?'Partage des fréquences, des aigus vers les graves':'Retour au tempo natif'}
  const bx=(p.effects||[]).find(e=>e.type==='bass'),sw=bx?bx.start:p.Lo-CONFIG.aOutBeats*p.beatSec,hold=p.Lo+p.holdBars*p.barSec,ramp=hold+p.rampBars*p.barSec,t=p.technique,swap=bx?bx.end:p.Lo+CONFIG.bOpenBeats*p.beatSec;
  if(t==='cut'){if(dt<p.Lo-0.02)return 'Sortant avant la bascule';if(dt<p.Lo+p.beatSec*0.75)return 'Bascule nette · queue d\'écho';return 'Entrant à son tempo'}
  if(t==='brake'){if(p.brake&&dt<p.brake.start)return 'Sortant avant le frein';if(dt<p.Lo)return 'Frein du sortant';return 'Entrant à son tempo'}
  if(t==='crossfade')return dt<p.Lo?'Fondu enchaîné aux faders':'Entrant seul, à son tempo';
  if(t==='reverb-out'){const r=(p.effects||[]).find(e=>e.type==='reverb');if(r&&dt<r.start)return 'Sortant avant la réverbération';if(dt<p.Lo)return 'Envoi dans la réverbération';return 'Queue de réverbération · entrant à son tempo'}
  if(t==='echo-out'){if(dt<sw)return 'Filtre et écho sur le sortant';if(dt<swap)return 'Échange des basses';return 'Entrant seul, à son tempo'}
  let first;
  if(t==='blend-eq')first=dt<0.15*p.Lo?'Les deux titres se superposent':dt<0.6*p.Lo?'Aigus puis médiums du sortant retirés, ceux de l\'entrant montent':'Dernières bandes avant l\'échange des basses';
  else if(t==='long-blend')first='Mix prolongé : médiums croisés sur toute la durée';
  else if(t==='percussion-bridge')first='Rythmique et aigus seuls se superposent';
  else if(t==='filter-blend')first='Le sortant s\'assombrit, l\'entrant s\'ouvre';
  else if(t==='highpass-release')first='Le sortant se vide de ses graves';
  else if(t==='filter-sweep')first=dt<0.4*p.Lo?'Le passe-haut vide le sortant de ses graves':'L\'entrant arrive voilé, le sortant se vide';
  else if(t==='loop'&&p.loop&&dt>=p.loop.start)first='Boucle du sortant, filtre qui se referme';
  else if(t==='foreshadow'&&p.teaser&&dt>=p.teaser.start&&dt<p.teaser.start+p.teaser.len)first='Aperçu filtré de l\'entrant';
  else first='Les aigus puis les médiums du sortant descendent';
  if(dt<sw)return first;
  if(dt<swap)return 'Échange des basses';
  if(dt<p.Lo)return first;
  if(dt<hold&&p.holdBars>0)return 'Entrant au tempo commun';
  if(dt<ramp&&(p.effects||[]).some(e=>e.type==='tempoBack'))return 'Retour au tempo natif';
  return 'Entrant à son tempo';
}

/* ---------- Dessin (formes d'onde et courbes) ---------- */
function fit(cv){const d=Math.min(2,devicePixelRatio||1),w=Math.max(2,Math.round(cv.clientWidth*d)),h=Math.max(2,Math.round(cv.clientHeight*d));if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}return {w,h,d}}
// Pistes séparées et volumes du mélange, dessinés dans les ondes A et B (zone de transition)
const STEM_COL={vocals:'#f472b6',other:'#6ee7b7',drums:'#f5c26b',bass:'#fb7185'},STEM_ORDER=['vocals','other','drums','bass'];
const STEM_NAME={vocals:'Voix',other:'Mélodies',drums:'Batterie',bass:'Basse'};
const stemEnv=stemGains; // exactement le calcul du rendu (dsp.js)
const ovCache=new WeakMap();
function waveOverlay(plan,side){
  if(!plan||plan.ultra||plan.scratch)return null;let c=ovCache.get(plan);if(!c){c={};ovCache.set(plan,c)}if(c[side])return c[side];
  const T=plan.T,hz=50,rA=plan.aRate?plan.aRate.rA:1,gp=autoOf(plan,side+'.gain'),gain=gp?sampleCurve(gp,T,hz):null,vol=viewCurve(plan,side,T,hz),sv=plan.stemView&&plan.stemView[side],vox=plan.vox;
  let toClip,from,to;
  if(side==='A'){const P=plan.preSec||0,cs=plan.clipStart??plan.exit.time;from=cs;to=plan.exit.time+plan.Lo*rA;
    toClip=tau=>plan.aRate&&tau<plan.exit.time?leadElapsedAtSource(P,rA,tau-cs)-P:(tau-plan.exit.time)/rA}
  else{const tb=[];for(let k=0;k<=Math.ceil(T*hz);k++){const t=k/hz;tb.push([t,plan.entry.time+integrate(plan.rate.points,t)])}
    from=plan.entry.time;to=tb[tb.length-1][1];
    toClip=tau=>{let lo=0,hi=tb.length-1;if(tau<=tb[0][1])return 0;if(tau>=tb[hi][1])return T;while(hi-lo>1){const m=(lo+hi)>>1;if(tb[m][1]<tau)lo=m;else hi=m}const a=tb[lo],b=tb[hi];return a[0]+(b[0]-a[0])*(tau-a[1])/Math.max(1e-9,b[1]-a[1])}}
  const at=(arr,t,def)=>{if(!arr)return def;const k=Math.round(t*hz);return k<0?arr[0]:k>=arr.length?arr[arr.length-1]:arr[k]};
  let mx=null;if(sv){mx={};for(const k of STEM_ORDER){let m=1e-6;for(const v of sv.peaks[k])if(v>m)m=v;mx[k]=m}}
  const sample=tau=>{const t=toClip(tau),g=side==='A'&&t<0?1:at(gain,t,1),v=side==='A'&&t<0?1:side==='A'&&t>plan.Lo?0:at(vol,t,side==='A'?0:1);
    if(!sv||!vox)return {t,vol:v};
    const e=stemEnv(vox,side,t),q=(t-sv.t0)/Math.max(1e-6,sv.t1-sv.t0),bi=Math.max(0,Math.min(sv.peaks.vocals.length-1,Math.floor(q*sv.peaks.vocals.length))),st={};
    if(!(sv.peaks.vocals[bi]>=0))return {t,vol:v}; // hors du passage séparé : onde normale
    for(const k of STEM_ORDER)st[k]={pk:Math.sqrt(sv.peaks[k][bi]/mx[k]),env:(side==='A'&&t>plan.Lo?0:e[k])*g};
    return {t,vol:v,stems:st}};
  return c[side]={from,to,sample,stems:!!(sv&&vox)};
}
function drawWave(cv,tr,pos,accent,from,to,ov=null){
  if(document.documentElement.dataset.skin==='tape')return;
  const g=cv.getContext('2d'),{w,h,d}=fit(cv);g.clearRect(0,0,w,h);
  if(!tr||!tr.peaks)return;
  const palette=getComputedStyle(cv),tone=palette.getPropertyValue(cv.id==='wave'?'--wave-a':'--wave-b').trim()||accent;
  const pk=tr.peaks,n=pk.length,dur=tr.duration||tr.analysis.durationSec;let mx=1e-6;for(let i=0;i<n;i++)if(pk[i]>mx)mx=pk[i];
  const step=4*d,bw=2*d,env=[];
  for(let x=0;x<w;x+=step){
    const v=Math.sqrt(pk[Math.min(n-1,Math.floor(x/w*n))]/mx),f=x/w,tau=f*dur,inOv=ov&&tau>=ov.from&&tau<=ov.to,played=pos!=null&&f<pos/dur;
    if(inOv){const sm=ov.sample(tau);env.push([x+bw/2,sm.vol]);
      if(sm.stems){ // 4 couloirs : voix, mélodies, batterie, basse ; une barre qui disparaît = piste coupée
        const lane=(h-4*d)/4;g.globalAlpha=played?1:0.8;
        STEM_ORDER.forEach((k,li)=>{const s=sm.stems[k],hh=Math.max(s.env>0.02?1*d:0,Math.min(1,s.pk)*s.env*(lane-1.5*d)),cy=2*d+lane*li+lane/2;g.fillStyle=STEM_COL[k];g.fillRect(x,cy-hh/2,bw,hh)});
        g.globalAlpha=1;continue}
      const hh=Math.max(1*d,Math.min(1,v)*(h-8*d)*Math.max(0.04,sm.vol));g.fillStyle=tone;g.fillRect(x,(h-hh)/2,bw,hh);continue}
    const hh=Math.max(2*d,Math.min(1,v)*(h-8*d));
    g.fillStyle=tone;g.globalAlpha=played||pos==null?1:.78;
    g.fillRect(x,(h-hh)/2,bw,hh);g.globalAlpha=1;
  }
  if(env.length>1){ // volume de ce titre dans le mélange (fondus et coupes)
    g.strokeStyle=palette.getPropertyValue('--text').trim()||'#fff';g.lineWidth=1.4*d;g.beginPath();
    env.forEach(([x,v],i)=>{const y=h-2*d-Math.max(0,Math.min(1,v))*(h-4*d);i?g.lineTo(x,y):g.moveTo(x,y)});g.stroke();
  }
  if(pos>0&&pos<dur){ // tête de lecture cerclée de papier, distincte du repère de mix
    const center=Math.round(w*pos/dur);
    g.fillStyle=palette.getPropertyValue('--bg').trim()||'#f7e6d1';
    g.fillRect(center-2*d,0,4*d,h);
    g.fillStyle=tone;g.fillRect(center-d,0,2*d,h);
  }
  if(from!=null){ // repère de pré-écoute (cue) : point de sortie sur A, point d'entrée sur B
    const cx=Math.round(from/dur*w);g.fillStyle='#f5c26b';g.fillRect(cx-d,0,2*d,h);
    g.beginPath();g.moveTo(cx-5*d,0);g.lineTo(cx+5*d,0);g.lineTo(cx,7*d);g.closePath();g.fill();
  }
}
let meterBuilt=null;
function stemMeter(p,dt,va,vb,on){ // jauges en direct : volume réel de chaque piste (enveloppe de la piste × volume du titre) pendant la transition
  const el=$('stemMeter');if(!el)return;
  if(!on||!p||p.ultra?.local||(!p.ultra&&(!p.stemView||!p.vox))){if(!el.hidden){el.hidden=true;meterBuilt=null}return}
  if(meterBuilt!==p){meterBuilt=p;el.replaceChildren();el.hidden=false;
    const sc=document.createElement('div');sc.id='smScene';el.append(sc);
    const hd=document.createElement('div');hd.className='sm-head';hd.innerHTML=p.ultra?'<span>En direct</span><span>A · original</span><span>C/D · instruments</span>':'<span>En direct</span><span>A · sortant</span><span>B · entrant</span>';el.append(hd);
    for(const k of STEM_ORDER){const r=document.createElement('div');r.className='sm-row';r.style.setProperty('--c',STEM_COL[k]);
      const n=document.createElement('span');n.textContent=STEM_NAME[k];r.append(n);
      for(const s of ['A','B']){const b=document.createElement('span');b.className='sm-bar';const f=document.createElement('i');f.id='sm'+s+k;b.append(f);r.append(b)}el.append(r)}}
  if(p.ultra){
    const g=ultraGains(p.ultra,dt);
    for(const k of STEM_ORDER){$('smA'+k).style.width=Math.round(100*g.a[k])+'%';$('smB'+k).style.width=Math.round(100*g.d[k])+'%'}
    $('smScene').textContent='Réarrangement instrumental · voix de A conservée';
    return;
  }
  const v=p.vox,gA=stemGains(v,'A',dt),gB=stemGains(v,'B',dt),aOn=dt<=p.Lo;
  for(const k of STEM_ORDER){$('smA'+k).style.width=Math.round(100*clamp((aOn?gA[k]:0)*(dt<0?1:va),0,1))+'%';$('smB'+k).style.width=Math.round(100*clamp(dt<0?0:gB[k]*vb,0,1))+'%'}
  const on1=x=>x>0.5,a=gA,b=gB,act=dt>=0;
  if(v.script==='vocal'){const ld=v.bLead||'vocals';$('smScene').textContent=dt<0?'Sortant seul':dt<v.tVa?'Sortant seul':dt<v.tVo?'Sortant en instrumental':dt<v.Lo?(ld==='vocals'?'Voix de l\'entrant sur '+(v.clash?'la batterie du sortant':'l\'instrumental du sortant'):'Annonce de l\'entrant ('+(ld==='drums'?'batterie':'mélodies')+')'):'Entrant complet';return}
  if(v.script==='drop'){$('smScene').textContent=dt<0?'Sortant seul':dt<v.sO?'Sortant complet, l\'entrant s\'annonce':dt<v.sB?'Les mélodies du sortant partent':dt<v.tCut?(v.keepVox===false?'Batterie du sortant + annonce de l\'entrant':'Batterie et voix du sortant + annonce de l\'entrant'):dt<v.Lo?'Cut':'Relance : entrant complet';return}
  $('smScene').textContent=!act&&!on1(a.vocals)?'Sortant en instrumental':!act?'Sortant seul':v.tP!=null&&dt>=v.tP&&dt<v.tC?'Percussions seules':dt<v.tC&&!on1(a.vocals)&&on1(b.vocals)?'Voix de l\'entrant sur l\'instrumental du sortant':dt<v.tC&&!on1(a.vocals)?'Sortant instrumental + entrant':dt<v.tC?'Les deux titres':!on1(b.vocals)?'L\'entrant prend la main':'Entrant complet';
}
let legendKey=null;
function stemLegend(pl){
  const el=$('stemLegend');if(!el)return;
  const adm=isAdminView(),key=(pl?.ultra?'ultra':pl&&pl.stemView?'v':pl?'local':'none')+'|'+adm;
  if(key===legendKey)return;legendKey=key;el.replaceChildren();
  if(pl&&pl.stemView&&pl.vox){
    for(const k of STEM_ORDER){const s=document.createElement('span');s.className='stem-key';s.style.setProperty('--c',STEM_COL[k]);s.textContent=STEM_NAME[k];el.append(s)}
    const t=document.createElement('span');t.className='stem-note';t.textContent=adm?'pistes IA appliquées · courbe de volume':'courbe de volume';el.append(t);return}
  if(pl?.ultra){const t=document.createElement('span');t.className='stem-note';t.textContent='Pistes réarrangées · jauges par piste pendant UltraMix';el.append(t);return}
  if(pl){const t=document.createElement('span');t.className='stem-note';t.textContent='Courbe de volume de chaque titre';el.append(t)}
}
$('mixTools')?.addEventListener('toggle',()=>{if($('mixTools').open)drawGraph(S.mix?.res?.plan||null,0)});
let graphCache={plan:undefined,cv:null,w:0,h:0};
function drawGraph(plan,dt){
  if(!$('mixTools')?.open)return;
  const cv=$('mixGraph'),g=cv.getContext('2d'),{w,h,d}=fit(cv);
  if(graphCache.plan!==plan||graphCache.w!==w||graphCache.h!==h){
    const oc=document.createElement('canvas');oc.width=w;oc.height=h;paintGraph(oc.getContext('2d'),plan,w,h,d);graphCache={plan,cv:oc,w,h};
  }
  g.clearRect(0,0,w,h);g.drawImage(graphCache.cv,0,0);
  if(plan&&dt!==0){const x0=10*d,x1=w-10*d,pre=plan.spectralSweep?Math.max(0,-(plan.effects.find(e=>e.type==='exitPrep')?.start??0)):0;g.strokeStyle='#fff';g.lineWidth=d;const x=x0+(x1-x0)*clamp((dt+pre)/(plan.T+pre),0,1);g.beginPath();g.moveTo(x,0);g.lineTo(x,h);g.stroke()}
}
function paintGraph(g,plan,w,h,d){
  if(!plan)return;
  if(plan.scratch){
    const x=t=>10*d+(w-20*d)*t/plan.T;
    g.fillStyle='#192e36';g.fillRect(0,0,w,h);
    g.font=12*d+'px sans-serif';g.fillStyle='#fff';g.fillText('A',9*d,h*.2);g.fillText('B',9*d,h*.7);
    const block=(a,b,side)=>{
      g.fillStyle=side==='A'?'#76ddf8':'#ffa56f';
      g.fillRect(x(a),h*(side==='A'?.26:.76),x(b)-x(a),h*.17);
    };
    block(0,plan.cut?.[0]??plan.relay?.cut[0]??plan.Lo,'A');
    for(const e of plan.effects)block(e.start,e.end,'B');
    block(plan.Lo,plan.T,'B');return;
  }
  if(plan.spectralSweep){
    const T=plan.T,hz=100,x0=10*d,x1=w-10*d,pre=Math.max(0,-(plan.effects.find(e=>e.type==='exitPrep')?.start??0)),X=t=>x0+(x1-x0)*clamp((t+pre)/(T+pre),0,1);
    const top=18*d,mid=h*.51,ft=mid+19*d,bottom=h-8*d;
    const pane=(a,b)=>{g.fillStyle='#1a202d';g.fillRect(x0,a,x1-x0,b-a);g.fillStyle='#344138';g.fillRect(x0,a,X(0)-x0,b-a);g.fillStyle='#2c3850';g.fillRect(X(0),a,X(plan.Lo)-X(0),b-a)};
    pane(0,mid-3*d);pane(mid,h);
    g.font=10*d+'px sans-serif';g.fillStyle='#d9e3ed';g.fillText('Faders A / B',x0+4*d,12*d);g.fillText('Séparation commune · 20 kHz → 25 Hz',x0+4*d,mid+13*d);
    const line=(arr,col,Y,offset=0,dash=[])=>{g.strokeStyle=col;g.lineWidth=2*d;g.lineJoin='round';g.setLineDash(dash);g.beginPath();for(let i=0;i<arr.length;i++){const x=X(offset+i/hz),y=Y(arr[i]);i?g.lineTo(x,y):g.moveTo(x,y)}g.stroke();g.setLineDash([])};
    const Yg=v=>mid-8*d-clamp(v,0,1)*(mid-8*d-top),Yf=f=>bottom-clamp(Math.log(Math.max(25,f)/25)/Math.log(20000/25),0,1)*(bottom-ft);
    for(const [side,col,v] of [['A','#76ddf8',1],['B','#ad95fd',0]]){
      line(new Float32Array(Math.ceil(pre*hz)+1).fill(v),col,Yg,-pre);
      line(viewCurve(plan,side,T,hz),col,Yg);
    }
    const lead=plan.lead?.curves.find(o=>o.target==='A.lpfHz');
    if(lead){const a=sampleCurve(lead.points,plan.lead.P,hz);line(a.slice(Math.max(0,a.length-Math.ceil(pre*hz)-1)),'#76ddf8',Yf,-pre)}
    const pts=autoOf(plan,'A.lpfHz');if(pts)line(sampleCurve(pts,T,hz),'#f5c26b',Yf);
    g.strokeStyle='#ffffff55';g.lineWidth=d;g.setLineDash([3*d,3*d]);g.beginPath();g.moveTo(X(0),16*d);g.lineTo(X(0),h);g.stroke();g.setLineDash([]);
    return;
  }
  const x0=10*d,x1=w-10*d,T=plan.T,X=t=>x0+(x1-x0)*clamp(t/T,0,1),Yg=v=>h-8*d-clamp(v,0,1)*(h-16*d);
  const Yf=f=>h-8*d-clamp((Math.log(f)-Math.log(20))/(Math.log(20000)-Math.log(20)),0,1)*(h-16*d),hz=100;
  g.fillStyle='#1a202d';g.fillRect(x0,0,x1-x0,h);
  g.fillStyle='#2c3850';g.fillRect(X(0),0,Math.max(1,X(plan.Lo)-X(0)),h);
  for(const e of plan.effects||[]){if(!FX_LABEL[e.type])continue;g.fillStyle='#8b78db33';g.fillRect(X(e.start),0,Math.max(1,X(e.end)-X(e.start)),5*d)}
  const line=(arr,col,Y,lw,dash)=>{g.strokeStyle=col;g.lineWidth=lw;g.setLineDash(dash||[]);g.beginPath();for(let i=0;i<arr.length;i++){const x=X(i/hz),y=Y(arr[i]);i?g.lineTo(x,y):g.moveTo(x,y)}g.stroke();g.setLineDash([])};
  const cutoff=(target,col)=>{const pts=autoOf(plan,target);if(pts)line(sampleCurve(pts,T,hz),col,Yf,1.5*d,[5*d,4*d])};
  cutoff('A.lpfHz','rgba(118,221,248,.5)');cutoff('A.hpfHz','rgba(118,221,248,.5)');cutoff('B.hpfHz','rgba(173,149,253,.5)');cutoff('B.lpfHz','rgba(173,149,253,.5)');
  line(viewCurve(plan,'A',T,hz),'#76ddf8',Yg,3*d);
  line(viewCurve(plan,'B',T,hz),'#ad95fd',Yg,3*d);
  if(!plan.ultra&&plan.align&&plan.rate?.points){
    const pts=plan.rate.points,vals=[];for(let i=0;i<=T*hz;i++){const t=i/hz;let r=pts[pts.length-1][1];for(let k=1;k<pts.length;k++)if(t<=pts[k][0]){const a=pts[k-1],b=pts[k];r=a[1]+(b[1]-a[1])*(t-a[0])/Math.max(1e-9,b[0]-a[0]);break}vals.push(plan.tempo.tB*plan.tempo.k*r)}
    const lo=Math.min(...vals),hi=Math.max(...vals);
    if(hi-lo>0.2)line(vals,'#f5c26b99',v=>h-8*d-(clamp((v-lo)/(hi-lo),0,1)*0.9+0.05)*(h-16*d),1.5*d);
  }
}

/* ---------- Rendu général ---------- */
function renderQueue(changed=null){
  const ul=$('queue');$('count').textContent=S.tracks.length+' titre'+(S.tracks.length===1?'':'s');$('emptyLibrary').hidden=S.tracks.length>0;
  const index=changed?S.tracks.indexOf(changed):-1;
  const single=index>=0&&(ul.children.length===S.tracks.length||index===ul.children.length&&index===S.tracks.length-1);
  const batch=single?null:document.createDocumentFragment();
  const lock=inMixSafe()||ultraInside()||S.loading;
  S.tracks.forEach((t,i)=>{
    if(single&&i!==index)return;
    const li=document.createElement('li');li.className='track'+(i===S.cur?' active':'')+(i===S.nextIdx&&i!==S.cur?' next':'');
    const title=document.createElement('div');title.className='name';const meta=document.createElement('div');meta.className='track-meta';
    const b=document.createElement('button');b.type='button';b.textContent=t.analysis?.musicIntelligence?.metadata?.status==='matched'?(t.analysis.musicIntelligence.metadata.artist+' — '+t.analysis.musicIntelligence.metadata.title):t.name;b.onclick=()=>{if(ready(i)&&!S.loading){S.override=null;if(i!==S.cur)S.history.push(S.cur);startTrack(i,0)}};title.append(b);
    const amb=t.analysis&&(t.analysis.grid.tempoMargin<0.08||t.analysis.grid.halfBarAmbiguous);
    const desc=document.createElement('span');desc.className='tag';desc.textContent=(t.status==='busy'?'Analyse…':t.status==='err'?'Illisible':S.played.has(t.id)&&i!==S.cur?'Déjà joué':'Import local')+(t.noMix?' · Original':'')+(amb?' · tempo à confirmer':'');meta.append(desc);
    const cloud=t.analysis?.musicIntelligence;if(cloud){const info=document.createElement('span');info.className='tag';const a=cloud.analysis||{};info.textContent='Essentia'+(Number.isFinite(a.bpm)?' · '+frNum(a.bpm,1)+' BPM':'')+(a.key?' · '+a.key+' '+(a.scale||''):'')+' · '+(cloud.metadata?.status==='matched'?'Identifié':'Non identifié');meta.append(info)}
    if(isAdminView()&&keyTxt(t)!=='—'){const k=document.createElement('span');k.className='tag';k.textContent=keyTxt(t);meta.append(k)}
    const opt=document.createElement('button');opt.type='button';opt.className='track-option';opt.disabled=lock||t.status!=='ok';opt.textContent=t.noMix?'Activer le mix':'Lire sans mix';opt.setAttribute('aria-pressed',String(!!t.noMix));
    opt.onclick=()=>{if(inMixSafe()||ultraInside())return;t.noMix=!t.noMix;rePrep('« lire sans mix » modifié');renderAll()};meta.append(opt);title.append(meta);
    const m=document.createElement('button');m.type='button';m.className='muted bpm-toggle';m.textContent=bpmTxt(t);m.disabled=t.status!=='ok';
    m.title='Toucher pour afficher le double ou la moitié';m.setAttribute('aria-label',bpmTxt(t)+' : toucher pour afficher le double ou la moitié');
    m.onclick=e=>{e.stopPropagation();if(!t.hash||!Number.isFinite(dispBpm(t)))return;const f=bpmFactor(t);ls('bpmX:'+t.hash,String(dispBpm(t)>=110?f/2:f*2));renderAll()};
    const del=document.createElement('button');del.type='button';del.className='remove';del.disabled=t.status==='busy';del.textContent='×';del.setAttribute('aria-label','Retirer '+t.name);del.onclick=()=>removeTrack(i);
    li.append(title,m,del);if(single&&ul.children[i])ul.children[i].replaceWith(li);else (batch||ul).append(li);
  });
  if(batch)ul.replaceChildren(batch);
}
function releaseTrackAssets(t){
  const url=coverCache.get(t)?.url;
  if(url?.startsWith('blob:'))URL.revokeObjectURL(url);
  coverCache.delete(t);pendingTempo.delete(t.hash);t.buffer=null;
}
function removeTrack(i){
  const wasCur=i===S.cur,wasPlaying=S.playing&&!paused;advanceGeneration('remove-track');S.loading=false;
  if(wasCur){stopAll(0.05);advanceGeneration('stop');S.loading=false;S.cur=-1;S.playing=false;S.mix=null}else if(S.cur>i)S.cur--;
  const [t]=S.tracks.splice(i,1);releaseTrackAssets(t);S.played.delete(t.id);S.nextIdx=-1;S.override=null;S.shuffleChoice=null;
  if(!S.tracks.length){status('Ajoute au moins deux titres pour tester AutoMix.')}
  else if(wasCur){S.cur=-1;showIdle()}
  else if(S.cur>=0&&P.srcA){killSched();prepareNext({why:'titre retiré'})}
  renderAll();
}
function updatePairPick(){
  const sel=$('pairPick'),cur=S.tracks[S.cur],choices=document.createDocumentFragment();
  if(!cur||S.nextIdx<0){const o=document.createElement('option');o.value='';o.textContent='Choisir le titre suivant';choices.append(o)}
  S.tracks.forEach((t,i)=>{
    if(i===S.cur||!ready(i))return;
    const sc=cur&&ready(S.cur)&&orderMode()==='smart'?enrichedPairScore(cur.analysis,t.analysis):null,o=document.createElement('option');
    o.value=String(t.id);o.textContent=t.name+(S.played.has(t.id)?' · déjà joué':orderMode()==='smart'&&sc!=null?' · '+sc+'/100':'');o.selected=i===S.nextIdx;choices.append(o);
  });
  sel.replaceChildren(choices);
  const k=cur&&S.nextIdx>=0?pairKey(S.cur,S.nextIdx):null;
  const ts=$('technique'),want=k&&S.pairTech[k]||'';
  if(ts&&ts.options.length<2){for(const [key,tc] of Object.entries(TECHNIQUES)){const o=document.createElement('option');o.value=key;o.textContent=tc.label;ts.append(o)}}
  if(ts)ts.value=want;
}
function showIdle(){
  setTimeout(()=>{void flushTempo()},250);
  const first=S.tracks.findIndex((t,i)=>ready(i));if(first<0)return;
  S.cur=first;P.startPos=0;S.nextIdx=chooseNext();status('Ajoute au moins deux titres pour tester AutoMix.');renderAll();
  if(S.tracks.filter(t=>t.status==='ok').length>=2)status('Sélectionne « Écouter la transition ».');
}
function renderAll(){renderQueue();updatePairPick();renderMix();deckInfo();buttons()}
const inMixSafe=()=>ctx&&P.sched&&P.sched.kind==='mix'&&ctx.currentTime>=(P.sched.tStart??P.sched.tClip)&&ctx.currentTime<P.sched.tSwap;
function buttons(){
  const a=S.tracks[S.cur],b=S.tracks[S.nextIdx],busy=S.loading||S.importing;
  $('play').disabled=!a||S.loading||(S.importing&&!S.playing&&!paused);$('prev').disabled=!a||S.loading;$('next').disabled=!b||S.loading||!ready(S.nextIdx);
  $('tryMix').disabled=!b||busy||ultraInside()||!mixAllowed(S.cur,S.nextIdx);$('seek').disabled=!a||S.loading||inMixSafe()||ultraInside();$('pairPick').disabled=!b||busy||inMixSafe()||ultraInside();
  $('playOrder').disabled=busy||inMixSafe();
  $('play').dataset.playing=String(S.playing);$('play').textContent=S.playing?'❚❚ Pause':'▶ Lecture';
}
const coverCache=new WeakMap();

// Read common ID3 text frames locally, without decoding audio.
function id3CoverTags(buf){
 const u=new Uint8Array(buf),v=new DataView(buf),out={},names={TIT2:'title',TPE1:'artist',TPE2:'albumartist',TALB:'album',TCON:'genre',TRCK:'track',TPOS:'disc',TDRC:'date',TYER:'date',TCOM:'composer',TSRC:'isrc',TT2:'title',TP1:'artist',TP2:'albumartist',TAL:'album'};
 const ascii=(p,n)=>String.fromCharCode(...u.subarray(p,p+n)),ss=p=>((u[p]&127)<<21)|((u[p+1]&127)<<14)|((u[p+2]&127)<<7)|(u[p+3]&127);
 try{if(u.length>=10&&ascii(0,3)==='ID3'&&[2,3,4].includes(u[3])&&!(u[5]&192)){
 const ver=u[3],h=ver===2?6:10,end=Math.min(u.length,10+ss(6));
 for(let p=10;p+h<=end;){const id=ascii(p,ver===2?3:4),n=ver===2?(u[p+3]<<16)|(u[p+4]<<8)|u[p+5]:ver===4?ss(p+4):v.getUint32(p+4),q=p+h,e=q+n;if(!n||e>end)break;
 if(names[id]&&n<16384&&(ver===2||!u[p+9])){const enc=u[q],codec=['windows-1252','utf-16','utf-16be','utf-8'][enc];if(codec)out[names[id]]=new TextDecoder(codec).decode(u.subarray(q+1,e)).replace(/\0/g,' ').trim()}p=e}
 }
 if(u.length>=128&&ascii(u.length-128,3)==='TAG'){const p=u.length-128;for(const [k,o,n] of [['title',3,30],['artist',33,30],['album',63,30],['date',93,4]])if(!out[k])out[k]=new TextDecoder('windows-1252').decode(u.subarray(p+o,p+o+n)).replace(/\0/g,'').trim()}
 }catch{}return out;
}
function localAudioTags(buf,name){
 const tags={...id3CoverTags(buf),...flacCoverTags(buf)};
 if(!tags.artist&&!tags.title){const m=name.replace(/\.[^.]+$/,'').match(/^(.+?)\s+-\s+(.+)$/);if(m){tags.artist=m[1].trim();tags.title=m[2].trim();tags.inferred=true}}
 return tags;
}
function flacCoverTags(buf){
  const u=new Uint8Array(buf),v=new DataView(buf),out={};
  if(u.length<4||String.fromCharCode(...u.subarray(0,4))!=='fLaC')return out;
  for(let p=4;p+4<=u.length;){const n=(u[p+1]<<16)|(u[p+2]<<8)|u[p+3],e=p+4+n;if(e>u.length)break;
    if((u[p]&127)===4){let q=p+4;try{q+=4+v.getUint32(q,true);if(q+4>e)break;const count=v.getUint32(q,true);q+=4;
      for(let i=0;i<count&&q+4<=e;i++){const len=v.getUint32(q,true);q+=4;if(q+len>e)break;if(len<4096){const str=new TextDecoder().decode(u.subarray(q,q+len)),k=str.indexOf('=');const name=str.slice(0,k).toLowerCase();if(k>0&&['artist','albumartist','album','title','genre','date','tracknumber','discnumber','composer','isrc','label'].includes(name))out[name]=str.slice(k+1).trim()}q+=len}
    }catch{}break}if(u[p]&128)break;p=e;
  }return out;
}
function embeddedCover(buf){
  const u=new Uint8Array(buf),v=new DataView(buf),str=(p,n)=>String.fromCharCode(...u.subarray(p,p+n)),ss=p=>((u[p]&127)<<21)|((u[p+1]&127)<<14)|((u[p+2]&127)<<7)|(u[p+3]&127);
  const image=(p,end)=>{if(end-p>5*1024*1024||end<=p)return null;const mime=u[p]===255&&u[p+1]===216?'image/jpeg':u[p]===137&&str(p+1,3)==='PNG'?'image/png':null;return mime?new Blob([u.subarray(p,end)],{type:mime}):null};
  if(str(0,3)==='ID3'&&u.length>=10&&[3,4].includes(u[3])&&!(u[5]&192)){
    const end=Math.min(u.length,10+ss(6));for(let p=10;p+10<=end;){const n=u[3]===4?ss(p+4):v.getUint32(p+4),e=p+10+n;if(!n||e>end)break;
      if(str(p,4)==='APIC'&&!(u[p+9])){let q=p+11;while(q<e&&u[q])q++;q+=2;const enc=u[p+10];if(enc===0||enc===3){while(q<e&&u[q])q++;q++}else{while(q+1<e&&(u[q]||u[q+1]))q+=2;q+=2}const b=image(q,e);if(b)return b}p=e;}
  }
  if(str(0,4)==='fLaC'){for(let p=4;p+4<=u.length;){const type=u[p]&127,n=(u[p+1]<<16)|(u[p+2]<<8)|u[p+3],e=p+4+n;if(e>u.length)break;if(type===6){let q=p+8;try{q+=4+v.getUint32(q);q+=4+v.getUint32(q);q+=16;const len=v.getUint32(q);if(q+4+len<=e)return image(q+4,q+4+len)}catch{}}if(u[p]&128)break;p=e}}
  return null;
}
function renderCoverDiagnostics(){
  const panel=document.getElementById('coverDiagnosticsOutput');if(!panel)return;
  const lines=['Version 2612241442 · pochettes locales uniquement'];
  for(const [deck,t] of [['deckA',S.tracks[S.cur]],['deckB',S.tracks[S.nextIdx]]]){
    lines.push('','--- '+deck+' ---');if(!t){lines.push('Aucun morceau');continue}
    const c=coverCache.get(t),tags=t.coverTags||{},el=document.querySelector('#'+deck+' .disc-center');
    lines.push(t.name,'Format : '+(t.file?.name?.split('.').pop()||'?'),'Artiste : '+(tags.artist||tags.albumartist||'absent'),'Album : '+(tags.album||'absent'),'Titre : '+(tags.title||'absent'),'MBID : '+(t.analysis?.musicIntelligence?.metadata?.mbid||'absent'),'Image : '+(c?.url?'disponible':c?.pending?'recherche en cours':'absente'),'CSS : '+(el&&getComputedStyle(el).backgroundImage.startsWith('url(')?'image appliquée':'disque par défaut'),...(c?.logs||[]));
  }const value=lines.join('\n');if(panel.textContent!==value)panel.textContent=value;
}
function initCoverDiagnostics(){renderCoverDiagnostics()}
function coverFor(t){return t?coverCache.get(t)?.url||null:null}
function paintCover(deck,t){
  const el=document.querySelector('#'+deck+' .disc-center');if(!el)return;
  const url=coverFor(t);el.style.backgroundImage=url?'url("'+url+'")':'';el.style.backgroundSize='cover';el.style.backgroundPosition='center';el.classList.toggle('has-artwork',!!url);el.style.width=url?'96%':'';el.title=!t?'':url?'Pochette intégrée':'Aucune pochette intégrée';
}
function deckInfo(){
  const c=S.tracks[S.cur],n=S.tracks[S.nextIdx];
  displayDecks(c,n,c?keyTxt(c):'');
  paintCover('deckA',c);paintCover('deckB',n);renderCoverDiagnostics();
  $('inName').toggleAttribute('data-track',!!n);$('outName').textContent=c?c.name:'—';$('inName').textContent=n?n.name:'Fin de file';
  if(!inMixSafe()){$('outTempo').textContent=c?bpmTxt(c):'—';$('inTempo').textContent=n?bpmTxt(n):'—'}
  $('current').textContent=c?c.name:'Ondes';
  if('mediaSession' in navigator && typeof MediaMetadata!=='undefined'){
    const matched=c?.analysis?.musicIntelligence?.metadata;
    const tags=c?.coverTags||{};
    const artist=tags.artist||tags.albumartist||(matched?.status==='matched'?matched.artist:'')||'';
    const title=tags.title||(matched?.status==='matched'?matched.title:'')||c?.name||'';
    const key=JSON.stringify([artist,title]);
    if(window.ondesMediaKey!==key){try{
      navigator.mediaSession.metadata=c?new MediaMetadata({title,artist,album:'',artwork:[180,192,512].map(size=>({src:new URL('assets/ondes-papier-'+size+'.png',document.baseURI).href,sizes:size+'x'+size,type:'image/png'}))}):null;
      window.ondesMediaKey=key;
    }catch{}}
  }
  $('trackMeta').textContent=c?.analysis?(isAdminView()?bpmTxt(c)+(keyTxt(c)!=='—'?' · '+keyTxt(c):'')+' · '+(effectiveLUFS(c.analysis)==null?'—':frNum(effectiveLUFS(c.analysis)))+' LUFS · ':bpmTxt(c)+' · ')+time(c.duration):'Bibliothèque vide';
  const p=S.mix?.res?.plan;
  $('source').textContent=p?'Moteur local · clip vérifié':'Moteur local';
  $('state').textContent=S.loading?'Préparation':paused?'Pause':ultraInside()?'UltraMix en cours':inMixSafe()?(P.sched.plan?.scratch?uiPhrase('Cuts · Boucle · Scratch'):'AutoMix en cours'):gmInside()?'GrandMix en cours':S.playing?'Lecture':'Prêt à mixer';
}

/* ---------- Boucle d'affichage ---------- */
const rateAtT=(pts,t)=>{let r=pts[pts.length-1][1];for(let k=1;k<pts.length;k++)if(t<=pts[k][0]){const a=pts[k-1],b=pts[k];r=a[1]+(b[1]-a[1])*(t-a[0])/Math.max(1e-9,b[0]-a[0]);break}return r};
// La vitesse de correction de B varie à l'intérieur d'une mesure. La
// multiplier par le BPM moyen de tout le titre simule un décalage, même
// lorsque la vérification des frappes a confirmé le tempo commun.
function deckTempos(p,elapsed){
  const v=p.verifier,waiting=elapsed<(p.bDelay||0);
  const target=v?.tempo?.targetBPM;
  if(!waiting&&elapsed<p.Lo&&p.align&&!p.continuity&&v?.passed&&v.align?.measured&&
      Number.isFinite(v.align.maxResidualMs)&&v.align.maxResidualMs<=CONFIG.verify.maxAlignMs&&
      Number.isFinite(target)&&target>0){
    return {a:target,b:target/(p.tempo.k||1),common:true};
  }
  const aRate=elapsed<0&&p.preSec?rateAtT(leadRatePoints(p.preSec,p.aRate?.rA??1),elapsed+p.preSec):(p.aRate?.rA??1);
  const bRate=!waiting&&p.align?rateAtT(p.rate.points,Math.max(0,elapsed-(p.bDelay||0)+(p.advanceSec||0))):1;
  return {a:p.tempo.tA*aRate,b:p.tempo.tB*bRate,waiting};
}
let lastDeck=0;
let lastPaint=0;
function frame(){
  requestAnimationFrame(frame);
  syncPlayback();
  // affichage limité : 30 images/s pendant le mélange, 10 pendant la lecture, 4 à l'arrêt (moins de calcul, moins de chaleur)
  {const nowP=performance.now(),every=inMixSafe()?33:S.playing?100:250;if(nowP-lastPaint<every-4)return;lastPaint=nowP}
  const a=S.tracks[S.cur],sc=P.sched,inside=inMixSafe();
  if(ctx&&inside&&sc?.kind==='mix')recordAutoMix(sc,ctx.currentTime);
  const slot=GMS.sched;
  if(ctx&&slot?.prepared&&!slot.prepared.counted)recordGrandMix(slot,slot.prepared,ctx.currentTime);
  const lock=inside||ultraInside()||S.loading;if(lock!==lastLock){lastLock=lock;buttons();for(const el of document.querySelectorAll('.track-option'))el.disabled=lock}
  $('grandMix').disabled=lock||ultraOn();$('ultraMix').disabled=lock||!ultraAllowed();$('incomingMelody').disabled=lock||!gmOn()||!cloudUrl();$('mixEnabled').disabled=lock;$('repeatPlaylist').disabled=lock;
  const availability=$('ultraAvailability');
  if(availability){
    const reason=!gmAllowed()?'UltraMix : accès IA indisponible sur ce compte.':!cloudUrl()?'UltraMix local · rythmes sans séparation cloud':lock?'UltraMix : modifiable après la préparation ou la transition.':'';
    if(availability.textContent!==reason)availability.textContent=reason;
    availability.hidden=!ultraAdmin()||!reason;
  }
  const summary=$('mixSummary');
  if(summary){
    const auto=mixEnabled()?(inside?'en cours':P.sched?.kind==='mix'?'prêt':S.loading?'préparation':'activé'):'désactivé';
    const note=String(GMS.note||'');
    const echo=P.sched?.plan?.vocalEcho;
    const echoing=echo?.length&&ctx&&ctx.currentTime>=P.sched.tStart+echo[0].start&&ctx.currentTime<P.sched.tStart+echo.at(-1).end;
    const grand=!gmAllowed()?'indisponible sur ce compte':!gmOn()?'désactivé':P.sched?.plan?.scratch?(inside?'en cours':'programmé'):
      echoing?uiPhrase(P.sched.plan.vocalResponse?'Boucle vocale · Scratch':'Écho de sortie'):gmInside()?'en cours':P.sched?.res?.leadPlayed&&!GMS.sched?'terminé':
      GMS.sched?(GMS.sched.gm.gestureEnd!=null&&ctx?.currentTime>=GMS.sched.audibleStart+GMS.sched.gm.gestureEnd?'terminé':'programmé'):
      /^Préparation/.test(note)||(!P.sched&&P.srcA&&S.nextIdx>=0&&mixEnabled()&&S.loading)?'préparation':
      !note||/^(Activé|Annonce locale activée)/.test(note)?'activé':'non retenu';
    const reason=/accord insuffisant|tonalités|dissonan/i.test(note)?'harmonie incompatible':
      /trop tard|temps de préparation|délai/i.test(note)?'temps de préparation insuffisant':
      /préambule|intro/i.test(note)?'introduction trop courte':
      /grille|tempo incompatible|calage non mesurable|pulsation/i.test(note)?'rythme incertain':
      /sépar|serveur|cloud/i.test(note)?'séparation indisponible':
      /batterie|percussions|frappe|appuis/i.test(note)?'batterie non isolée':'';
    const enhancement='GrandMix';
    const label='AutoMix · '+auto+(gmAllowed()?'  |  '+enhancement+' · '+grand+(reason&&grand==='non retenu'?' · '+reason:''):'');
    const response=sc?.plan?.response||sc?.res?.grandMixPrepared?.gm?.vocalLead?.response&&
      (gmInside()||echoing||ctx&&ctx.currentTime<sc.tStart);
    const actual=response?'Boucle vocale · Scratch':sc?.plan?.scratch?'Cuts · Boucle · Scratch':ultraOn()?'UltraMix · '+(P.ultra?(ultraInside()?'en cours · AutoMix prêt':'programmé · AutoMix prêt'):ultraNote.replace(/^UltraMix\s*·?\s*/,'')||'activé · AutoMix en repli'):label;
    const translated=uiPhrase(actual);if(summary.textContent!==translated)summary.textContent=translated;
  }
  if(!a){displayClock({});const live=$('liveMixInfo');if(live&&live.textContent!==uiPhrase('Tempo de lecture : —'))live.textContent=uiPhrase('Tempo de lecture : —');for(const id of ['wave','waveB']){const c=$(id);c.getContext('2d').clearRect(0,0,c.width,c.height)}
    $('gainA').style.width='0%';$('gainB').style.width='0%';$('mixProgress').value=0;$('elapsed').textContent='0:00';$('duration').textContent='0:00';$('seek').value=0;
    for(const id of ['deckA','deckB']){$(id).style.setProperty('--level','0');$(id).style.setProperty('--rotation','0deg');$(id).classList.remove('disc-spinning')}return}
  let pos=S.playing||paused?curPos():P.startPos||0,dt=0,va=S.playing||paused?1:0,vb=0,bPos=0,tempos;
  const m=S.mix,pl=m?.res.plan,nxt=S.tracks[S.nextIdx];
  if(inside&&sc.plan.scratch){
    const p=sc.plan;dt=ctx.currentTime-sc.tClip;
    const state=scratchPosition(p,dt);
    va=state.va;vb=state.vb;bPos=state.bPos;pos=p.clipStart+Math.min(dt,p.Lo);
    $('transitionPhase').textContent=paused?'En pause':uiPhrase(state.phase);
    $('transitionClock').textContent=time(dt)+' / '+time(p.T);
    $('mixProgress').value=clamp(dt/p.T,0,1);setCycle('En cours');drawGraph(p,dt);
  }else if(inside){
    const p=sc.plan;dt=ctx.currentTime-sc.tClip;
    const ia=Math.max(0,Math.min(sc.aG.length-1,Math.round(dt*sc.hz))),ib=Math.max(0,Math.min(sc.bG.length-1,Math.round(dt*sc.hz)));va=sc.aG[ia];vb=sc.bG[ib];
    pos=dt<0&&p.clipStart!=null?p.clipStart+leadSourceOffset(p.preSec,p.aRate?.rA??1,dt+p.preSec):Math.min(p.exit.time+dt*(p.aRate?p.aRate.rA:1),p.exit.time+p.Lo*(p.aRate?p.aRate.rA:1));
    const elapsedB=Math.max(0,dt-(p.bDelay||0)+(p.advanceSec||0));bPos=p.entry.time+integrate(p.rate.points,elapsedB);
    tempos=deckTempos(p,dt);
    const reply=p.vocalResponse&&dt<0&&p.vocalEcho?.find(e=>e.start<=dt+p.preSec&&dt+p.preSec<e.end);
    $('transitionPhase').textContent=paused?'En pause':reply?uiPhrase(scratchLabel(reply)):phaseLabel(p,dt);$('transitionClock').textContent=time(dt)+' / '+time(p.T);$('mixProgress').value=clamp(dt/p.T,0,1);
    setCycle('En cours');drawGraph(p,dt);
    $('outTempo').textContent=playedTempo(a,tempos.a*bpmFactor(a));
    $('inTempo').textContent=playedTempo(nxt,tempos.b*bpmFactor(nxt));
  }else if(P.sched&&P.srcA&&S.playing&&pl){
    const tL=P.sched.tClip-ctx.currentTime;$('transitionPhase').textContent='Plan préchargé';$('transitionClock').textContent=tL>0?'dans '+time(tL):'—';$('mixProgress').value=0;
  }else if(P.sched&&P.sched.kind==='gapless'&&ctx){$('transitionPhase').textContent='Enchaînement sans mélange';$('transitionClock').textContent='dans '+time(P.sched.tSwap-ctx.currentTime);$('mixProgress').value=0}
  // Le tempo joué suit la courbe de vitesse du rendu pendant le raccord.
  const live=$('liveMixInfo');
  if(live){
    let label='Tempo de lecture : '+bpmTxt(a);
    if(ultraInside()){
      const u=P.ultra,elapsed=ctx.currentTime-u.t0,block=u.plan.blocks.find(b=>elapsed>=b.out[0]&&elapsed<b.out.at(-1));
      const scene={intro:'Introduction',montee:'Montée','temps-fort':'Temps fort',respiration:'Respiration',relance:'Relance',retour:'Retour à A'}[block?.scene]||'Retour à A';
      const fx=u.gestureLabelAt(elapsed);
      const note=(u.plan.local?'UltraMix local · '+ultraPatternName(u.plan.pattern)+' · '+u.plan.donors[0].name:
        'UltraMix · '+(u.plan.adaptive?'':ultraResultLabel(u.plan)+' · ')+scene+' · '+ultraParts(u.plan,block,elapsed))+
        ' · '+time(elapsed)+' / '+time(u.plan.T)+(fx?' · '+fx:'')+' · AutoMix prêt';
      if(ultraNote!==note)ultraInfo(note);
      label='UltraMix · '+bpmTxt(a)+' · '+(u.plan.local?'Rythme local':scene);
    }else if(inside&&sc.plan?.scratch){
      const p=sc.plan,beat=dt<p.Lo?p.beatSec:p.bBeat;
      label=scratchPosition(p,dt).phase+(beat>0?' · '+frNum(60/beat,1)+' BPM':'');
    }else if(inside&&tempos){
      const av=playedTempo(a,tempos.a*bpmFactor(a)),bv=playedTempo(nxt,tempos.b*bpmFactor(nxt));
      label=tempos.common?'Raccord · '+av:dt>=sc.plan.Lo?'Raccord · B '+bv:
        'Raccord · A '+av+' · B '+(tempos.waiting?'en attente':bv);
    }else if(gmInside())label+=' · GrandMix en cours';
    label=uiPhrase(label);if(live.textContent!==label)live.textContent=label;
  }
  for(const v of fxViews){const act=inside&&!paused&&dt>=v.e.start&&dt<v.e.end;if(act!==v.active){v.active=act;v.el.classList.toggle('active',act);v.el.setAttribute('aria-current',String(act))}}
  $('gainA').style.width=Math.round(100*clamp(va,0,1))+'%';$('gainB').style.width=Math.round(100*clamp(vb,0,1))+'%';
  $('deckA').style.setProperty('--level',String(clamp(va,0,1)));$('deckB').style.setProperty('--level',String(clamp(vb,0,1)));
  $('deckA').classList.toggle('disc-spinning',S.playing&&!paused);$('deckB').classList.toggle('disc-spinning',S.playing&&!paused&&inside&&vb>0.001);
  const d=a.duration||1;if(+$('seek').max!==d)$('seek').max=d;if(!S.seeking)$('seek').value=pos;
  displayClock({now:ctx?.currentTime||0,active:mixEnabled(),current:a,next:nxt,pos,bPos,va,vb,gm:GMS.sched,ultra:P.ultra,sc,playing:S.playing&&!paused,format:time});
  $('elapsed').textContent=time(pos);$('duration').textContent=time(d);
  const ovA=pl&&m.i===S.cur?waveOverlay(pl,'A'):null,ovB=pl&&nxt&&m.j===S.nextIdx?waveOverlay(pl,'B'):null;
  drawWave($('wave'),a,pos,'#76ddf8',pl&&m.i===S.cur?pl.exit.time:null,pl&&m.i===S.cur?pl.exit.time+(pl.scratch?pl.Lo:pl.T):null,ovA);drawGmBand($('wave'),a);
  if(nxt)drawWave($('waveB'),nxt,inside?bPos:null,'#ad95fd',pl?pl.entry.time:null,pl?pl.entry.time+pl.inputSpan:null,ovB);else{const c=$('waveB');c.getContext('2d').clearRect(0,0,c.width,c.height)}
  renderGm();gmLive();stemLegend(pl);stemMeter(ultraInside()?P.ultra.meter||(P.ultra.meter={ultra:P.ultra.plan}):inside?sc.plan:null,ultraInside()?ctx.currentTime-P.ultra.t0:dt,va,vb,(inside||ultraInside())&&!paused); // jauges en direct pendant la transition (aussi pour les clients, sans mention de l'IA)
  const now=performance.now();if(now-lastDeck>400){lastDeck=now;deckInfo()}
}

/* ---------- Export du clip de transition (.zip contenant un WAV) ---------- */
const DL={save:async({filename,data})=>{const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)}};
function wav(buf,prefix=null,prefixGain=1){
  if(prefix&&prefix.sampleRate!==buf.sampleRate)throw Error('Fréquences audio incompatibles');
  const n=(prefix?.length??0)+buf.length,ch=2,sr=buf.sampleRate,out=new DataView(new ArrayBuffer(44+n*ch*2)),w=(o,s)=>{for(let i=0;i<s.length;i++)out.setUint8(o+i,s.charCodeAt(i))};
  w(0,'RIFF');out.setUint32(4,36+n*ch*2,true);w(8,'WAVEfmt ');out.setUint32(16,16,true);out.setUint16(20,1,true);out.setUint16(22,ch,true);out.setUint32(24,sr,true);out.setUint32(28,sr*ch*2,true);out.setUint16(32,ch*2,true);out.setUint16(34,16,true);w(36,'data');out.setUint32(40,n*ch*2,true);
  let o=44;
  // Écrire les deux segments dans le WAV sans recopier les tampons de lecture.
  function append(audio,gain){
    const L=audio.getChannelData(0),R=audio.getChannelData(Math.min(1,audio.numberOfChannels-1));
    for(let i=0;i<audio.length;i++){
      out.setInt16(o,Math.round(clamp(L[i]*gain,-1,1)*32767),true);
      out.setInt16(o+2,Math.round(clamp(R[i]*gain,-1,1)*32767),true);
      o+=4;
    }
  }
  if(prefix)append(prefix,prefixGain);
  append(buf,1);
  return new Uint8Array(out.buffer);
}
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(u){let c=0xFFFFFFFF;for(let i=0;i<u.length;i++)c=CRC[(c^u[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0}
function zipStore(name,data){
  const nm=new TextEncoder().encode(name),crc=crc32(data),sz=data.length,d=new Date(),tm=(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1),dt=((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate();
  const lh=new DataView(new ArrayBuffer(30));lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);lh.setUint16(6,0x0800,true);lh.setUint16(8,0,true);lh.setUint16(10,tm,true);lh.setUint16(12,dt,true);lh.setUint32(14,crc,true);lh.setUint32(18,sz,true);lh.setUint32(22,sz,true);lh.setUint16(26,nm.length,true);lh.setUint16(28,0,true);
  const ch=new DataView(new ArrayBuffer(46));ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);ch.setUint16(8,0x0800,true);ch.setUint16(10,0,true);ch.setUint16(12,tm,true);ch.setUint16(14,dt,true);ch.setUint32(16,crc,true);ch.setUint32(20,sz,true);ch.setUint32(24,sz,true);ch.setUint16(28,nm.length,true);ch.setUint32(42,0,true);
  const cdOff=30+nm.length+sz,cdSize=46+nm.length,eo=new DataView(new ArrayBuffer(22));eo.setUint32(0,0x06054b50,true);eo.setUint16(8,1,true);eo.setUint16(10,1,true);eo.setUint32(12,cdSize,true);eo.setUint32(16,cdOff,true);
  return new Blob([lh,nm,data,ch,nm,eo]);
}
async function exportClip(){
  const m=S.mix;if(!m||!DL)return;
  // Le début de la rampe est déjà dans le clip. Seul le préfixe intégré
  // s'arrête exactement au premier échantillon de ce clip.
  const prepared=m.res.grandMixPrepared;
  if((m.res.plan.grandMixIntegrated||m.res.plan.grandMixJoined||prepared)&&
     (!gmOn()||!prepared?.owner||prepared.owner!==cacheUid()||
      prepared.i!==m.i||prepared.j!==m.j||m.i!==S.cur||m.j!==S.nextIdx)){
    status('Export impossible. Relance le mix avec le compte et les titres actifs.',true);return;
  }
  const prefix=prepared?.kind==='integrated'?prepared.buffer:null;
  const gain=prefix&&!prepared.gainApplied?(P.baseGain??1):1;
  const safe=s=>s.replace(/[^\p{L}\p{N} ._-]/gu,'').slice(0,40).trim();
  const base='Transition '+safe(S.tracks[m.i].name)+' vers '+safe(S.tracks[m.j].name);
  try{await DL.save({filename:base+'.zip',data:zipStore(base+'.wav',wav(m.res.buffer,prefix,gain))});status('Clip enregistré (WAV dans un .zip).')}
  catch(e){status(e&&e.code==='declined'?'Export annulé.':'Export impossible : '+(e&&e.message||e),!(e&&e.code==='declined'))}
}

/* ---------- Événements ---------- */

/* Playlists locales, isolées par compte. Les fichiers restent sur cet appareil. */
const playlistDB=()=>new Promise((resolve,reject)=>{const q=indexedDB.open('ondes-playlists',1);q.onupgradeneeded=()=>q.result.createObjectStore('lists',{keyPath:'id'});q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});
async function playlistOp(mode,action){const db=await playlistDB();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('lists',mode),q=action(tx.objectStore('lists'));tx.oncomplete=()=>resolve(q.result);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)})}finally{db.close()}}
function playlistOwner(){return ACC.user?.id||null}
function playlistPanel(){
 const panel=document.createElement('section');panel.className='ondes-playlist-panel';panel.style.cssText='display:flex;flex-direction:column;gap:10px;min-width:0;width:100%;max-width:100%;box-sizing:border-box;margin-top:16px;overflow:hidden';
 const title=document.createElement('strong');title.textContent='Mes playlists';panel.append(title);
 const nameInput=document.createElement('input');nameInput.placeholder='Nom de la playlist';nameInput.setAttribute('aria-label','Nom de la playlist');nameInput.maxLength=100;panel.append(nameInput);
 const select=document.createElement('select');select.setAttribute('aria-label','Playlist enregistrée');panel.append(select);select.style.cssText='display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;font-size:16px';
 const actions=document.createElement('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;min-width:0';panel.append(actions);
 const note=document.createElement('p');note.className='muted';note.textContent='Sauvegarde locale sur cet appareil.';note.setAttribute('role','status');
 const refresh=async()=>{const owner=playlistOwner();const rows=owner?(await playlistOp('readonly',s=>s.getAll())).filter(p=>p.owner===owner):[];const previous=select.value;select.replaceChildren(new Option('Choisir une playlist',''));for(const p of rows.sort((a,b)=>a.name.localeCompare(b.name)))select.add(new Option(p.name+' · '+p.files.length+' titres',p.id));if(rows.some(p=>p.id===previous))select.value=previous;};
 const run=fn=>async()=>{try{if(!playlistOwner()||!accountActive())throw Error('Connecte-toi avec un accès actif.');await fn()}catch(e){note.textContent='Playlist : '+(e?.name==='QuotaExceededError'?'espace de stockage insuffisant sur cet appareil.':e.message||e)}};
 const selected=async()=>{const p=await playlistOp('readonly',s=>s.get(select.value));if(!p||p.owner!==playlistOwner())throw Error('Choisis une playlist.');return p};
 const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.style.cssText='flex:1 1 120px;min-width:0;padding:10px 12px;font-size:14px';b.onclick=run(fn);actions.append(b)};
 button('Enregistrer',async()=>{if(S.importing||!S.tracks.length)throw Error('Ajoute des titres et attends la fin de leur analyse.');const name=nameInput.value.trim();if(!name){nameInput.focus();throw Error('Saisis un nom de playlist avant d’enregistrer.')}const p={id:crypto.randomUUID(),owner:playlistOwner(),name:name.trim().slice(0,100),files:S.tracks.filter(t=>t.status==='ok').map(t=>t.file)};if(!p.files.length)throw Error('Aucun titre prêt.');await playlistOp('readwrite',s=>s.put(p));await refresh();select.value=p.id;nameInput.value='';note.textContent='Playlist enregistrée sur cet appareil.'});
 button('Charger',async()=>{const p=await selected();if(S.importing)throw Error('Import en cours.');if(S.tracks.length&&!confirm(window.OndesLanguage?.text('Remplacer la bibliothèque actuelle ?')??'Remplacer la bibliothèque actuelle ?'))return;advanceGeneration('playlist-load');stopAll();S.loading=false;S.playing=false;S.cur=-1;S.nextIdx=-1;S.mix=null;S.tracks.forEach(releaseTrackAssets);S.tracks=[];S.history=[];S.played.clear();S.override=null;S.shuffleChoice=null;STEM_MEMO.clear();GMS.chroma.clear();await addFiles(p.files);diagnostic('playlist-loaded',{count:S.tracks.length});note.textContent='Playlist chargée : '+p.name});
 const extra=document.createElement('details');extra.style.cssText='width:100%;min-width:0';const summary=document.createElement('summary');summary.textContent='Options de playlist';summary.style.cssText='cursor:pointer;font-size:14px;padding:8px 0';extra.append(summary);panel.append(extra);
 button('Supprimer',async()=>{const p=await selected();if(!confirm(window.OndesLanguage?.text('Supprimer la playlist {name} ?', {name:p.name})??('Supprimer la playlist '+p.name+' ?')))return;await playlistOp('readwrite',s=>s.delete(p.id));await refresh();note.textContent='Playlist supprimée.'});const del=actions.lastElementChild;actions.removeChild(del);del.style.cssText='width:100%;max-width:180px;padding:8px 12px;font-size:14px';extra.append(del);
 note.style.cssText='margin:0;font-size:12px;overflow-wrap:anywhere';panel.append(note);$('import').parentElement.after(panel);select.addEventListener('focus',()=>refresh().catch(e=>{note.textContent='Playlist : '+(e.message||e)}));refresh().catch(()=>{});
}
playlistPanel();
const diagButton=document.createElement('button');diagButton.type='button';diagButton.textContent='Exporter les diagnostics';diagButton.onclick=()=>{diagnostic('export');const url=URL.createObjectURL(new Blob([JSON.stringify(diagRows,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='ondes-diagnostics.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};$('accountStatus')?.parentElement?.append(diagButton);

const fileIn=$('files');
// Le sélecteur natif est directement dans le bouton visuel : indispensable sur iOS/PWA.
for(const b of $('gmFeedback').querySelectorAll('[data-gm-role]'))b.onclick=()=>voteGm(b.dataset.gmRole,Number(b.dataset.v));
$('voteGood').onclick=()=>vote(1);$('voteBad').onclick=()=>vote(-1);
$('learnShare').onchange=()=>{const uid=learningUid();if(!uid)return;ls('learnShare-'+uid,$('learnShare').checked?'1':'0');renderLearn();if(shareLearning(uid))queueFlush()};
$('learnEnabled').addEventListener('change',()=>{learn.enabled=$('learnEnabled').checked;saveLearn();if(!learn.enabled)ultraReview=null;syncUltraPanel();previewMemo.clear();renderLearn();rePrep('apprentissage activé/désactivé')});

fileIn.onchange=()=>{if(fileIn.files.length)addFiles([...fileIn.files]);fileIn.value=''};
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{e.preventDefault();if(e.dataTransfer?.files?.length)addFiles(e.dataTransfer.files)});
$('play').onclick=()=>togglePlay();$('next').onclick=nextTrack;$('prev').onclick=prevTrack;$('tryMix').onclick=tryMix;$('exportClip').onclick=exportClip;
$('seek').addEventListener('input',()=>{S.seeking=true});
$('seek').addEventListener('change',()=>{S.seeking=false;seekTo(+$('seek').value)});
const rePrep=(why='réglage modifié')=>{if(inMixSafe()||ultraInside()){status('Réglage enregistré pour la prochaine transition');return}if(S.cur>=0&&P.srcA){prepareNext({why})}else if(S.cur>=0){S.nextIdx=chooseNext();renderAll()}};
$('gmBars').addEventListener('change',()=>{ls('gmBars',$('gmBars').value);rePrep('durée GrandMix modifiée')});
$('djFxMode').addEventListener('change',()=>{ls('djFxMode',$('djFxMode').value);previewMemo.clear();rePrep('gestes DJ modifiés')});
$('mixEnabled').addEventListener('change',()=>{if(!$('mixEnabled').checked&&$('ultraMix').checked){$('ultraMix').checked=false;ultraInfo('')}ls('mix',$('mixEnabled').checked?'1':'0');rePrep('AutoMix activé/désactivé')});
$('playOrder').addEventListener('change',()=>{ls('order',$('playOrder').value);S.override=null;S.shuffleChoice=null;rePrep('ordre de lecture modifié')});
$('repeatPlaylist').addEventListener('change',()=>{ls('repeat',repeatOn()?'1':'0');S.shuffleChoice=null;rePrep('répétition modifiée')});
$('grandMix').addEventListener('change',()=>{const on=$('grandMix').checked;if(on&&$('ultraMix').checked){$('ultraMix').checked=false;ultraInfo('')}ls('grandMix',on?'1':'0');
  if(on){GMS.note=cloudUrl()?'':'Annonce locale activée, sans séparation IA.';rePrep('GrandMix activé');if(!S.playing){GMS.note='Activé : une annonce du titre suivant sera préparée.';warmPlaylistChroma()}renderGm(true)}
  else{$('incomingMelody').checked=false;ls('incomingMelody','0');gmKill();GMS.note='';rePrep('GrandMix désactivé');renderGm(true)}});
$('ultraStyle').addEventListener('change',()=>{
  if(!ultraAdmin())return;
  const style=$('ultraStyle').value;
  writeUltraPrefs({style:Object.hasOwn(ULTRA_STYLES,style)?style:'auto'});syncUltraPanel();
  status('Réglage enregistré pour la prochaine transition');
});
$('ultraEffects').addEventListener('change',e=>setUltraExclusion(e.target.value,e.target.checked));
$('ultraTarget').addEventListener('change',syncUltraPanel);
$('ultraNever').onclick=()=>rateUltra('never');
$('ultraUp').onclick=()=>rateUltra(1);
$('ultraDown').onclick=()=>rateUltra(-1);
$('ultraMix').addEventListener('change',()=>{
  const on=$('ultraMix').checked;
  if(!ultraAdmin()||(on&&!ultraAllowed())){$('ultraMix').checked=false;ultraInfo('');return}
  if(on){$('grandMix').checked=false;ls('grandMix','0');$('incomingMelody').checked=false;ls('incomingMelody','0');$('mixEnabled').checked=true;ls('mix','1');gmKill();ultraInfo('UltraMix activé · objectif 60 s de mix · 90 s maximum · AutoMix en repli')}
  else ultraInfo('');
  rePrep(on?'UltraMix activé':'UltraMix désactivé');
});
$('incomingMelody').addEventListener('change',()=>{
  const on=$('incomingMelody').checked;ls('incomingMelody',on?'1':'0');
  if(on&&(!gmOn()||!cloudUrl())){$('incomingMelody').checked=false;ls('incomingMelody','0');return}
  if(on&&!S.playing)warmPlaylistChroma();
  if(!on&&!gmOn())gmKill();
  GMS.note='';rePrep(on?'mélodie anticipée activée':'mélodie anticipée désactivée');renderGm(true)
});
$('pairPick').addEventListener('change',()=>{const v=$('pairPick').value,cur=S.tracks[S.cur];S.override=v&&cur?{from:cur.id,to:+v}:null;rePrep('titre suivant choisi')});
$('reset').onclick=()=>{stopAll(0.05);advanceGeneration('stop');S.loading=false;S.played.clear();S.history=[];S.finishes=finishState();S.previewFinishes=null;ls('dj-finishes','');S.recentEntries=[];clearPreviewHistory();S.recentEntryVariant=null;S.recentTechniques=[];S.recentProfiles=[];S.recentGesturePairs=[];GMS.recentVariants=[];GMS.recentRemixes=[];GMS.recentCombinations=[];GMS.recentPlacements=[];GMS.recentPatterns=[];GMS.recentVocalCuts=[];GMS.recentUltraProfiles=[];GMS.recentUltraDonors=[];ultraInfo('');saveDiversity();S.override=null;S.mix=null;S.nextIdx=-1;S.playing=false;S.cur=-1;P.startPos=0;paused=false;S.shuffleChoice=null;showIdle();renderAll();status('Prêt à mixer')};
// Locale changes only refresh the displayed account dates. No account or audio state changes.
document.addEventListener('ondes:language',()=>{if(ACC.user&&ACC.access)displayAccountLabel()});
document.addEventListener('keydown',e=>{if(e.code==='Space'&&!/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(document.activeElement?.tagName||'')){e.preventDefault();togglePlay()}});
// préférences mémorisées
S.finishes=finishState(ls('dj-finishes'));
{const o=ls('order')==='shuffle'?'smart':ls('order');if(o&&['sequence','smart'].includes(o))$('playOrder').value=o;
 $('gmBars').value='8';
 const fx=ls('djFxMode');if([...$('djFxMode').options].some(o=>o.value===fx))$('djFxMode').value=fx;else ls('djFxMode','auto');
 const r=ls('repeat');if(r!==null)$('repeatPlaylist').checked=r==='1';$('grandMix').checked=ls('grandMix')==='1';if(!$('grandMix').checked)ls('incomingMelody','0');if(ls('mix')==='0')$('mixEnabled').checked=false;$('ultraMix').checked=false;}
renderLearn();renderAll();showNone('Aucun titre restant');
showGate('wait');
import('./account.js?v=2612241645').then(async m=>{A=m;bindAccount();window.ondesAuthReady=true;await A.loadPublicConfig();return refreshAccess()}).catch(e=>{console.error(e);showGate('wait');gateMsg('Serveur Ondes injoignable. Vérifie ta connexion puis recharge la page.',true)});status('Ajoute au moins deux titres pour tester AutoMix.');
requestAnimationFrame(frame);
window.__onde={S,P,GMS,get ctx(){return ctx},get masterIn(){return masterIn},startTrack,tryMix,prepareNext,togglePlay,CONFIG};








initCoverDiagnostics();

if('mediaSession' in navigator){
  for(const [action,id] of [['nexttrack','next'],['previoustrack','prev'],['play','play'],['pause','play']]){
    try{navigator.mediaSession.setActionHandler(action,()=>{const b=$(id);if(!b||b.disabled)return;const playing=S.playing&&!paused;if(action==='play'&&playing||action==='pause'&&!playing)return;b.click();});}catch{}
  }
}
