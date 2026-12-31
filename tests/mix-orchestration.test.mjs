import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
function harness({gm=true,ultra=false,remaining=60,abort=false,fail=false}={}){
 const events=[],base={upgrade:()=>{},plan:{}},ac=new AbortController();
 const s=vm.createContext({P:{gen:1,sched:{tStart:remaining}},ctx:{currentTime:0},S:{mix:{res:base}},GMS:{upgradeMs:0},gmOn:()=>gm,ultraOn:()=>ultra,prepareUltraMix:async()=>{events.push('ultra');if(fail)throw Error('offline')},
   prepareGrandMix:async()=>{events.push('grandmix');if(abort)ac.abort();if(fail)throw Error('offline')},
   upgradeWithStems:async()=>events.push('upgrade'),diagnostic:()=>{},prepLog:()=>{},performance});
 vm.runInContext(section('async function enrichPreparedMix(', '/* ---------- GrandMix')+';this.enrich=enrichPreparedMix',s);
 return {s,events,base,ac};
}
test('AutoMix classique ne lance aucune séparation ; GrandMix reste indépendant',async()=>{
 for(const gm of [true,false]){
  const h=harness({gm});await h.s.enrich(h.base,1,h.ac.signal,{});
  assert.deepEqual(h.events,gm?['grandmix']:[]);assert.equal(h.base.upgrade,null);
  assert.equal(h.s.S.mix.res,h.base);
 }
});
test('annulation, manque de temps ou échec de GrandMix ne détruisent pas la transition vérifiée',async()=>{
 for(const opts of [{abort:true},{remaining:5},{fail:true}]){
  const h=harness(opts);await h.s.enrich(h.base,1,h.ac.signal,{});
  assert.deepEqual(h.events,['grandmix']);assert.equal(h.base.upgrade,null);assert.equal(h.s.S.mix.res,h.base);
 }
});
test('cache des séparations : empreinte complète, qualité distincte et données Float32 bit pour bit',async()=>{
 const s=vm.createContext({Float32Array,MAX_ENTRY_BYTES:48*1024*1024,STEM_MODEL_REV:'test',ACC:{user:{id:'test'}},ls:()=>null,sha256:async x=>Buffer.from(await webcrypto.subtle.digest('SHA-256',x)).toString('hex')});
 vm.runInContext(section('const STEM_MEMO=', 'let stemsRuns=')+';this.fp=stemFp;this.put=stemToMemo;this.get=stemFromMemo;this.memo=STEM_MEMO;',s);
 const a=new Float32Array(400).fill(.12345678),b=a.slice(),c=a.slice();c[3]+=.00001;
 const k=await s.fp(a,b,44100,'pro');
 assert.notEqual(k,await s.fp(c,b,44100,'pro'));assert.notEqual(k,await s.fp(a,b,44100,'haute'));
 const r={vocals:{L:a,R:b}};s.put(k,r);assert.deepEqual(s.get(k),r);
 s.put('oversized',{vocals:{L:new Float32Array(5*1024*1024),R:new Float32Array(5*1024*1024)}});assert.equal(s.get('oversized'),null);
 s.put('two',r);s.put('three',r);assert.equal(s.memo.size,2);assert.equal(s.get(k),null);
});
test('un échec de construction du nouveau graphe garde le mix déjà programmé',()=>{
 const old={kind:'mix'},res={buffer:{length:100},plan:{clipStart:5,preSec:0,T:1},resume:0};
 let stopped=false,disconnected=false,kills=0;
 const source={connect(){},start(){},stop(){stopped=true},disconnect(){disconnected=true}};
 const s=vm.createContext({S:{mix:{res,j:1},tracks:[{}, {buffer:{}}]},P:{srcA:{},startedAt:0,startPos:0,sched:old},
 ctx:{sampleRate:100,currentTime:0,createBufferSource:()=>source,createGain:()=>{throw Error('mémoire')}},
 grid:x=>x,viewCurve:()=>[],killSched:()=>kills++,diagnostic:()=>{}});
 vm.runInContext(section('function releaseFinishedMix(', '/* ---------- Choix')+section('function scheduleMix(){','async function scheduleGapless')+';this.schedule=scheduleMix',s);
 assert.equal(s.schedule(),false);assert.equal(s.P.sched,old);assert.equal(kills,0);assert.ok(stopped&&disconnected);
});

test('UltraMix est exclusif, conserve le repli classique et ne lance pas de séparation AutoMix',async()=>{for(const fail of [false,true]){const h=harness({ultra:true,fail});await h.s.enrich(h.base,1,h.ac.signal,{});assert.deepEqual(h.events,['ultra']);assert.equal(h.base.upgrade,null);assert.equal(h.s.S.mix.res,h.base);}});

test('buildMix utilise exclusivement le DSP local en lecture et aperçu, même si les modes avancés sont actifs',async()=>{
 for(const gm of [true,false])for(const deferStems of [true,false]){
  let planned=false,built=false;
  const signal=new AbortController().signal;
  const s=vm.createContext({
   GMS:{},S:{tracks:[{analysis:{},name:'A'},{analysis:{},name:'B'}],recentGesturePairs:[],recentTechniques:[],recentProfiles:[]},
   ensureCtx:()=>({}),getBuffer:async()=>({}),checkGeneration:()=>{},ultraOn:()=>false,gmOn:()=>gm,melodyPreviewOn:()=>false,cloudUrl:()=> 'https://modal.invalid',
   intensityFor:()=> 'equilibre',ls:()=>null,techniqueFor:()=>null,autoReasonFor:()=>null,lengthFor:()=>null,entryMode:()=>null,
   learnBias:()=>null,ctxOf:()=>null,learn:{enabled:false},profileStats:()=>null,
   planTransition:(a,b,intensity,o)=>{planned=true;assert.equal(o.stemsLikely,false);assert.equal(o.fixedAutoMix,true);assert.equal(o.ultraMix,false);assert.equal(o.grandMix,gm);assert.ok(Array.isArray(o.recentEntries));assert.equal(o.adaptive,true);return {ok:true,plans:[{}]}},
   buildBest:async(c,w,a,b,p,o)=>{built=true;assert.ok(!o.separate&&!o.stems&&!o.deferStems);assert.equal(o.requireAligned,true);assert.equal(o.requireMeasuredAlign,true);return {plan:{}}},
   stemSepFor:()=>{throw Error('AutoMix ne doit pas appeler le cloud')}
  });
  vm.runInContext(section('function mixHistory(', 'function clearPreviewHistory(')+section('async function buildMix(', 'const BUILD_MARGIN=')+';this.build=buildMix',s);
  const r=await s.build(0,1,{}, {deferStems,gen:1,signal,worker:{}});
  assert.ok(r.res&&planned&&built);
 }
});
test('aucun chargement de modèle ou ping Modal au démarrage ; seule la séparation avancée reste accessible',()=>{
 assert.ok(!app.includes('stemSepFor=')&&!app.includes('upgradeWithStems('));
 assert.ok(!app.includes('.cloudPing(')&&!app.includes('.ready(stemMsg)'));
 assert.equal((app.match(/\.cloudSeparate\(/g)||[]).length,1);
 const sep=section('const advancedSepFor=', '// Le repli est un clip natif');assert.ok(sep.includes('!active()')&&sep.includes('cacheUid()!==owner')&&sep.includes("mode==='UltraMix'?ultraOn:gmOn"));
});

test('une ancienne préférence mélodie ne déclenche jamais Modal si GrandMix est désactivé',()=>{
 const prefs={grandMix:'0',incomingMelody:'1'},ultra={checked:false};
 const ACC={access:{is_admin:true}};
 const s=vm.createContext({ACC,accountActive:()=>true,clientAI:()=>true,ls:k=>prefs[k],cloudUrl:()=> 'https://modal.invalid',$:()=>ultra});
 vm.runInContext(section('const gmAllowed=', 'function warmPlaylistChroma')+';this.gm=gmOn;this.melody=melodyPreviewOn;this.ultra=ultraOn',s);
 assert.equal(s.gm(),false);assert.equal(s.melody(),false);
 prefs.grandMix='1';assert.equal(s.gm(),true);assert.equal(s.melody(),true);
 ultra.checked=true;assert.equal(s.gm(),false);assert.equal(s.ultra(),true);
 ACC.access.is_admin=false;assert.equal(s.ultra(),false);assert.equal(s.gm(),true);
 ACC.access.is_admin=true;prefs.asClient='1';assert.equal(s.ultra(),false);assert.equal(s.gm(),true);
 prefs.asClient='0';ACC.access=null;assert.equal(s.ultra(),false);
});

// Real UltraMix DSP/phrase planner with simulated PCM stems and a browser-like
// scheduler. Account UI re-rendering and token refresh used to invalidate GMS.gen.
import {chooseLocalGmPattern,buildGrandMixRecovery,gmOps} from '../grandmix.js';
import {ULTRA_STYLES} from '../ultra-arrangement.js';
import {buildLocalUltra,buildUltraMix,ultraOps,ultraGains,ULTRA} from '../ultramix.js';
import {viewCurve} from '../engine.js';
function ultraHarness(invalidate=null){
 const sr=4000,secs=180,signal=new AbortController(),events=[],nodes=new Map(),notes=[];
 const track=(bpm,id)=>{
  const beats=Array.from({length:Math.floor(secs*bpm/60)},(_,i)=>i*60/bpm);
  const step=60/bpm*sr;
  const x=Float32Array.from({length:sr*secs},(_,i)=>{const q=i%step;return .04*Math.sin(i*.14)+.025*Math.sin(i*.083)+(q<sr*.055?.32*Math.exp(-q/(sr*.018))*Math.sin(2*Math.PI*95*q/sr):0)});
  return {id,name:id,status:'ok',analysis:{durationSec:secs,audible:{start:0,end:secs},grid:{beatBPM:bpm,confidence:.85,pulsesPerBar:4,beats,downbeats:beats.filter((_,i)=>i%4===0)}},buffer:{length:x.length,duration:secs,sampleRate:sr,numberOfChannels:1,getChannelData:()=>x}};
 };
 const tracks=[track(120,'a'),track(98.1,'b'),track(120,'c'),track(120,'d')];
 const chroma=note=>Float32Array.from({length:1800*12},(_,i)=>i%12===note?1:0);
 const old={kind:'mix',j:1,tStart:150,tSwap:174,srcB:{id:'B'},resume:24,plan:{technique:'classic'}},base={res:{plan:{technique:'classic'}}},GMS={gen:10,sched:null,note:'',chroma:new Map([['a',chroma(1)],['b',chroma(6)],['c',chroma(1)],['d',chroma(1)]]),recentUltraProfiles:[],recentUltraDonors:[]};
 const gain=()=>({gain:{value:1,cancelScheduledValues(){},setValueAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){}});
 const source=()=>({connect(){},disconnect(){},stop(){},start(...args){this.started=args}});
 let mode=true,owner='user-one',tokens=0,calls=0,s;
 const env={Float32Array,Math,performance,AbortController,ctx:{sampleRate:sr,currentTime:0,createGain:gain,createBufferSource:source,createBuffer:(c,length,sampleRate)=>({length,sampleRate,numberOfChannels:c,copyToChannel(){}})},
   P:{gen:5,sched:old,srcA:source(),gainA:gain(),gateA:gain(),baseGain:1,startedAt:0,startPos:0},S:{cur:0,tracks,mix:base},GMS,ACC:{access:{active:true,is_admin:true}},
   $:id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',hidden:false,checked:false});return nodes.get(id)},document:{body:{classList:{toggle(){}}}},ls:()=>null,
   paper4d:{sync(){}},clientAI:()=>true,accountActive:()=>true,ultraAdmin:()=>env.ACC.access?.is_admin===true,ultraAllowed:()=>env.ACC.access?.is_admin===true,gmOn:()=>false,ultraOn:()=>mode&&env.ACC.access?.is_admin===true,cloudUrl:()=> 'https://modal.invalid',cacheUid:()=>owner,
   cacheTicket:()=>({owner}),stemFp:async()=>null,cloudStemBackend:()=> 'cloud',stemLookup:async()=>null,stemStore:()=>events.push('stored'),
   cloudMB:0,stemsRuns:0,stemsSec:0,stemsAudioSec:0,cloudQual:()=> 'haute',diagnostic:()=>{},prepLog:n=>notes.push(n),
   loadStems:async()=>({info:{cloud:{}},cloudSeparate:async(L,R,sr,_status,opts)=>{
     calls++;events.push(['cloud',L.length/sr,opts.token]);
     // Realistic concurrent account UI refresh, plus an unrelated GrandMix reset.
     s.refreshView();s.clearGrandMix();
     if(calls===1&&invalidate){
       if(invalidate==='track')env.P.gen++;
       if(invalidate==='mode')mode=false;
       if(invalidate==='role'){env.ACC.access.is_admin=false;s.refreshView()}
       if(invalidate==='owner')owner='other-user';
       if(invalidate==='abort')signal.abort();
       if(invalidate==='server')throw Error('serveur indisponible');
     }
     if(invalidate==='server')throw Error('serveur indisponible');
     return Object.fromEntries(Object.entries({vocals:.35,drums:.25,bass:.25,other:.15}).map(([k,g])=>[k,{L:Float32Array.from(L,x=>x*g),R:Float32Array.from(R,x=>x*g)}]));
   }}),
   A:{accessToken:async()=>{s.refreshView();return 'test-token-'+(++tokens)}},learn:{enabled:true},ULTRA_STYLES,buildLocalUltra,buildUltraMix,chooseLocalGmPattern,buildGrandMixRecovery,ultraGains,ULTRA,viewCurve,saveDiversity:()=>{},
   getBuffer:async i=>{if(i===1)throw Error('UltraMix used B');return tracks[i].buffer},gmTrackKey:t=>t.id,normGain:()=>1,intensityFor:()=> 'equilibre',time:t=>String(t),
   loadChroma:async()=>null,saveChroma:async()=>{},curPos:()=>0,ready:()=>true,mixAllowed:()=>true,renderAll:()=>{},renderGm:()=>{},
   grid:x=>x,masterIn:{},setCycle:()=>{},killSched:()=>{events.push('old-schedule-replaced');env.P.sched=null},onNativeEnded:()=>{},releaseFinishedMix:()=>{}
 };
 s=vm.createContext(env);
 vm.runInContext(section('function applyView()', 'function renderAccount()')+section('function gmKill(', '// Séparation cloud réservée')+section('const advancedSepFor=', '// Le repli est un clip natif')+section("let ultraNote=", 'async function prepareGrandMix(')+section('function scheduleMix(){','async function scheduleGapless')+';this.refreshView=applyView;this.clearGrandMix=gmKill;this.prepare=prepareUltraMix;this.killUltra=ultraKill;',s);
 return {s,env,signal,events,old,base,notes,nodes,worker:{call:async m=>(ultraOps[m.op]||gmOps[m.op])(m)},calls:()=>calls};
}
test('UltraMix complet réellement rendu et programmé malgré les actualisations du compte et annulations GrandMix',async()=>{
 const h=ultraHarness(),logs=[];h.s.diagnostic=(name,data)=>logs.push({name,data});h.s.refreshView();assert.equal(h.env.GMS.gen,10);
 await h.s.prepare(5,h.signal.signal,h.worker);
 const p=h.env.P.ultra;
 const metrics=logs.find(row=>row.name==='ultra-clock')?.data;
 assert.ok(metrics?.measured>0&&Number.isFinite(metrics.maxMs)&&metrics.over20ms>=0);
 assert.equal(h.env.P.sched,h.old);assert.equal(h.env.S.mix,h.base);assert.ok(p,h.nodes.get('ultraStatus')?.textContent);
 assert.ok(p.plan.donors.length>=1);assert.ok(p.plan.T>=40&&p.plan.T<=90);
 assert.ok(h.calls()>=2&&h.calls()<=ULTRA.maxCalls);assert.ok(h.env.GMS.gen>10);
 const cloud=h.events.filter(x=>Array.isArray(x));assert.ok(cloud.every(x=>x[1]<=30));assert.ok(cloud.reduce((sum,x)=>sum+x[1],0)<=ULTRA.maxCloudSec);
 assert.equal(new Set(cloud.map(x=>x[2])).size,cloud.length);
 assert.ok(!h.events.includes('old-schedule-replaced'));assert.match(h.nodes.get('ultraStatus').textContent,/UltraMix prêt/);
 assert.equal(p.src.started[0],p.t0);assert.ok(p.t1<=h.old.tStart-ULTRA.margin);assert.equal(h.old.srcB.id,'B');assert.equal(h.old.tSwap,174);assert.equal(h.old.resume,24);
 h.s.killUltra();assert.equal(h.env.P.ultra,null);assert.equal(h.env.P.sched,h.old);

});
test('UltraMix arrête les futures demandes au changement réel de titre, compte, mode ou signal et conserve AutoMix',async()=>{
 for(const why of ['track','mode','owner','abort','server','role']){
  const h=ultraHarness(why);await h.s.prepare(5,h.signal.signal,h.worker);
  assert.equal(h.calls(),why==='server'?2:1,why);assert.equal(h.env.P.sched,h.old,why);assert.equal(h.env.S.mix,h.base,why);
  assert.ok(!h.events.includes('old-schedule-replaced'),why);
  if(why==='server')assert.match(h.nodes.get('ultraStatus').textContent,/serveur indisponible/);
 }
});
test('Compte client : préparation refusée sans séparation et AutoMix intact',async()=>{
 const h=ultraHarness();h.env.ACC.access.is_admin=false;
 h.env.$('ultraMix').checked=true;h.s.refreshView();
 assert.equal(h.env.$('ultraMix').checked,false);
 assert.equal(h.env.$('quickUltraMix').hidden,true);
 assert.equal(h.env.$('ultraMixControl').hidden,true);
 await h.s.prepare(5,h.signal.signal,h.worker);
 assert.equal(h.calls(),0);assert.equal(h.env.P.sched,h.old);
});
test('UltraMix receives owned buffers without detaching the shared stem cache',async()=>{
 const v=new Float32Array(10).fill(.25),hit={drums:{L:v,R:v.slice()}},signal=new AbortController().signal;
 const s=vm.createContext({cloudUrl:()=> 'https://modal.invalid',cacheUid:()=> 'owner',ultraOn:()=>true,gmOn:()=>true,
  cacheTicket:()=>({uid:'owner'}),stemFp:async()=> 'hash',cloudStemBackend:()=> 'cloud',stemLookup:async()=>hit,diagnostic:()=>{}});
 vm.runInContext(section('const advancedSepFor=', '// Le repli est un clip natif')+';this.sep=advancedSepFor',s);
 const ultra=s.sep('UltraMix',()=>false,signal,'haute'),gm=s.sep('GrandMix',()=>false,signal,'haute');
 const owned=await ultra(v,v,4000);assert.equal(ultra.ownsBuffers,true);assert.equal(gm.ownsBuffers,false);assert.equal(await gm(v,v,4000),hit);
 structuredClone(owned,{transfer:[owned.drums.L.buffer,owned.drums.R.buffer]});assert.equal(hit.drums.L.length,10);assert.equal(hit.drums.L[0],.25);
});

test('buildMix conserve un mélange réel si la planification ou la vérification refuse le raccord',async()=>{
 for(const failure of ['grid','refused','exception']){
  let backup=0,strict=0;
  const signal=new AbortController().signal;
  const s=vm.createContext({
   GMS:{},S:{tracks:[{analysis:{},name:'A'},{analysis:{},name:'B'}],recentGesturePairs:[],recentTechniques:[],recentProfiles:[]},
   ensureCtx:()=>({}),getBuffer:async()=>({duration:180}),checkGeneration:()=>{},ultraOn:()=>false,gmOn:()=>false,melodyPreviewOn:()=>false,cloudUrl:()=>null,
   intensityFor:()=> 'equilibre',ls:()=>null,techniqueFor:()=>null,autoReasonFor:()=>null,lengthFor:()=>null,entryMode:()=>null,
   learnBias:()=>null,ctxOf:()=>null,learn:{enabled:false},profileStats:()=>null,curPos:()=>20,
   planTransition:()=>{if(failure==='exception')throw Error('Grille absente');return failure==='grid'?{ok:false,reason:'Grille indisponible'}:{ok:true,plans:[{}]}},
   buildBest:async(c,w,a,b,p,o)=>{strict++;assert.equal(o.allowContinuity,true);throw Object.assign(Error('Calage résiduel excessif'),{attemptLog:[{passed:false}]})},
   buildContinuityMix:(c,a,b,o)=>{backup++;assert.ok(o.minStart>=20);return {buffer:{},plan:{continuity:'native',explanation:[]}}}
  });
  vm.runInContext(section('function mixHistory(', 'function clearPreviewHistory(')+section('async function buildMix(', 'const BUILD_MARGIN=')+';this.build=buildMix',s);
  const r=await s.build(0,1,{}, {deferStems:true,gen:1,signal,worker:{}});
  assert.equal(backup,1);assert.equal(strict,failure==='refused'?1:0);assert.equal(r.res.plan.continuity,'native');assert.ok(r.res.buffer);
 }
});

test('GrandMix mélodie privilégiée : conserve une annonce locale si le cloud ou la phase refuse la variante',async()=>{
 for(const integrated of ['ok','fail','throws']) {
  const events=[],signal=new AbortController().signal,plan={spectralSweep:true,align:true,exit:{time:110},entry:{time:0}},sc={kind:'mix',j:1,tStart:100,plan},base={plan},reserve={tG0:100};
  const tracks=[{name:'A',duration:180,status:'ok',analysis:{grid:{beatBPM:120}},buffer:{}},{name:'B',status:'ok',analysis:{grid:{beatBPM:93}},buffer:{}}];
  const GMS={gen:0,recentPlacements:[],recentPatterns:[],recentVariants:[],recentCombinations:[],recentVocalCuts:[],chroma:new Map(),sched:null};
  const P={gen:1,srcA:{},gateA:{},sched:sc,startPos:0,startedAt:0},S={cur:0,tracks,mix:{res:base},nextIdx:1};
  const s=vm.createContext({P,S,GMS,ctx:{currentTime:1},gmOn:()=>true,cacheUid:()=> 'owner',gmTrackKey:t=>t.name,grandMixGrid:t=>t,getBuffer:async()=>({}),renderGm:()=>{},prepLog:()=>{},diagnostic:()=>{},curPos:()=>1,
   joinedRecoveryPlacement:()=>({mode:'during'}),buildJoinedGrandMixRecovery:async()=>{events.push('integrated');if(integrated==='throws')throw Error('offline');return {ok:integrated==='ok'}},
   scheduleJoinedRecovery:()=>{GMS.sched=reserve;return true},buildGrandMixRecovery:async()=>{events.push('standalone');return {ok:true}},scheduleGrandMixRecovery:()=>{GMS.sched=reserve;return true},
   cloudUrl:()=> 'https://modal.invalid',cloudQual:()=> 'haute',grandMixHandoffEnd:()=>130,gmEstimateSec:()=>1,melodyPreviewOn:()=>true,
   advancedSepFor:()=>()=>{throw Error('no additional cloud call')},loadChroma:()=>{},saveChroma:()=>{},buildGrandMix:async o=>{assert.equal(o.incomingMelodyOnly,false);assert.equal(o.preferMelody,true);events.push('advanced');return {ok:false,why:'accord insuffisant'}},console});
  vm.runInContext(section('function mixHistory(', 'function clearPreviewHistory(')+section('async function prepareGrandMix(', 'function renderGm(').split('\n/*')[0]+';this.prepare=prepareGrandMix;',s);
  await s.prepare('test',signal,{});
  assert.equal(GMS.sched,reserve);assert.equal(GMS.note,'Préparation du passage remixé…');
  assert.deepEqual(events,integrated==='ok'?['integrated','advanced']:['integrated','standalone','advanced']);
 }
});

test('écouter la transition réutilise GrandMix intégré dès avant les cuts',async()=>{
 const prepared={owner:'u',start:96},res={plan:{clipStart:100,grandMixIntegrated:true},buffer:{},grandMixPrepared:prepared},calls=[];
 const s=vm.createContext({S:{cur:0,nextIdx:1,tracks:[{},{}],mix:{i:0,j:1,res}},P:{srcA:{}},ready:()=>true,gmOn:()=>true,cacheUid:()=> 'u',startTrack:(...args)=>calls.push(args)});
 vm.runInContext(section('async function tryMix(', '\n}')+'\n};this.tryMix=tryMix;',s);
 await s.tryMix();
 assert.equal(calls.length,1);assert.equal(calls[0][1],94);assert.equal(calls[0][2].mix,res);
});
test('Écouter à nouveau renouvelle une transition déjà entendue, même en lecture normale',async()=>{
 for(const key of ['previewHeard','counted']){
  const prepared={owner:'u',start:96,[key]:true},res={plan:{clipStart:100,grandMixIntegrated:true},buffer:{},grandMixPrepared:prepared};
  const calls=[],fresh={plan:{clipStart:100,beatSec:.65}};
  const s=vm.createContext({S:{cur:0,nextIdx:1,tracks:[{},{}],mix:{i:0,j:1,res}},P:{srcA:{},gen:1},
    ready:()=>true,gmOn:()=>true,cacheUid:()=> 'u',startTrack:(...args)=>calls.push(args),chooseNext:()=>1,
    setCycle(){},status(){},renderAll(){},advanceGeneration:()=>1,killSched(){},gmKill(){},queuePrep:(_,f)=>f({}),
    preparationEngine:()=>({close(){}}),buildMix:async()=>({res:fresh}),checkGeneration(){},clamp:(x,a,b)=>Math.max(a,Math.min(x,b))});
  vm.runInContext(section('async function tryMix(', '\n}')+'\n};this.tryMix=tryMix;',s);
  await s.tryMix();
  assert.equal(calls.length,1);assert.equal(calls[0][2].mix,fresh);assert.equal(calls[0][2].preview,true);
  assert.ok(calls[0][1]<=100-12*.65-3);
 }
});
test('UltraMix local A+C : aucune requête, B intact, horaire et gains préservés',async()=>{
 const h=ultraHarness(),{P,S}=h.env;
 P.baseGain=.62;
 h.env.S.tracks[3].noMix=true;
 await h.s.prepare(5,h.signal.signal,h.worker,true);
 assert.equal(h.calls(),0);
 assert.equal(P.sched,h.old);assert.equal(S.mix,h.base);
 assert.ok(P.ultra?.plan.local,h.nodes.get('ultraStatus')?.textContent);
 assert.equal(P.ultra.plan.donors[0].key,'c');
 assert.ok(P.ultra.t1<=P.sched.tStart-ULTRA.margin);
 assert.ok(P.ultra.metrics.peakValid&&P.ultra.metrics.events>0);
 assert.equal(P.sched.resume,24);
});
test('UltraMix local ne prélève jamais B même avec un doublon de B ou un donneur exclu',async()=>{
 const h=ultraHarness();h.env.S.tracks[2].id='b';h.env.S.tracks[3].noMix=true;
 await h.s.prepare(5,h.signal.signal,h.worker,true);
 assert.equal(h.calls(),0);assert.ok(!h.env.P.ultra);assert.equal(h.env.P.sched,h.old);
});
test('UltraMix · avis après écoute seulement, un par passage, isolé par compte et désactivable',async()=>{
 const h=ultraHarness(),s=h.s,store=new Map();
 s.ls=(k,v)=>v===undefined?store.get(k):store.set(k,v);s.status=()=>{};
 s.refreshView();s.writeUltraPrefs({style:'bass'});
 assert.equal(s.ultraPrefs().style,'bass');
 await s.prepare(5,h.signal.signal,h.worker,true);
 assert.equal(s.$('ultraVote').hidden,true);s.rateUltra(1);
 assert.equal(s.ultraPrefs().votes.length,0);
 const slot=s.P.ultra;assert.ok(slot.plan.local);assert.equal(h.calls(),0);
 slot.src.onended();assert.equal(s.$('ultraVote').hidden,false);
 s.rateUltra(1);s.rateUltra(-1);
 assert.equal(s.ultraPrefs().votes.length,1);assert.equal(s.ultraPrefs().ratings[slot.plan.pattern],1);
 assert.equal(s.ultraPrefs().donors.c,1);assert.equal(s.$('ultraVote').hidden,true);
 s.learn.enabled=false;assert.equal(s.ultraPrefs().votes.length,0);
 s.learn.enabled=true;s.finishUltra(slot);s.cacheUid=()=> 'other-user';s.rateUltra(-1);s.refreshView();
 assert.equal(s.ultraPrefs().style,'auto');assert.equal(s.ultraPrefs().votes.length,0);
 assert.equal(s.$('ultraVote').hidden,true);
 s.ACC.access.is_admin=false;s.refreshView();assert.equal(s.$('ultraPanel').hidden,true);
});

test('UltraMix V3 · avis par geste joué, exclusions et mémoire séparés par compte',()=>{
 const {s}=ultraHarness(),store=new Map();
 s.ls=(k,v)=>v===undefined?store.get(k):store.set(k,v);s.status=()=>{};s.refreshView();
 const owner=s.cacheUid(),slot={owner,plan:{style:'performance',donors:[{key:'c'}],gestures:[{type:'scratch'},{type:'echo'}]}};
 for(let i=0;i<5;i++){slot.plan.signatures=['scratch|intro|'+i+'|montee'];s.finishUltra(slot)}
 assert.deepEqual([...s.ultraPrefs().memory].map(r=>r[0]),[2,3,4].map(i=>'scratch|intro|'+i+'|montee'));
 const select=s.$('ultraTarget');
 select.value='roll';s.rateUltra(-1);assert.equal(s.ultraPrefs().moveVotes.length,0);
 select.value='scratch';s.rateUltra(-1);assert.equal(s.ultraPrefs().moveRatings.scratch,-1);
 select.value='scratch';s.rateUltra(-1);assert.equal(s.ultraPrefs().moveRatings.scratch,-1);
 select.value='echo';s.rateUltra('never');assert.deepEqual([...s.ultraPrefs().excluded],['echo']);
 assert.equal(s.ultraPrefs().votes.length,0);assert.equal(s.ultraPrefs().donors.c,undefined);
 s.learn.enabled=false;s.setUltraExclusion('juggle',true);s.setUltraExclusion('echo',false);
 assert.deepEqual([...s.ultraPrefs().excluded],['juggle']);assert.equal(s.ultraPrefs().moveRatings.scratch,undefined);
 s.cacheUid=()=> 'other';s.refreshView();assert.equal(s.ultraPrefs().memory.length,0);assert.equal(s.ultraPrefs().excluded.length,0);
 s.ACC.access.is_admin=false;s.setUltraExclusion('cut',true);assert.equal(s.ultraPrefs().excluded.length,0);
});
test('UltraMix · a delayed audio copy cannot start a stale performance or change A and AutoMix',()=>{
 const h=ultraHarness(),{P,ctx}=h.env;
 const pcm=new Float32Array(ctx.sampleRate*8);
 const r={ok:true,plan:{start:.26,resume:8.26},L:pcm,R:pcm};
 let writes=0,starts=0;
 P.gateA.gain.cancelScheduledValues=()=>writes++;
 const make=ctx.createBufferSource;
 ctx.createBufferSource=()=>({...make(),start(){starts++}});
 ctx.createBuffer=()=>({copyToChannel(){ctx.currentTime+=.18}});
 assert.equal(h.s.scheduleUltra(r,h.old),false);
 assert.equal(starts,0);assert.equal(writes,0);assert.ok(!P.ultra);
 assert.equal(P.sched,h.old);
});
