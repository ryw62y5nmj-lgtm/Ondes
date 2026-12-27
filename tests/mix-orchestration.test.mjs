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
   S:{tracks:[{analysis:{},name:'A'},{analysis:{},name:'B'}],recentGesturePairs:[],recentTechniques:[],recentProfiles:[]},
   ensureCtx:()=>({}),getBuffer:async()=>({}),checkGeneration:()=>{},gmOn:()=>gm,melodyPreviewOn:()=>false,cloudUrl:()=> 'https://modal.invalid',
   intensityFor:()=> 'equilibre',ls:()=>null,techniqueFor:()=>null,autoReasonFor:()=>null,lengthFor:()=>null,entryMode:()=>null,
   learnBias:()=>null,ctxOf:()=>null,learn:{enabled:false},profileStats:()=>null,
   planTransition:(a,b,intensity,o)=>{planned=true;assert.equal(o.stemsLikely,false);assert.equal(o.fixedAutoMix,true);assert.equal(o.adaptive,true);return {ok:true,plans:[{}]}},
   buildBest:async(c,w,a,b,p,o)=>{built=true;assert.ok(!o.separate&&!o.stems&&!o.deferStems);assert.equal(o.requireAligned,true);assert.equal(o.requireMeasuredAlign,true);return {plan:{}}},
   stemSepFor:()=>{throw Error('AutoMix ne doit pas appeler le cloud')}
  });
  vm.runInContext(section('async function buildMix(', 'const BUILD_MARGIN=')+';this.build=buildMix',s);
  const r=await s.build(0,1,{}, {deferStems,gen:1,signal,worker:{}});
  assert.ok(r.res&&planned&&built);
 }
});
test('aucun chargement de modèle ou ping Modal au démarrage ; seule la séparation avancée reste accessible',()=>{
 assert.ok(!app.includes('stemSepFor=')&&!app.includes('upgradeWithStems('));
 assert.ok(!app.includes('.cloudPing(')&&!app.includes('.ready(stemMsg)'));
 assert.equal((app.match(/\.cloudSeparate\(/g)||[]).length,1);
 assert.ok(section('const gmSepFor=', '// Le repli est un clip natif').includes('!gmOn()&&!ultraOn()'));
});

test('une ancienne préférence mélodie ne déclenche jamais Modal si GrandMix est désactivé',()=>{
 const prefs={grandMix:'0',incomingMelody:'1'},ultra={checked:false};
 const s=vm.createContext({clientAI:()=>true,ls:k=>prefs[k],cloudUrl:()=> 'https://modal.invalid',$:()=>ultra});
 vm.runInContext(section('const gmAllowed=', 'function warmPlaylistChroma')+';this.gm=gmOn;this.melody=melodyPreviewOn;this.ultra=ultraOn',s);
 assert.equal(s.gm(),false);assert.equal(s.melody(),false);
 prefs.grandMix='1';assert.equal(s.gm(),true);assert.equal(s.melody(),true);
 ultra.checked=true;assert.equal(s.gm(),false);assert.equal(s.ultra(),true);
});
