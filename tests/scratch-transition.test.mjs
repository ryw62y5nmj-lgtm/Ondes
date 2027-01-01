import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {finishState,heardFinish,scratchProposal,vocalLeadProposal,buildVocalLead,buildScratchTransition,scratchPosition} from '../scratch-transition.js';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
function song(seconds=20){
  const beats=Array.from({length:seconds*2+1},(_,k)=>k/2),bars=seconds/2+1;
  return {durationSec:seconds+.37,audible:{start:0,end:seconds+.37},perBar:{activity:Array(bars).fill(.8),lowActivity:Array(bars).fill(.75)},
    grid:{beatBPM:120,tempoStatus:'stable',confidence:.94,beats,downbeats:beats.filter((_,k)=>k%4===0)}};
}
function signal(channels,length,sampleRate){
  const data=Array.from({length:channels},()=>new Float32Array(length));
  return {sampleRate,numberOfChannels:channels,length,duration:length/sampleRate,getChannelData:k=>data[k]};
}
const sr=16000,ctx={sampleRate:sr,createBuffer:signal};
function clip(hz,lead=0,ch=2,seconds=21){
  const b=signal(ch,sr*seconds,sr);
  for(let k=0;k<ch;k++){
    const x=b.getChannelData(k);
    for(let i=lead;i<x.length;i++){
      const t=(i-lead)/sr;
      x[i]=.15*Math.sin(2*Math.PI*hz*t)*(.8+.2*Math.cos(t*7))+.22*Math.exp(-32*(t%.5))*Math.sin(2*Math.PI*(k+1)*88*t);
    }
  }
  return b;
}
// Une voyelle isolée, plusieurs secondes après l'entrée de B, avec une
// fuite de basse. Sa position dans le titre est distincte du début du stem.
function voiceFixture(){
  const tone=(hz,t)=>Math.sin(2*Math.PI*hz*t);
  const L=Float32Array.from({length:sr*3},(_,i)=>{
    const t=i/sr-1.10,env=Math.max(0,Math.min(t/.01,1,(.36-t)/.06));
    const vowel=.76*tone(173,t)+tone(346,t)+.5*tone(692,t)+.25*tone(1211,t);
    return .13*env*vowel+.16*tone(55,i/sr);
  });
  return {L,R:L.map(v=>-.6*v),offset:6.25};
}
let result;
globalThis.self={postMessage:r=>{result=r}};
await import('../engine-worker.js?scratch-integration');
const worker={call:async(m,transfer)=>{
  assert.equal(m.op,'scratchOut');
  assert.ok(m.vL instanceof Float32Array&&m.vR instanceof Float32Array);
  assert.ok(!m.bL&&!m.bR,'Le worker ne doit pas recevoir le master de B');
  for(const x of [m.L,m.R,m.vL,m.vR])assert.ok(transfer.includes(x.buffer));
  self.onmessage({data:structuredClone(m,{transfer})});
  assert.equal(result.ok,true,result.error);
  return result;
}};
test('Fin DJ · seule une sortie entendue change le choix, puis le fondu revient avant une autre variante',()=>{
  const a=song(),b=song(),choices=[];
  let state=finishState();
  for(let k=0;k<8;k++){
    const proposed=scratchProposal(a,b,state);
    const plan=proposed?{scratch:true,variant:proposed.variant,effects:[{end:.5}]}:{T:20};
    const sc={kind:'mix',tClip:10,res:{},plan};
    choices.push(proposed?.variant??'fondu');
    assert.equal(heardFinish(state,sc,10.15),false);
    assert.deepEqual(scratchProposal(a,b,state),proposed);
    assert.equal(heardFinish(state,sc,11),true);
    assert.equal(heardFinish(state,sc,11.1),false);
    state=finishState(state.regular+','+state.variant);
  }
  assert.deepEqual(choices,[1,'fondu',2,'fondu',0,'fondu',1,'fondu']);
});
test('Fin DJ · respect des grilles, de la dernière mesure, des intros douces et de la position de lecture',()=>{
  const a=song(),b=song(),st=finishState();
  const proposal=(opts={})=>scratchProposal(a,b,st,opts);
  assert.deepEqual(proposal().beats,[16,16.5,17,17.5,18,18.5,19,19.5,20]);
  assert.equal(proposal({minStart:16.5}).beats.length,5);
  assert.equal(proposal({minStart:18.01}),null);
  assert.equal(proposal({ultra:true}),null);
  b.fadeIn={end:6};assert.equal(proposal(),null);b.fadeIn=null;
  b.perBar.activity[0]=b.perBar.lowActivity[0]=.05;assert.equal(proposal(),null);
  b.perBar.activity[0]=.95;
  a.grid.confidence=.2;assert.equal(proposal(),null);a.grid.confidence=.92;
  a.grid.beats[38]=19.26;assert.ok(proposal()?.end<=18);
  a.grid.downbeats=[];assert.equal(proposal(),null);
});
test('Fin DJ · deux canaux transférés au worker, A intact, B sans blanc ni doublon au retour natif',async()=>{
  for(const minStart of [0,17]){
    const a=clip(240),b=clip(410,3200,1),p=scratchProposal(song(),song(),finishState(),{minStart});
    const voice=voiceFixture(),copy=structuredClone(voice);
    const res=await buildScratchTransition(ctx,worker,a,b,p,.85,.77,voice);
    assert.ok(res);
    assert.deepEqual(voice,copy,'Le transfert ne doit pas détacher la voix en cache');
    const {plan,buffer,resume}=res;
    assert.equal(plan.beats,minStart?4:8);
    assert.equal(plan.vocalOnly,true);assert.equal(plan.entryGain,1);
    assert.equal(plan.scratch,true);assert.ok(plan.entry.time>=.197&&plan.entry.time<=.201);
    assert.equal(plan.effects.at(-1).end,plan.Lo);
    assert.equal(plan.effects.at(-1).kind,'scratch');
    assert.equal(scratchPosition(plan,0).vb,0);
    for(const e of plan.effects){
      assert.equal(e.source,'B');assert.equal(e.stem,'vocals');
      assert.ok(Math.abs(e.src-1.10)<.018);
      const state=scratchPosition(plan,e.start);
      assert.equal(state.va,1);assert.equal(state.vb,1);
      assert.ok(Math.abs(state.bPos-(voice.offset+e.src))<1e-6);
    }
    assert.equal(scratchPosition(plan,plan.Lo).phase,'Entrée directe');
    assert.equal(Math.round((resume-plan.entry.time)*sr),buffer.length-plan.Lo*sr);
    for(const c of [0,1]){
      const x=buffer.getChannelData(c);
      assert.equal(x[5],Math.fround(a.getChannelData(c)[p.start*sr+5]*.85));
      assert.equal(x[plan.Lo*sr-1],0);
      assert.equal(x[plan.Lo*sr],0);
      const offset=Math.round(sr*plan.entry.time);
      for(let j=40;j<2*sr;j++)assert.equal(x[plan.Lo*sr+j],Math.fround(.77*b.getChannelData(0)[offset+j]));
      assert.equal(x.at(-1),Math.fround(.77*b.getChannelData(0)[Math.round(resume*sr)-1]));
    }
  }
});
test('Changer l’accompagnement de B ne change aucun échantillon avant son entrée',async()=>{
  const a=clip(240),p=scratchProposal(song(),song(),finishState()),voice=voiceFixture();
  const first=await buildScratchTransition(ctx,worker,a,clip(390),p,1,1,voice);
  const second=await buildScratchTransition(ctx,worker,a,clip(530),p,1,1,voice);
  const limit=Math.round(first.plan.Lo*sr);
  for(const c of [0,1]){
    const x=first.buffer.getChannelData(c),y=second.buffer.getChannelData(c);
    assert.deepEqual(x.subarray(0,limit),y.subarray(0,limit));
    assert.notDeepEqual(x.subarray(limit),y.subarray(limit));
  }
});
test('Fin DJ · un silence ou un refus du moteur garde le raccord habituel',async()=>{
  const a=clip(222),b=clip(444),p=scratchProposal(song(),song(),finishState());
  assert.equal(await buildScratchTransition(ctx,worker,a,signal(1,sr*6,sr),p,1,1,voiceFixture()),null);
  assert.equal(await buildScratchTransition(ctx,worker,signal(1,sr*21,sr),b,p,1,1,voiceFixture()),null);
  assert.equal(await buildScratchTransition(ctx,worker,a,b,p,1,1),null);
  const silent={L:new Float32Array(sr),R:new Float32Array(sr),offset:0};
  assert.equal(await buildScratchTransition(ctx,worker,a,b,p,1,1,silent),null);
  for(const e of [{source:'A',stem:'vocals'},{source:'B',stem:'master'}]){
    const bad={call:async({L,R})=>({L,R,rendered:true,events:[e]})};
    assert.equal(await buildScratchTransition(ctx,bad,a,b,p,1,1,voiceFixture()),null);
  }
});
test('Lecture et aperçu · un seul rendu, aucun AutoMix sous les scratchs, repli sur la même paire',async()=>{
  let forced=false,advanced=false,calls=0,classic=0,forcedMode=null;
  const diagnostics=[],inputs=[];
  const S={cur:0,nextIdx:1,tracks:[{analysis:song(48),buffer:clip(220,0,2,49)},{analysis:song(),buffer:clip(440)}],finishes:finishState()};
  const x=vm.createContext({S,P:{gen:1},ctx,gmOn:()=>true,ultraOn:()=>advanced,mixAllowed:()=>!forced,cloudUrl:()=> 'https://test.invalid',
    cacheUid:()=> 'moi',advancedSepFor:()=>async()=>({}),incomingVoice:async opts=>{inputs.push(opts);return voiceFixture()},
    AbortController,setTimeout,clearTimeout,cloudQual:()=> 'fast',gmEstimateSec:()=>12,GMS:{},
    ls:key=>key==='djFxMode'?forcedMode:null,ensureCtx:()=>ctx,getBuffer:async i=>S.tracks[i].buffer,curPos:()=>0,
    checkGeneration(){},normGain:()=>1,scratchProposal,vocalLeadProposal,buildVocalLead,buildScratchTransition,diagnostic:(event,info)=>diagnostics.push([event,info]),intensityFor:()=>1,
    ctxOf:()=>'',mixHistory:()=>({}),techniqueFor:()=>null,autoReasonFor:()=>null,lengthFor:()=>null,entryMode:()=>null,
    learnBias:()=>null,learn:{enabled:false},profileStats:()=>null,buildBest:async()=>{classic++;return {plan:{fixedAutoMix:true}}}});
  vm.runInContext(section('function proposeFinish(', 'async function scheduleContinuityBackup('),x);
  const w={call(m,transfer){if(m.op==='plan')return {plan:{ok:true,plans:[]}};calls++;return worker.call(m,transfer)}};
  for(const deferStems of [true,false]){
    const r=await x.buildMix(0,1,{},{worker:w,deferStems,gen:1,signal:new AbortController().signal});
    assert.ok(r.res.plan.scratch,JSON.stringify(diagnostics));
    assert.deepEqual({...r.res.grandMixPrepared},{kind:'vocal',owner:'moi',i:0,j:1});
    assert.equal(inputs.at(-1).buffer,S.tracks[1].buffer);
    assert.equal(typeof inputs.at(-1).separate,'function');
  }
  assert.equal(inputs.length,2);assert.equal(calls,2);assert.equal(classic,0);
  forced=true;assert.equal(x.proposeFinish(0,1),null);forced=false;
  advanced=true;assert.equal(x.proposeFinish(0,1),null);advanced=false;
  for(forcedMode of ['brake','off'])assert.equal(x.proposeFinish(0,1),null);
  forcedMode='auto';
  const plans=[],attempts=[];
  const reject={call(m){
    if(m.op!=='plan'){attempts.push(m.op);return {rendered:false}}
    plans.push(m);return {plan:{ok:true,plans:[]}};
  }};
  const build=()=>x.buildMix(0,1,{},{gen:1,signal:new AbortController().signal,worker:reject,deferStems:true});
  const fallback=await build();
  assert.ok(fallback.res.plan.fixedAutoMix);assert.equal(classic,1);
  assert.equal(fallback.res.vocalFallback,true);
  assert.equal(plans[0].options.vocalOnly,true);
  assert.equal(plans[0].a,S.tracks[0].analysis);assert.equal(plans[0].b,S.tracks[1].analysis);
  // Il ne reste que 20 s avant la transition. Préserver la marge pour le fondu.
  x.curPos=()=>24;
  assert.ok((await build()).res.plan.fixedAutoMix);
  assert.equal(inputs.length,3);
  x.curPos=()=>0;
  x.gmOn=()=>false;
  assert.ok((await build()).res.plan.fixedAutoMix);
  assert.equal(inputs.length,3);
  x.gmOn=()=>true;
  x.incomingVoice=async()=>null;
  assert.equal((await build()).res.vocalFallback,true);
  x.incomingVoice=async()=>{x.cacheUid=()=> 'autre';return voiceFixture()};
  assert.equal((await build()).res.vocalFallback,true);
  assert.deepEqual(attempts,['scratchOut']);
  assert.ok(plans.every(p=>p.options.vocalOnly));
});
test('Programmation · la sortie, le départ de B et sa reprise utilisent une seule horloge',async()=>{
  const a=clip(200),b=clip(310),p=scratchProposal(song(),song(),finishState());
  const res=await buildScratchTransition(ctx,worker,a,b,p,1,1,voiceFixture());
  const starts=[],gain=[];
  res.grandMixPrepared={kind:'vocal',owner:'moi',i:0,j:1};
  const S={mix:{i:0,j:1,res},tracks:[{buffer:a},{buffer:b}]},P={srcA:{},startedAt:1,startPos:5,baseGain:1,
    gainA:{gain:{cancelScheduledValues(){},setValueAtTime:(...args)=>gain.push(args)}}};
  const context={...ctx,currentTime:1,createBufferSource:()=>({connect(){},start(...args){starts.push({source:this.buffer,args})}}),createGain:()=>({gain:{},connect(){}})};
  const x=vm.createContext({S,P,ctx:context,gmOn:()=>true,cacheUid:()=> 'autre',grid:t=>Math.round(t*sr)/sr,normGain:()=>1,masterIn:{},setCycle(){},killSched(){}});
  vm.runInContext(section('function scheduleMix(){','async function scheduleGapless'),x);
  assert.equal(x.scheduleMix(),false);
  assert.equal(starts.length,0);
  x.cacheUid=()=> 'moi';
  assert.ok(x.scheduleMix());
  const {tStart,tSwap}=P.sched;
  assert.equal(tStart,12);assert.equal(tSwap,18);
  assert.deepEqual(gain.at(-1),[0,tStart]);
  assert.deepEqual(starts.filter(s=>s.source===b).map(s=>s.args),[[tSwap,res.resume]]);
  assert.equal(tSwap-tStart,res.buffer.length/sr);
});
test('L’analyse peut anticiper le vrai début sonore de plus d’une seconde',async()=>{
  const a=clip(320),b=clip(450,sr*2),entry=song();entry.audible.start=.9;
  const proposal=scratchProposal(song(),entry,finishState());
  const res=await buildScratchTransition(ctx,worker,a,b,proposal,1,1,voiceFixture());
  assert.ok(res.plan.entry.time>=1.997&&res.plan.entry.time<=2.001);
  assert.ok(res.resume>=3.997&&res.resume<=4.001);
});
test('Un aperçu influence la prochaine prise sans valider le son avant écoute',()=>{
  let saved=null;
  const S={finishes:finishState()},P={preview:true,sched:{kind:'mix',tClip:10,res:{},plan:{scratch:true,variant:1,effects:[{end:.5}]}}};
  const x=vm.createContext({S,P,heardFinish,ls:(_,s)=>saved=s});
  vm.runInContext(section('function recordAutoMix(', 'function rememberEntry('),x);
  x.recordAutoMix(P.sched,11);assert.equal(saved,null);
  assert.equal(S.finishes.variant,-1);assert.equal(S.previewFinishes.variant,1);
  P.preview=false;P.sched={kind:'mix',tClip:10,res:{},plan:{T:20}};
  x.recordAutoMix(P.sched,10);assert.equal(saved,null);
  x.recordAutoMix(P.sched,12);assert.equal(saved,'1,1');
  assert.equal(S.previewFinishes,null);
  assert.equal(scratchProposal(song(),song(),S.finishes).variant,2);
});

test('Tempo local de B, équivalence simple/double, repli si appuis instables ou saut excessif',()=>{
  const a=song(),b=song(),proposal=()=>scratchProposal(a,b,finishState());
  // Les BPM globaux sont volontairement trompeurs.
  a.grid.beatBPM=86;b.grid.beatBPM=155;
  const setPeriod=d=>{
    b.grid.beats=b.grid.beats.map((_,k)=>k*d);
    b.grid.downbeats=b.grid.beats.filter((_,k)=>k%4===0);
  };
  for(const period of [.52,.26,1.04]){
    setPeriod(period);
    assert.ok(Math.abs(proposal().bBeat-.52)<1e-8);
  }
  setPeriod(.625);assert.equal(proposal(),null);
  setPeriod(.5);b.grid.beats[2]+=.15;assert.equal(proposal(),null);
  b.grid.beats=[];assert.equal(proposal(),null);
});

test('Le phrasé privilégie les attaques sur des tonalités éloignées ou deux mesures incompatibles',()=>{
  const a=song(),b=song(),proposal=()=>scratchProposal(a,b,finishState());
  a.key={camelot:'2A',conf:.81};b.key={camelot:'11A',conf:.88};
  assert.equal(proposal().percussive,true);
  b.key.conf=.21;assert.equal(proposal().percussive,false);
  b.key={camelot:'3A',conf:.88};assert.equal(proposal().percussive,false);
  const chroma=note=>Array.from({length:12},(_,i)=>+(i===note));
  a.perBar.chroma=Array(10).fill(chroma(1));b.perBar.chroma=[chroma(2),chroma(2)];
  assert.equal(proposal().percussive,true);
  b.perBar.chroma=[chroma(1),chroma(1)];assert.equal(proposal().percussive,false);
});

test('Le souffle initial et un clic isolé ne retardent ni les cuts ni le départ de B',async()=>{
  const a=clip(240),b=clip(390,Math.round(.35*sr),1),x=b.getChannelData(0);
  for(let i=0;i<.35*sr;i++)x[i]=.008*Math.sin(i*.35);
  x[830]=.4;
  const entry=song();
  entry.grid.beats=entry.grid.beats.map(t=>t+.345);
  entry.grid.downbeats=entry.grid.beats.filter((_,i)=>!(i%4));
  const p=scratchProposal(song(),entry,finishState());
  const r=await buildScratchTransition(ctx,worker,a,b,p,1,1,voiceFixture());
  assert.ok(Math.abs(.35-r.plan.entry.time)<.004);
  assert.ok(r.plan.effects.every(e=>Math.abs(e.src-1.10)<.018));
  const y=r.buffer.getChannelData(0),start=Math.round(r.plan.Lo*sr);
  assert.ok(y.slice(start,start+sr*.008).some(v=>Math.abs(v)>.08));
  assert.equal(y.at(-1),x[Math.round(r.resume*sr)-1]);
});

test('Une levée chantée avant le premier appui ferme reste dans le raccord classique',async()=>{
  const a=clip(240),b=clip(390,0,1),x=b.getChannelData(0);
  for(let i=0;i<.5*sr;i++)x[i]*=.35;
  const entry=song();entry.grid.beats.shift();
  const p=scratchProposal(song(),entry,finishState());
  assert.ok(p);
  assert.equal(await buildScratchTransition(ctx,worker,a,b,p,1,1,voiceFixture()),null);
});

test('Seules plusieurs frappes concordantes décalent la sortie entière, sans en changer la longueur',async()=>{
  const a=signal(1,sr*21,sr),b=clip(450),p=scratchProposal(song(),song(),finishState());
  const x=a.getChannelData(0);
  for(let i=0;i<x.length;i++)x[i]=.035*Math.sin(i*.1);
  for(let j=0;j<8;j++){
    const at=Math.round((16+j*.5+(j===2?-.022:.024))*sr);
    for(let i=0;i<sr*.10;i++)x[at+i]+=.35*Math.sin(i*.43)*Math.exp(-i/sr*38);
  }
  const r=await buildScratchTransition(ctx,worker,a,b,p,1,1,voiceFixture());
  assert.ok(Math.abs(r.plan.phaseShift-.024)<.004);
  assert.equal(r.plan.Lo,4);
  assert.equal(r.plan.clipStart,16+r.plan.phaseShift);
  const bounded=await buildScratchTransition(ctx,worker,a,b,{...p,maxEnd:20},1,1,voiceFixture());
  assert.equal(bounded.plan.phaseShift,0);
});

test('Le gain du premier temps rejoint le gain natif de B avant la reprise',async()=>{
  const a=clip(260),b=clip(410),p=scratchProposal(song(),song(),finishState());
  const r=await buildScratchTransition(ctx,worker,a,b,p,.35,1,voiceFixture());
  const out=r.buffer.getChannelData(0),x=b.getChannelData(0),first=Math.round(r.plan.Lo*sr);
  assert.ok(r.plan.entryGain<1);
  assert.ok(Math.abs(out[first+40]/x[40]-r.plan.entryGain)<.0001);
  assert.deepEqual(out.slice(first+sr),x.slice(sr,2*sr));
});

test('Les BPM affichés utilisent la cible vérifiée, jamais une simple hypothèse de synchronisation',()=>{
  const env=vm.createContext({CONFIG:{verify:{maxAlignMs:10}}});
  vm.runInContext(section('const rateAtT=', 'let lastDeck='),env);
  const p={tempo:{tA:105.3,tB:98.4,k:1},aRate:{rA:98.4/105.3},Lo:20,align:true,
    rate:{points:[[0,1.014],[1,.973],[2,1]]},verifier:{passed:true,tempo:{targetBPM:98.4},align:{measured:true,maxResidualMs:5}}};
  assert.equal(env.deckTempos(p,1).a,98.4);
  assert.equal(env.deckTempos(p,1).b,98.4);
  assert.equal(env.deckTempos(p,-1).b,98.4);
  assert.equal(env.deckTempos(p,-1).waiting,true);
  assert.equal(env.deckTempos({...p,tempo:{...p.tempo,k:.5}},1).b,196.8);
  for(const q of [{...p,continuity:'phase-reserve'},{...p,verifier:null},
      {...p,verifier:{...p.verifier,align:{measured:true,maxResidualMs:11}}}]){
    assert.ok(!env.deckTempos(q,1).common);
    assert.equal(env.deckTempos(q,1).b,98.4*.973);
  }
  assert.ok(!env.deckTempos(p,20).common);
});

test('GrandMix · deux scratchs possibles, puis une respiration, y compris après rechargement',()=>{
  let state=finishState();
  const heard=[];
  for(let i=0;i<6;i++){
    const p=scratchProposal(song(),song(),state,{grand:true});
    heard.push(!!p);
    const plan=p?{scratch:true,variant:p.variant,effects:[{kind:'scratch',end:1}]}:{T:3};
    heardFinish(state,{kind:'mix',res:{},plan,tClip:0},2);
    state=finishState([state.regular,state.variant,0,state.streak].join(','));
  }
  assert.deepEqual(heard,[true,true,false,true,true,false]);
});

test('GrandMix · de 120 à 95 BPM, scratch de B sur A avant le fondu, restitution exacte de A',async()=>{
  const a=song(48),b=song(),plan={vocalOnly:true,clipStart:42.27};
  b.grid.beatBPM=95;
  b.grid.beats=b.grid.beats.map(t=>t*120/95);
  b.grid.downbeats=b.grid.beats.filter((_,k)=>k%4===0);
  assert.equal(scratchProposal(a,b,finishState(),{grand:true}),null);
  const p=vocalLeadProposal(a,b,plan,finishState());
  assert.deepEqual([p.start,p.end,p.beats.length],[38,42,9]);
  assert.equal(vocalLeadProposal(a,b,plan,finishState(),[],41),null);
  assert.equal(vocalLeadProposal(a,b,plan,finishState('0,1,0,2')),null);
  assert.equal(vocalLeadProposal(a,b,plan,finishState(),[{at:30,end:44}]),null);
  const A=clip(220,0,2,49),v=voiceFixture();
  const r=await buildVocalLead(ctx,worker,A,{name:'B'},p,1,v);
  assert.ok(r,result.why);
  assert.ok(r.gm.vocalLead.events.some(e=>e.kind==='scratch'));
  assert.ok(r.gm.vocalLead.events.every(e=>e.stem==='vocals'&&e.source==='B'));
  for(let c=0;c<2;c++){
    const out=r.buffer.getChannelData(c),dry=A.getChannelData(c).slice(38*sr,Math.round(plan.clipStart*sr));
    assert.deepEqual(out.slice(4*sr-1),dry.slice(4*sr-1));
    assert.ok(out.some((s,i)=>Math.abs(s-dry[i])>.04));
  }
  const state=finishState();
  heardFinish(state,{kind:'mix',res:{grandMixPrepared:r,leadPlayed:true},plan:{T:4},tClip:44},46);
  assert.equal(state.streak,1);
});

test('GrandMix · entrée directe refusée, une seule séparation de B et fondu intact',async()=>{
  let forced=false,advanced=false,calls=0,classic=0,forcedMode=null;
  const diagnostics=[],inputs=[];
  const S={cur:0,nextIdx:1,tracks:[{analysis:song(48),buffer:clip(220,0,2,49)},{analysis:song(),buffer:clip(440)}],finishes:finishState()};
  const x=vm.createContext({S,P:{gen:1},ctx,gmOn:()=>true,ultraOn:()=>advanced,mixAllowed:()=>!forced,cloudUrl:()=> 'https://test.invalid',
    cacheUid:()=> 'moi',advancedSepFor:()=>async()=>({}),incomingVoice:async opts=>{inputs.push(opts);return voiceFixture()},
    AbortController,setTimeout,clearTimeout,cloudQual:()=> 'fast',gmEstimateSec:()=>12,GMS:{},
    ls:key=>key==='djFxMode'?forcedMode:null,ensureCtx:()=>ctx,getBuffer:async i=>S.tracks[i].buffer,curPos:()=>0,
    checkGeneration(){},normGain:()=>1,scratchProposal,vocalLeadProposal,buildVocalLead,buildScratchTransition:async()=>null,diagnostic:(event,info)=>diagnostics.push([event,info]),intensityFor:()=>1,
    ctxOf:()=>'',mixHistory:()=>({}),techniqueFor:()=>null,autoReasonFor:()=>null,lengthFor:()=>null,entryMode:()=>null,
    learnBias:()=>null,learn:{enabled:false},profileStats:()=>null,buildBest:async()=>{classic++;return {plan:{vocalOnly:true,clipStart:null,exit:{time:42.27},fixedAutoMix:true}}}});
  vm.runInContext(section('function proposeFinish(', 'async function scheduleContinuityBackup('),x);

  const w={call(m,transfer){
    if(m.op==='plan')return {plan:{ok:true,plans:[]}};
    assert.equal(m.returnToA,true);calls++;return worker.call(m,transfer);
  }};
  const {res}=await x.buildMix(0,1,{},{worker:w,deferStems:true,gen:1,signal:new AbortController().signal});
  assert.equal(inputs.length,1);
  assert.equal(calls,1,JSON.stringify(diagnostics));
  assert.equal(classic,1);
  assert.equal(res.plan.exit.time,42.27);
  assert.equal(res.grandMixPrepared.owner,'moi');
  assert.equal(res.grandMixPrepared.start,38);
  assert.ok(res.grandMixPrepared.gm.vocalLead);
  const buffer=clip(265,0,2,6),original=buffer.getChannelData(0).slice();
  x.buildBest=async()=>({buffer,plan:{vocalOnly:true,clipStart:42.09,preSec:3,exit:{time:45.09},verifier:{passed:true}}});
  const next=await x.buildMix(0,1,{},{worker:w,deferStems:true,gen:1,signal:new AbortController().signal});
  assert.equal(next.res.plan.vocalEcho.length,4);
  assert.ok(next.res.plan.verifier.truePeakDb<=-1);
  assert.ok(!next.res.grandMixPrepared.echo);
  const rendered=next.res.buffer.getChannelData(0);
  assert.ok(rendered.some((v,i)=>Math.abs(v-original[i])>.015));
  assert.deepEqual(rendered.slice(3*sr),original.slice(3*sr));
  assert.equal(inputs.length,2);
});

test('GrandMix · rappels de voix sur la rampe de A, même en traversant la jonction avec AutoMix',async()=>{
  const {leadElapsedAtSource}=await import('../mix-clock.js');
  const a=song(48),b=song(),A=clip(220,0,2,49),voice=voiceFixture();
  const plan={vocalOnly:true,clipStart:42.09,preSec:3,aRate:{rA:.955}};
  const p=vocalLeadProposal(a,b,plan,finishState()),buffer=clip(265,0,2,5);
  const original=buffer.getChannelData(0).slice();
  const r=await buildVocalLead(ctx,worker,A,{name:'B'},p,1,voice,{plan,buffer});
  assert.ok(r.echo);
  const {sound,taps,peak}=r.echo;
  assert.equal(taps.length,4);
  assert.ok(peak<.892);
  assert.ok(taps[0].start<0&&taps[0].end>0);
  assert.ok(sound[0].length<plan.preSec*sr);
  assert.deepEqual(original,buffer.getChannelData(0),'attendre la validation de la session');
  const pat=[[0,1,2,3],[0,.75,1.5,3],[0,.5,1.5,2.5]][r.gm.vocalLead.variant];
  let prev=Infinity;
  for(const [i,t] of taps.entries()){
    if(i&&Number.isInteger(pat[i]))assert.ok(Math.abs(t.start-leadElapsedAtSource(3,.955,pat[i]/2-.09))<1/sr);
    const start=Math.max(0,Math.round(t.start*sr)),end=Math.round(t.end*sr);
    let power=0;
    for(let k=start;k<end;k++)power+=(sound[0][k]-original[k])**2;
    power=Math.sqrt(power/(end-start));
    assert.ok(power>.0005&&power<prev,[i,power,prev]);prev=power;
  }
  assert.equal(sound[0].at(-1),original[sound[0].length-1]);
  const dry=await buildVocalLead(ctx,worker,A,{name:'B'},p,1,voice,{plan:{...plan,preSec:0},buffer});
  assert.ok(dry&&!dry.echo);
  const high=clip(117,0,2,5);
  high.getChannelData(0).fill(.99);
  const safe=await buildVocalLead(ctx,worker,A,{name:'B'},p,1,voice,{plan,buffer:high});
  assert.ok(safe&&!safe.echo);
  assert.deepEqual(safe.buffer.getChannelData(0),dry.buffer.getChannelData(0));
});

test('Dialogue · la platine suit les deux prises du worker, puis revient au début natif de B',async()=>{
  const p=scratchProposal(song(),song(),finishState()),voice=voiceFixture();
  for(const ch of [voice.L,voice.R]){
    for(let i=sr;i<1.5*sr;i++)ch[i+sr]=ch[i];
  }
  const {plan}=await buildScratchTransition(ctx,worker,clip(240),clip(410),p,1,1,voice);
  const [cut,chirp,answer]=plan.effects;
  assert.ok(Math.abs(answer.src-cut.src-1)<.01);
  assert.equal(scratchPosition(plan,(chirp.end+answer.start)/2).vb,0);
  for(const e of plan.effects){
    assert.equal(scratchPosition(plan,e.start).bPos,voice.offset+e.src);
  }
  assert.ok(Math.abs(scratchPosition(plan,plan.Lo).bPos-plan.entry.time)<1/sr);
});

test('GrandMix · préférer le fondu prolongé à une sortie directe brève et placer les gestes avant ce fondu',async()=>{
  const a=song(120),b=song(120),state=finishState();
  const proposal=scratchProposal(a,b,state,{grand:true,preferOverlap:true});
  assert.equal(proposal,null,'Aucun relais chanté sans harmonie validée');
  const plan={T:20,vocalOnly:true,clipStart:90.2,preSec:9};
  const p=vocalLeadProposal(a,b,plan,state);
  assert.deepEqual([p.start,p.end,p.beats.length],[82,90,17]);
  const r=await buildVocalLead(ctx,worker,clip(237,0,2,121),{name:'B'},p,1,voiceFixture());
  assert.ok(r.gm.vocalLead.events.every(e=>e.source==='B'&&e.stem==='vocals'));
  assert.equal(r.gm.gestureEnd,8);
  assert.ok(Math.abs(r.start+r.buffer.duration-plan.clipStart)<1/sr);
  const late=vocalLeadProposal(a,b,plan,state,null,83);
  assert.equal(late.beats.length,9);
  const interrupted=vocalLeadProposal(a,b,plan,state,[{at:82,end:86}]);
  assert.ok(interrupted.start>=86);
});

test('GrandMix · une seule réponse vocale passe du préfixe à la rampe et finit juste avant B',async()=>{
  const {leadElapsedAtSource}=await import('../mix-clock.js');
  const a=song(48),b=song(48),A=clip(221,0,2,49),voice=voiceFixture(),copy=structuredClone(voice);
  const buffer=clip(265,0,2,12),original=buffer.getChannelData(0).slice();
  const plan={vocalOnly:true,T:20,clipStart:32.2,preSec:10,exit:{time:42},aRate:{rA:.96}};
  b.grid.beatBPM=100;
  const marks=[{at:31.92,end:32.44},{at:37,end:37.42}];
  const p=vocalLeadProposal(a,b,plan,finishState(),marks,0,true);
  const calls=[];
  const mock={call:(m,transfer)=>{
    calls.push(m.times.length);
    assert.ok(m.response&&m.returnToA&&!m.sendEcho);
    assert.equal(m.bBeat,.6);
    assert.equal(m.times.length,37);
    assert.equal(m.times.at(-1),18.2);
    assert.ok(Math.abs(m.times[26]-8.2-leadElapsedAtSource(10,.96,4.8))<1/sr);
    assert.ok(Math.abs(m.words[0][0]-7.92)<1/sr);
    assert.ok(Math.abs(m.words[0][1]-8.2-leadElapsedAtSource(10,.96,.24))<1/sr);
    assert.equal(m.words[1][0],m.times[26]);
    assert.deepEqual(m.L.slice(8.2*sr),original.slice(0,10*sr));
    return worker.call(m,transfer);
  }};
  const r=await buildVocalLead(ctx,mock,A,{name:'B',analysis:b},p,.9,voice,{plan,buffer});
  assert.deepEqual(calls,[37]);
  assert.ok(r.echo?.response&&r.gm.vocalLead.response);
  assert.equal(r.buffer.length,Math.round((plan.clipStart-r.start)*sr));
  assert.equal(r.audibleOffset,-r.buffer.duration);
  assert.equal(r.endOffset,0);
  assert.deepEqual(voice,copy);
  assert.deepEqual(buffer.getChannelData(0),original);
  const {sound,taps,peak}=r.echo;
  assert.ok(peak<=.892);
  assert.ok(taps.some(e=>e.kind==='loop')&&taps.some(e=>e.kind==='scratch'));
  assert.ok(Math.abs(taps.at(-1).end-plan.preSec)<1/sr);
  assert.ok(taps.every(e=>e.source==='B'&&e.stem==='vocals'&&e.end>0));
  assert.equal(sound[0].length,10*sr);
  assert.equal(sound[0].at(-1),original[10*sr-1]);
  for(const t of [0,2,4,6,8,9.5]){
    const i=Math.round(t*sr);
    assert.ok(sound[0].subarray(i,i+(t===9.5?.5:2)*sr).some((v,j)=>Math.abs(v-original[i+j])>.025),t);
  }
  const wav=original.slice();wav.set(sound[0]);
  assert.deepEqual(wav.slice(10*sr),original.slice(10*sr));
});

test('GrandMix · si la rampe est occupée, réutiliser la prise sur le préfixe seul',async()=>{
  const a=song(48),A=clip(225,0,2,49),voice=voiceFixture(),buffer=clip(265,0,2,12);
  const plan={vocalOnly:true,T:20,clipStart:32,preSec:10,exit:{time:42},aRate:{rA:1}};
  const original=buffer.getChannelData(0).slice(),calls=[];
  const p=vocalLeadProposal(a,a,plan,finishState(),[{at:41,end:42}],0,true);
  const wrap={call:(m,transfer)=>{calls.push([m.response,m.times.length]);return worker.call(m,transfer)}};
  const r=await buildVocalLead(ctx,wrap,A,{name:'B',analysis:a},p,1,voice,{plan,buffer});
  assert.deepEqual(calls,[[true,37],[true,17]]);
  assert.ok(!r.echo?.response&&r.gm.vocalLead.response);
  assert.equal(r.buffer.length,8*sr);
  assert.ok(voice.L.length);
  assert.deepEqual(buffer.getChannelData(0),original);
  a.grid.beats[76]+=.2;
  assert.ok(!vocalLeadProposal(a,a,plan,finishState(),[],0,true)?.ramp);
});

test('GrandMix · avec une seule syllabe exploitable, préférer les réponses au fondu sur une paire stable',async()=>{
  const a=song(82),b=song(82),state=finishState(),words=[{at:67.9,end:68.5}];
  const p=scratchProposal(a,b,state,{grand:true,preferOverlap:true,preferResponse:true,wordCues:words});
  assert.ok(p.response&&!p.relay);
  assert.equal(p.beats.length,41);
  const A=clip(221,0,2,83),B=clip(310,0,2,83),voice=voiceFixture();
  const {plan,buffer,resume}=await buildScratchTransition(ctx,worker,A,B,p,1,1,voice);
  assert.ok(plan.response&&!plan.relay);
  assert.ok(plan.effects.filter(e=>e.kind==='scratch').length>=8);
  assert.ok(plan.effects.every(e=>e.stem==='vocals'&&e.source==='B'));
  assert.ok(plan.effects.every(e=>e.end+plan.clipStart<=67.918||e.start+plan.clipStart>=68.482));
  for(const c of [0,1]){
    const x=buffer.getChannelData(c);
    assert.deepEqual(x.slice(6*sr,6.5*sr),A.getChannelData(c).slice(68*sr,68.5*sr));
    assert.ok(x.subarray(19.875*sr,20*sr).every(v=>v===0));
    assert.equal(x.at(-1),B.getChannelData(c)[Math.round(resume*sr)-1]);
  }
  assert.equal(scratchPosition(plan,19.90).phase,'Coupure');
  assert.equal(scratchPosition(plan,20).phase,'Entrée directe');
  assert.ok(heardFinish(state,{kind:'mix',plan,tClip:0,res:{}},19));
  const next=scratchProposal(a,b,state,{grand:true,preferOverlap:true,preferResponse:true});
  assert.notEqual(p.variant,next.variant);
});
