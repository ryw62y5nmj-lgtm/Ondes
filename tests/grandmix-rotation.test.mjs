import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildJoinedGrandMixRecovery,gmOps,gmScene} from '../grandmix.js';
import {chooseRemix} from '../grandmix-remix.js';
import {buildContinuityMix} from '../engine.js';

const sr=8000;
const buffer=x=>({sampleRate:sr,numberOfChannels:1,length:x.length,duration:x.length/sr,getChannelData:()=>x});

// Des attaques brèves et une tenue continue. Les quatre grilles sont
// indépendantes, proches de 90, 90,1, 97 et 101 BPM, avec le premier temps à 0.
function track(id,bpm,kick){
  const step=Math.round(60*sr/bpm),beats=Array.from({length:88},(_,k)=>k*step/sr);
  const x=new Float32Array(step*beats.length);
  let seed=kick;
  for(let i=0;i<x.length;i++){
    const t=i/sr,q=(i%step)/sr;
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    x[i]=.07*Math.sin(2*Math.PI*320*t)+.06*Math.sin(2*Math.PI*155*t)
      +.35*Math.sin(2*Math.PI*kick*q)*Math.exp(-20*q)+.22*(seed/2147483648-1)*Math.exp(-52*q);
  }
  return {key:id,name:id,buffer:buffer(x),analysis:{id,audible:{start:0,end:x.length/sr},
    durationSec:x.length/sr,key:{camelot:'8A',conf:.9},peak:.7,loudness:{integratedLUFS:-14},
    grid:{beatBPM:60*sr/step,confidence:.95,tempoStatus:'stable',beats,pulsesPerBar:4,
      downbeats:beats.filter((_,k)=>k%4===0)}}};
}

// Simuler les transferts de buffers et le statut du worker, y compris les refus.
const engine={async call(m,transfer){
  assert.equal(m.op,'gmRecovery');
  const r=gmOps.gmRecovery(structuredClone(m,{transfer}));
  return {...r,recoveryOk:r.ok,ok:true};
}};

// Utiliser l'historique effectivement écrit par le lecteur à la fin du geste.
// Simuler aussi sa relecture après rechargement, sans copier la logique métier.
const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
function player(saved){
  const x=vm.createContext({ls:(_k,value)=>value==null?saved:saved=value,renderGm(){},P:{startedAt:0}});
  vm.runInContext(section('const diversityKey=','const P={')+section('const GMS={','const gmTrackKey=')+
    section('function finishRestoredGrandMix(', 'function scheduleJoinedRecovery(')+'this.GMS=GMS',x);
  return {history:x.loadDiversity(),x,play(gm){
    const prepared={kind:'integrated',gm},slot={src:{},sourceTime:t=>t};
    x.GMS.sched=slot;
    x.finishRestoredGrandMix(slot,prepared);
    return saved;
  }};
}

test('Un aperçu entendu influence la rotation sans compter comme écoute définitive',()=>{
  const {x}=player();
  const gm={w0:0,localDrums:true,recovery:true,remix:{id:'drumSwap',start:2,end:5}};
  const slot={src:{},sourceTime:t=>t},prepared={kind:'integrated',gm};
  x.GMS.sched=slot;
  x.P.preview=true;
  x.recordGrandMix(slot,prepared,4);
  assert.equal(x.GMS.previewEntries?.length??0,0);
  x.recordGrandMix(slot,prepared,5);
  x.recordGrandMix(slot,prepared,6);
  assert.deepEqual(Array.from(x.GMS.previewEntries),['drumSwap']);
  assert.equal(x.loadDiversity().entries.length,0);
  x.P.preview=false;
  x.recordGrandMix(slot,prepared,5);
  x.finishRestoredGrandMix(slot,prepared);
  assert.deepEqual(Array.from(x.loadDiversity().entries),['drumSwap']);
  assert.equal(x.GMS.previewEntries.length,0);
});

function transition(A,B){
  const a=A.analysis.grid.beats,b=B.analysis.grid.beats;
  const plan={preSec:0,align:true,spectralSweep:true,entry:{time:0},exit:{time:a[40]},clipStart:a[40],
    T:20,Lo:16,beatSec:a[1],barSec:a[4],aRate:{rA:1},rate:{points:[[0,b[1]/a[1]],[20,1]]}};
  const start=Math.round(plan.clipStart*sr);
  const x=A.buffer.getChannelData(0).slice(start,start+plan.T*sr),y=B.buffer.getChannelData(0);
  for(let i=0;i<x.length;i++){
    const w=Math.min(1,i/(plan.Lo*sr));
    x[i]=(1-w)*x[i]+w*y[i];
  }
  return {plan,buffer:buffer(x)};
}

function assertExchanges(gesture,pcm,raw,origin){
  const events=gesture.events.map(e=>[Math.round((origin+e.start)*sr),Math.round((origin+e.end)*sr)]);
  assert.ok(events.length>=3);
  let prev=Math.round((origin+gesture.start)*sr);
  for(const [a,b] of events){
    assert.ok(prev<=a&&b>a);
    assert.deepEqual(pcm.subarray(prev,a),raw.subarray(prev,a),'retour intégral de A entre les prises');
    assert.ok(pcm.subarray(a,b).some((v,i)=>Math.abs(v-raw[a+i])>.05),'prise audible');
    prev=b;
  }
  if(gesture.family==='loop'){
    const [a,b]=events[0],[c,d]=events.at(-1);
    assert.ok(d-c<(b-a)/2,'la boucle se resserre');
    // Au-delà du lissage de bord, les répétitions doivent provenir du
    // même échantillon de B. Autoriser une correction de niveau globale.
    let xx=0,yy=0,xy=0;
    for(let i=.025*sr;i<.065*sr;i++){
      const x=pcm[a+i],y=pcm[c+i];
      xx+=x*x;yy+=y*y;xy+=x*y;
    }
    assert.ok(xy>.999*Math.sqrt(xx*yy),'même attaque rappelée au dernier cut');
  }
}

test('AutoMix + GrandMix, trois titres entrants à zéro donnent trois gestes audibles, sans couche filtrée',async()=>{
  const tracks=[track('a',90,60),track('b',90.1,100),track('c',97,55),track('d',101,88)];
  const played=[];
  let saved;
  for(let i=0;i<3;i++){
    const A=tracks[i],B=tracks[i+1],base=transition(A,B),dry=base.buffer.getChannelData(0).slice();
    const {history,play}=player(saved);
    const r=await buildJoinedGrandMixRecovery({engine,base,A,B,recentEntries:history.entries,
      recentEntryVariant:history.entryVariant,recentRemixes:history.remixes,recentVariants:history.variants});
    assert.ok(r.ok,r.why);
    assert.equal(r.metrics.sepCalls,0);
    const {gm,prefix}=r,gesture=gm.remix??gm.djEntry;
    assert.ok(gesture,'aucune annonce générique');
    const family=gm.remix?.id??gm.djEntry.family;
    if(i===0)assert.equal(family,'drumSwap');
    assert.ok(!played.includes(family),'geste déjà joué '+family);
    assert.doesNotMatch(gmScene(gm,gesture.start+.1),/filtr/i);
    assert.doesNotMatch(gm.donors[0].note??'',/filtr/i);
    assert.ok(prefix&&r.offset+gesture.end<=1/sr);
    const from=Math.round((prefix.duration+r.offset+gesture.start)*sr);
    const to=Math.round((prefix.duration+r.offset+gesture.end)*sr);
    const end=Math.round(base.plan.clipStart*sr),raw=A.buffer.getChannelData(0).subarray(end-prefix.L.length,end);
    assert.ok(from>=0&&to<=raw.length&&from<to);
    if(gm.djEntry)assertExchanges(gesture,prefix.L,raw,prefix.duration+r.offset);
    for(const channel of ['L','R']){
      const pcm=prefix[channel];
      let energy=0,delta=0;
      for(let j=from;j<to;j++){
        energy+=raw[j]**2;
        delta+=(pcm[j]-raw[j])**2;
      }
      assert.ok(delta>.01*energy,'différence trop faible sur le geste '+family);
      assert.deepEqual(pcm.subarray(0,from),raw.subarray(0,from));
      assert.deepEqual(pcm.subarray(to),raw.subarray(to));
      assert.deepEqual(r[channel],dry,'aucun ajout sur les 20 secondes du raccord AutoMix');
    }
    played.push(family);
    saved=play(gm);
    assert.deepEqual(Array.from(player(saved).history.entries),played);
  }
  assert.deepEqual(played.sort(),['cuts','drumSwap','loop']);
});

test('GrandMix refuse les deux pistes muettes malgré une grille réputée fiable',async()=>{
  const A=track('a',90,60),B=track('b',97,100);
  for(const t of [A,B])t.buffer.getChannelData(0).fill(0);
  const base=transition(A,B);
  const r=await buildJoinedGrandMixRecovery({engine,base,A,B,recentEntries:[],recentRemixes:[]});
  assert.equal(r.ok,false);
  assert.ok(base.buffer.getChannelData(0).every(v=>v===0));
});

test('GrandMix ne découpe pas une note tenue en la prenant pour des attaques de B',async()=>{
  const A=track('a',90,60),B=track('b',97,100);
  const b=B.buffer.getChannelData(0);
  // La phase diffère légèrement entre les fenêtres de mesure, sans frappe.
  for(let i=0;i<b.length;i++)b[i]=.15*Math.sin(2*Math.PI*60*i/sr);
  const base=transition(A,B);
  const r=await buildJoinedGrandMixRecovery({engine,base,A,B,recentEntries:[],recentRemixes:[]});
  assert.equal(r.ok,false);
});

test('GrandMix natif, geste sur la grille de A avant le raccord non aligné, reprise inchangée',async()=>{
  const A=track('a',93.6,60),B=track('b',97,100);
  const ctx={sampleRate:sr,createBuffer(ch,n){
    const data=Array.from({length:ch},()=>new Float32Array(n));
    return {...buffer(data[0]),numberOfChannels:ch,getChannelData:i=>data[i]};
  }};
  const base=buildContinuityMix(ctx,A,B);
  const {plan,resume}=base,start=Math.round(plan.preSec*sr);
  const tail=[0,1].map(c=>base.buffer.getChannelData(c).slice(start));
  assert.equal(plan.continuity,'native');
  assert.equal(plan.align,false);
  const r=await buildJoinedGrandMixRecovery({engine,base,A,B,recentEntries:['drumSwap'],recentRemixes:['drumSwap']});
  assert.ok(r.ok,r.why);
  assert.equal(r.metrics.sepCalls,0);
  const gesture=r.gm.djEntry;
  assert.ok(gesture&&r.offset+gesture.end<=plan.preSec+1/sr);
  for(const t of [gesture.start,gesture.end]){
    const source=plan.clipStart+r.offset+t;
    assert.ok(A.analysis.grid.beats.some(beat=>Math.abs(beat-source)<=1/sr),'sur un temps réel de A');
  }
  assert.deepEqual(r.L.subarray(start),tail[0]);
  assert.deepEqual(r.R.subarray(start),tail[1]);
  assert.equal(base.resume,resume);
});

test('Trois aperçus sur les mêmes pistes séparées, trois remixes distincts sans historique persistant',()=>{
  const {x}=player();
  const part={level:{drums:.1,bass:.1,other:.08},active:{drums:1,bass:1,other:1},attack:Array(16).fill(.08)};
  const beats=Array.from({length:17},(_,i)=>i/2);
  const seen=[];
  x.P.preview=true;
  for(let i=0;i<8;i++){
    const {recentRemixes:history,recentEntries}=x.mixHistory();
    assert.deepEqual(Array.from(history),seen);
    const remix=chooseRemix({a:part,b:part,beats,until:8,harmony:.9,vocal:true,history,recentEntries,
      eligible:['drums','groove','hybrid','melody']});
    assert.ok(!seen.slice(-2).includes(remix.id));
    const slot={src:{},sourceTime:t=>t},prepared={kind:'joined',gm:{w0:0,remix:{...remix,end:8}}};
    x.GMS.sched=slot;
    x.recordGrandMix(slot,prepared,7.99);
    assert.deepEqual(Array.from(x.mixHistory().recentRemixes),seen);
    x.recordGrandMix(slot,prepared,8);
    x.finishRestoredGrandMix(slot,prepared);
    seen.push(remix.id);
  }
  assert.deepEqual(seen.slice(0,2),['drumSwap','grooveSwap']);
  assert.equal(new Set(seen).size,7);
  assert.equal(x.loadDiversity().remixes.length,0);
  assert.equal(x.loadDiversity().entries.length,0);
  x.clearPreviewHistory();
  assert.equal(x.mixHistory().recentRemixes.length,0);
  assert.equal(x.mixHistory().recentEntries.length,0);
});

test('AutoMix mémorise une entrée terminée avant un saut, une seule fois, et sépare écoute et aperçu',()=>{
  const {x}=player();
  const sc={kind:'mix',tClip:10,res:{},plan:{djEntry:{family:'cuts',variant:2,start:0,end:2}}};
  x.ctx={currentTime:11.95};
  x.ultraKill=()=>{};
  x.releaseFinishedMix=()=>{};
  vm.runInContext(section('function killSched()', 'function stopAll('),x);
  x.P.sched=sc;
  x.killSched();
  assert.equal(x.mixHistory().recentEntries.length,0);
  x.P.sched=sc;x.P.preview=true;
  x.recordAutoMix(sc,12);
  x.recordAutoMix(sc,13);
  assert.deepEqual(Array.from(x.mixHistory().recentEntries),['cuts']);
  assert.equal(x.mixHistory().recentEntryVariant,2);
  assert.equal(x.loadDiversity().entries.length,0);
  x.P.preview=false;
  x.ctx.currentTime=12;
  x.killSched();
  x.P.sched={...sc};
  x.recordAutoMix(x.P.sched,15);
  assert.deepEqual(Array.from(x.loadDiversity().entries),['cuts']);
  assert.equal(x.GMS.previewEntries.length,0);
  x.P.startedAt=13;
  x.P.sched={...sc,res:{}};
  x.recordAutoMix(x.P.sched,15);
  assert.deepEqual(Array.from(x.mixHistory().recentEntries),['cuts']);
});

test('Dernière prise avant un saut et aperçu sans entrée nommée',()=>{
  const {x}=player();
  const slot={src:{},sourceTime:t=>t},djEntry={family:'cuts',start:0,end:2,events:[{start:1.5,end:1.75}]};
  const prepared={kind:'integrated',gm:{w0:0,djEntry}};
  x.GMS.sched=slot;
  x.recordGrandMix(slot,prepared,1.74);
  assert.equal(x.loadDiversity().entries.length,0);
  x.recordGrandMix(slot,prepared,1.95);
  assert.equal(x.loadDiversity().entries.join(','),'cuts');
  x.P.preview=true;
  const relay={kind:'joined',gm:{w0:0,vocalRelay:{}}};
  x.finishRestoredGrandMix(slot,relay);
  assert.equal(relay.previewHeard,true);
  assert.equal(x.mixHistory().recentEntries.join(','),'cuts');
  assert.equal(x.mixHistory().recentRemixes.length,0);
});

test('GrandMix · une batterie récente ne bloque plus le seul secours local aligné',async()=>{
  const A=track('a',90,60),B=track('b',90.1,100),base=transition(A,B);
  base.plan.vocalOnly=true;
  const r=await buildJoinedGrandMixRecovery({engine,base,A,B,recentEntries:['drumSwap'],recentRemixes:['drumSwap']});
  assert.ok(r.ok,r.why);
  assert.equal(r.gm.remix.id,'drumSwap');
  assert.ok(!r.gm.djEntry);
});
