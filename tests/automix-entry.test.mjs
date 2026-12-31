import test from 'node:test';
import assert from 'node:assert/strict';
import {planTransition,autoMixContractViolations,energyRecoveryVariant,compensationDb,CONFIG} from '../engine.js';

function track(id,bpm=120,key='8A',confidence=.95){
  const durationSec=128,nb=Math.floor(durationSec*bpm/240)+1;
  const beats=Array.from({length:nb*4},(_,i)=>i*60/bpm);
  return {id,durationSec,audible:{start:0,end:durationSec},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence,downbeats:beats.filter((_,i)=>!(i%4)),beats,tempoStatus:'stable'},
    key:{camelot:key,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(nb).fill(.15),
    perBar:{barLUFS:Array(nb).fill(-14),activity:Array(nb).fill(.85),lowActivity:Array(nb).fill(.8)},sections:[]};
}
function plans(options={},b=track('B'),a=track('A')){
  const result=planTransition(a,b,'equilibre',{fixedAutoMix:true,...options});
  assert.ok(result.ok,result.reason);
  return result.plans;
}

test('AutoMix espace entrée et gestes sans déplacer le raccord, même avec deux tempos différents',()=>{
  const a=track('A',90),b=track('B',97);
  const p=plans({},b,a)[0];
  assert.ok(p.djEntry);
  const times=p.djEntry.beatTimes;
  assert.equal(times[0],0);
  assert.ok(times.every((t,i)=>Math.abs(t-i*p.beatSec)<.001));
  const q=plans({recentEntries:[p.djEntry.family]},b,a)[0];
  assert.ok(q.djEntry);
  assert.notEqual(q.djEntry.family,p.djEntry.family);
  for(const key of ['exit','entry','T','Lo','preSec','rate','gains','automation'])assert.deepEqual(p[key],q[key]);
  for(const plan of [p,q]){
    assert.deepEqual(autoMixContractViolations(plan),[]);
    assert.ok(plan.djSequence[0].start>=plan.djEntry.end+.5*plan.beatSec);
    assert.ok(plan.djSequence.at(-1).start+plan.djSequence.at(-1).duration<plan.Lo*.62);
    const retry=energyRecoveryVariant(plan);
    assert.ok(!retry.djEntry);
    assert.deepEqual(autoMixContractViolations(retry),[]);
  }
});

test('AutoMix garde les choix explicites et laisse les autres modes gérer leurs propres entrées',()=>{
  for(const options of [{grandMix:true},{ultraMix:true},{djFxMode:'scratch'},{djFxMode:'off'}]){
    const all=plans(options);
    assert.ok(all.every(p=>!p.djEntry));
    if(options.djFxMode==='scratch')assert.ok(all.every(p=>p.djSequence.some(g=>g.type==='scratch')));
  }
  for(const b of [track('B',120,'3A',.61),track('B',120,'8A',.25)])
    assert.ok(plans({},b).every(p=>!p.djEntry));
});

test('Mi-tempo et tonalités éloignées, seuls les cuts courts sur les pulsations fiables sont proposés',()=>{
  const a=track('A',35,'6A',.76),b=track('B',35,'9A',.85);
  for(const {grid} of [a,b]){
    grid.pulsesPerBar=8;
    grid.pulseBPM=70;
    grid.pulses=grid.beats.flatMap(t=>[t,t+60/70+.005]);
    Object.assign(grid,{hitRate:1,stabilityCV:.004});
  }
  a.grid.tempoStatus='uncertain';
  const p=plans({},b,a)[0];
  assert.equal(p.djEntry?.family,'cuts');
  assert.equal(p.djEntry.distantKey,true);
  assert.ok(Math.abs(p.djEntry.beatTimes[1]-(60/70+.005)/p.aRate.rA)<.001);
  assert.ok(p.djEntry.end<p.djSequence[0].start);
  assert.deepEqual(autoMixContractViolations(p),[]);
  const next=plans({recentEntries:['cuts'],recentEntryVariant:p.djEntry.variant},b,a)[0];
  assert.notEqual(next.djEntry.variant,p.djEntry.variant);
  a.grid.hitRate=.6;
  assert.ok(plans({},b,a).every(p=>!p.djEntry));
});

test('La deuxième correction après une entrée reste cumulative et plafonnée à 3 dB',()=>{
  const first=compensationDb(0,-4,1);
  assert.equal(first,2.5);
  assert.equal(compensationDb(first,-1,1,false,false,true),3);
  assert.equal(compensationDb(first,-1,.5,false,false,true),1.5);
  assert.equal(compensationDb(first,-1,1,true,false,true),0);
  assert.equal(compensationDb(first,-1,1),1.5);
});

test('Le worker fait entendre B dans les médiums dès l’entrée, préserve la rampe et rend la main au balayage',async t=>{
  let result;
  globalThis.self={postMessage:r=>{result=r}};
  t.after(()=>{delete globalThis.self});
  await import('../engine-worker.js?automix-entry');
  const call=data=>{
    self.onmessage({data});
    assert.ok(result.ok,result.error);
    return result;
  };
  const sr=8000,n=sr*6,lead=sr,plan=plans()[0],entry=plan.djEntry;
  const tone=(f,n)=>Float32Array.from({length:n},(_,i)=>.2*Math.sin(2*Math.PI*f*i/sr));
  const A={L:tone(595,n+lead),R:tone(662,n+lead),off:lead,lead};
  const B={L:tone(843,n),R:tone(913,n)};
  for(const c of ['L','R']){
    A[c].fill(0,0,lead);
    for(let i=0;i<n;i++)A[c][i+lead]+=.25*Math.sin(2*Math.PI*90*i/sr);
  }
  const curve=value=>Float32Array.of(value,value);
  const render=(djEntry,input=B)=>call({op:'decks',sr,n,A,B:input,hz:1,
    p:{Lo:6,spectralSweep:true,gainA:.9,gainB:.8,djEntry},
    cvA:{gain:curve(1),lpfHz:curve(9000)},cvB:{gain:curve(0),hpfHz:curve(9000)}});
  const base=render(null),dry=render(entry);
  assert.deepEqual(dry.djEntry,entry);
  assert.deepEqual(dry.Alead,base.Alead);
  const end=Math.round(entry.end*sr);
  for(const c of ['L','R']){
    assert.ok(dry.B[c].subarray(0,end).some(x=>Math.abs(x)>.05));
    assert.ok(dry.A[c].subarray(0,end).some((x,i)=>Math.abs(x-base.A[c][i])>.05));
    for(const deck of ['A','B'])assert.deepEqual(dry[deck][c].subarray(end),base[deck][c].subarray(end));
  }
  assert.deepEqual(render(entry,{L:new Float32Array(n),R:new Float32Array(n)}),base);
  // La fin de B sert de référence de grave au contrôle, comme dans le clip complet.
  for(const c of ['L','R']){
    dry.A[c].fill(0,n-sr);
    dry.B[c].set(tone(90,sr),n-sr);
  }
  const {report}=call({op:'stems',A:dry.A,B:dry.B,sr,Lo:6});
  assert.ok(report.bassOverlapSec<=CONFIG.verify.maxBassOverlapSec);
});

test('AutoMix sans batterie isolable varie les trois entrées admissibles sur des titres proches',()=>{
  for(const bpm of [90,140]){
    const recentEntries=[],recentTechniques=[],recentProfiles=[],recentGesturePairs=[];
    let recentEntryVariant=null;
    for(let i=1;i<=3;i++){
      const p=plans({recentEntries,recentEntryVariant,recentTechniques,recentProfiles,recentGesturePairs},
        track(i+1,bpm),track(i,bpm))[0];
      assert.deepEqual(autoMixContractViolations(p),[]);
      assert.ok(p.djEntry);
      recentEntries.push(p.djEntry.family);
      recentEntryVariant=p.djEntry.variant;
      recentTechniques.push(p.technique);
      recentProfiles.push(p.technique+'|'+p.sweepProfile);
      recentGesturePairs.push(p.djSequence.map(g=>g.type).join('>'));
    }
    assert.deepEqual(recentEntries.sort(),['combo','cuts','loop'],bpm+' BPM');
  }
});
