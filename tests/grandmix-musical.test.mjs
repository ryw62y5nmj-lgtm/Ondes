import test from 'node:test';
import assert from 'node:assert/strict';
import {applyFixedSweep} from '../engine.js';
import {buildGrandMix,gmOps,gmGains,grandMixHandoffEnd} from '../grandmix.js';
import {chooseRemix} from '../grandmix-remix.js';

test('GrandMix cale la prise sur un appui actif de B, puis la basse sur un début de mesure',()=>{
  const beats=Array.from({length:17},(_,i)=>i*.55+.014*Math.sin(i));
  const parts={level:{drums:.07,bass:.08},active:{drums:.8,bass:.85},attack:Array(16).fill(.1),
    perBeat:{drums:Array(16).fill(.07),bass:Array(16).fill(.08)}};
  const pick=limit=>chooseRemix({a:parts,b:parts,beats,until:beats.at(-1),eligible:['drums','groove'],
    vocalOnly:true,history:['drumSwap'],downbeatLimit:limit});
  const p=pick(beats[8]);
  assert.equal(p.id,'grooveSwap');
  assert.equal(p.drums[1],beats[4]-.024);
  assert.equal(p.bass[1],beats[8]-.024);
  assert.ok(Math.abs((p.drums[1]-p.drums[0])/(beats[4]-beats[3])-.2)<1e-8);
  const short=pick(beats[4]);
  assert.equal(short.drums[1],beats[2]-.024);
  assert.equal(short.bass[1],beats[4]-.024);
  parts.perBeat.drums[4]=0;
  parts.perBeat.bass[4]=0;
  const late=pick(beats[8]);
  assert.equal(late.drums[1],beats[2]-.024);
  assert.equal(late.bass[1],beats[8]-.024);
  parts.perBeat.bass.fill(0);
  assert.equal(pick(beats[8]).id,'drumSwap');
  parts.perBeat.drums.fill(0);
  assert.equal(pick(beats[8]),null);
});

// Des signaux distincts pour mesurer chaque instrument dans les deux canaux
// du rendu final. Seul le séparateur et la mesure de phase sont simulés.
const sr=8000,duration=140;
const freqs=[{drums:140,bass:60,vocals:340,other:580},{drums:220,bass:80,vocals:460,other:820}];
function tone(hz,n,hit=false){
  const cycle=Float32Array.from({length:sr},(_,i)=>{
    const attack=hit?1.8*Math.exp(-(i%(sr/2))/(sr*.015)):0;
    return .06*(1+attack)*Math.sin(2*Math.PI*hz*i/sr);
  });
  return Float32Array.from({length:n},(_,i)=>cycle[i%sr]);
}
function track(index){
  const n=duration*sr,data=new Float32Array(n);
  for(const [role,hz] of Object.entries(freqs[index])){
    const x=tone(hz,sr,role==='drums');
    for(let i=0;i<n;i++)data[i]+=x[i%sr];
  }
  return {sampleRate:sr,numberOfChannels:1,length:n,getChannelData:()=>data};
}
function amplitude(pcm,start,hz){
  let x=0,y=0;
  for(let i=0;i<sr/4;i++){
    const a=2*Math.PI*hz*i/sr;
    x+=pcm[start+i]*Math.cos(a);
    y+=pcm[start+i]*Math.sin(a);
  }
  return 8*Math.hypot(x,y)/sr;
}
test('Groove Swap conserve les attaques, puis tient la basse B jusqu’à l’ouverture du filtre AutoMix',async()=>{
  const beats=Array.from({length:duration*2},(_,i)=>i/2);
  const analysis={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>!(i%4)),confidence:.95,tempoStatus:'stable'},
    durationSec:duration,sections:[{startBar:0,endBar:70,label:'body'}],
    perBar:{barLUFS:Array(70).fill(-14),activity:Array(70).fill(.65),lowActivity:Array(70).fill(.5)},
    audible:{start:0,end:duration}};
  const plan={exit:{time:100,bar:50},clipStart:96,preSec:4,entry:{time:18,bar:9},Lo:20,T:20,
    barSec:2,beatSec:.5,align:true,aRate:{rA:1},grandMixRequested:true,
    spectralSweep:true,automation:[],rate:{points:[[0,1],[20,1]]},vocalOnly:true};
  applyFixedSweep(plan.automation,[],plan.Lo,'filter-blend');
  const handoff=grandMixHandoffEnd(plan),a=track(0),b=track(1);
  const spectrum=Float32Array.from({length:12000},(_,i)=>+(i%12===1));
  let calls=0,drumGain;
  const separate=async L=>Object.fromEntries(Object.entries(freqs[calls++===0?1:0]).map(([role,hz])=>{
    const v=tone(hz,L.length,role==='drums');
    return [role,{L:v,R:v.slice()}];
  }));
  const engine={async call(m){
    if(m.op==='gmRender'){
      const out=gmOps.gmRender(m);
      drumGain=out.lev['0.drums'];
      return out;
    }
    if(m.op!=='gmStretch')return gmOps[m.op](m);
    const L=b.getChannelData(0).slice(0,m.n);
    return {L,R:L.slice(),i0:0,align:{ok:true,afterMs:0,clockPreserved:true},clicksIn:0};
  }};
  const r=await buildGrandMix({A:{key:'a',analysis,buffer:a},incomingKey:'b',incomingPlan:plan,
    cands:[{key:'b',name:'B',analysis,load:async()=>b}],earliest:10,handoff,limit:handoff+3.25,
    rhythmPriority:true,recoverVariants:true,allowShort:true,beforeRequired:true,originalGrid:analysis.grid,
    recentRemixes:['drumSwap'],recentVariants:['drums'],chroma:new Map([['a',spectrum],['b',spectrum]]),engine,separate});
  assert.ok(r.ok,r.why);assert.equal(calls,2);assert.equal(r.metrics.holeSec,0);assert.ok(r.metrics.peakValid);
  const {gm}=r,p=gm.remix;
  assert.equal(p.id,'grooveSwap');
  assert.deepEqual(gm.cuts,[]);assert.ok(!gm.djEntry);
  const enter=plan.exit.time-gm.w0;
  assert.ok(p.drums[1]<enter-.5&&p.bass[0]>p.drums[1]);
  assert.ok(p.bassRelease[0]>gm.melodyRelease.t&&p.bassRelease[1]<p.end);
  const cutoff=plan.automation.find(e=>e.target==='B.hpfHz').points;
  assert.ok(cutoff.findLast(e=>e.t<=p.bassRelease[0]-enter).v<46);
  const at=t=>Math.round((t-r.clipT0)*sr);
  // Chaque paire de faders reste complémentaire, y compris au retour.
  for(let k=0;k<=gm.T*500;k++){
    const g=gmGains(gm,k/500);
    for(const role of ['drums','bass'])assert.ok(Math.abs(g.A[role]+g.D[0][role]-1)<1e-9);
    assert.equal(g.A.vocals,1);assert.equal(g.A.other,1);
  }
  for(const pcm of [r.L,r.R]){
    assert.deepEqual(pcm.slice(0,at(p.start-.002)),a.getChannelData(0).slice(r.a0,r.a0+at(p.start-.002)));
    const onset=at(p.drums[1]+.024),kick=tone(220,sr,true);
    for(let i=0;i<sr*.01;i++){
      const expected=drumGain*kick[i]+[60,340,580].reduce((v,hz)=>v+.06*Math.sin(2*Math.PI*hz*i/sr),0);
      assert.ok(Math.abs(pcm[onset+i]-expected)<.00001);
    }
    const beforeBass=at(p.drums[1]+.15);
    assert.ok(amplitude(pcm,beforeBass,60)>.04&&amplitude(pcm,beforeBass,80)<.001);
    // Garder la fenêtre de mesure entre les transitoires de percussion.
    for(const time of [p.bass[1]+.15,gm.melodyRelease.t+.5,p.bassRelease[0]-.45]){
      const t=Math.floor(time*2)*.5+.125;
      assert.ok(amplitude(pcm,at(t),80)>.04);
      assert.ok(amplitude(pcm,at(t),60)<.001);
      assert.ok(amplitude(pcm,at(t),340)>.04&&amplitude(pcm,at(t),460)<.001);
    }
    assert.deepEqual(pcm.slice(-sr/2),a.getChannelData(0).slice(r.a0+r.n-sr/2,r.a0+r.n));
  }
});
