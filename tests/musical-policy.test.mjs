import {test} from 'node:test';
import {deckProcess} from '../dsp.js';
import {loudness} from '../analysis.js';
import {sampleCurve,autoOf} from '../engine.js';
import assert from 'node:assert/strict';
import {adaptRecoveryEnergy,synchronizedReserveScore,compensationDb,energyRecoveryVariant,grandMixGrid,planTransition,autoIntensity,adaptiveDeckRates,prioritizeMixAttempts,crossedSweepVariant,preferGrandMixWindows,buildBest} from '../engine.js';
import {incomingSourceAt} from '../mix-clock.js';
import {grandMixHandoffEnd,gmWindow,incomingMelodyAnchor,joinedGrandMixWindow} from '../grandmix.js';
import {setMaxGap,enhancementPolicy,localEvidence} from '../musical-policy.js';

function song(id,bpm=120,camelot='8A'){
  const bar=240/bpm,beats=Array.from({length:321},(_,i)=>i*bar/4),duration=bar*80;
  return {id,durationSec:duration,audible:{start:0,end:duration},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats:beats.filter((_,i)=>!(i%4)),tempoStatus:'stable'},
    key:{camelot,conf:0.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(80).fill(.15),
    perBar:{barLUFS:Array(80).fill(-14),activity:Array(80).fill(.6),lowActivity:Array(80).fill(.6)},
    sections:[{label:'intro?',startBar:0,end:bar*8},{label:'body',startBar:8,end:duration}]};
}
const plans=(a,b,opts={})=>{
  const r=planTransition(a,b,autoIntensity(a,b).intensity,{adaptive:true,entryMode:'dj',grandMix:true,...opts});
  assert.equal(r.ok,true,r.reason);return r.plans;
};
test('mêmes tempos, passage filtré équilibré, une famille GrandMix possible sans repli natif',()=>{
  const a=song('a'),b=song('b'),all=plans(a,b),p=all[0];
  assert.equal(p.technique,'filter-blend');assert.equal(p.lead,null);
  assert.ok(!p.effects.some(e=>e.type==='midSwap'));assert.equal(p.policy.separate,false);
  assert.equal(p.policy.grandMix,true);assert.ok(p.entry.bar<=8);
  assert.ok(all.every(p=>p.align&&!p.fallback));
  const end=grandMixHandoffEnd(p);
  assert.ok(end>p.exit.time+p.barSec*.5&&end<p.exit.time+p.Lo);
  const w=joinedGrandMixWindow(a,b,p,{earliest:1,limit:Math.min(a.durationSec,end+2+1.25),estimateSec:()=>0,handoff:end,maxBars:4});
  assert.ok(w.ok,w.why);assert.ok(w.w0<p.exit.time&&w.w1>=end);
});
test('86 → 75,6 BPM, calage sur le tempo natif entrant',()=>{
  const p=plans(song('a',86),song('b',75.6))[0];
  assert.ok(p.align);assert.ok(p.aRate.rA<1);assert.ok(Math.abs(p.rate.overlap-1)<.002);
  assert.ok(Math.abs(86*p.aRate.rA-75.6*p.rate.overlap)<.002);
  assert.ok(p.policy.grandMix);assert.equal(p.rate.points.at(-1)[1],1);
});
test('octaves de tempo, écart extrême et mouvement variable',()=>{
  for(const bpm of [60,240]){
    const p=plans(song('a'),song('b',bpm))[0];
    assert.equal(p.tempo.k,120/bpm);assert.equal(p.rate.overlap,1);
  }
  const far=plans(song('a'),song('b',89))[0];
  assert.ok(far.align);assert.ok(Math.abs(120*far.aRate.rA-89*far.tempo.k*far.rate.overlap)<.02);assert.equal(far.rate.points.at(-1)[1],1);
  const b=song('b');b.grid.tempoStatus='variable';
  const p=plans(song('a'),b)[0];assert.equal(p.route.kind,'guarded');
  assert.ok(p.overlapBars<=p.route.maxBars&&p.policy.grandMix);
});
test('écarts de tempo adaptables, grille absente : aucun fondu natif',()=>{
  const a=song('a',180),b=song('b');b.grid.confidence=.3;
  const r=planTransition(a,b,'dj',{adaptive:true});
  assert.equal(r.ok,true);assert.ok(r.plans.every(p=>p.align&&!p.fallback));
  b.grid.downbeats=[];
  const missing=planTransition(a,b,'dj',{adaptive:true});
  assert.equal(missing.ok,false);assert.equal(missing.code,'GRILLE_INDISPONIBLE');
  assert.equal(planTransition(a,b,'dj',{adaptive:true,minStart:a.durationSec-1}).ok,false);
});
test('93.3 vers 89.5, confiance très faible : A rejoint B avant le balayage',()=>{
  const a=song('a',93.3,'12A'),b=song('b',89.5,'2A');
  a.grid.confidence=.18;a.grid.tempoStatus='uncertain';
  const all=plans(a,b),p=all[0];
  assert.ok(all.every(p=>p.align&&!p.fallback&&p.Lo>=10&&p.T<=30));
  assert.ok(p.route.recovery);assert.ok(p.preSec>0);
  assert.ok(Math.abs(p.aRate.rA*93.3-89.5)<.003);
  assert.ok(Math.abs(p.rate.overlap-1)<.002);
  assert.ok(p.automation.some(x=>/\.(lpfHz|hpfHz)$/.test(x.target)));
  a.grid.tempoStatus='unknown';
  const guarded=plans(a,b);
  assert.ok(guarded.every(p=>p.align&&p.route.kind==='guarded'&&p.overlapBars<=8));
});
test('le rendu strict refuse tout plan natif même fourni par un ancien cache',async()=>{
  await assert.rejects(buildBest(null,null,null,null,[{align:false}],{requireAligned:true}),/Aucune des 0 transitions/);
});
test('intro courte, couplet préservé et dissonance',()=>{
  const a=song('a'),b=song('b');b.sections[0].label='body';
  assert.ok(plans(a,b).filter(p=>p.align).every(p=>p.policy.grandMix&&p.entry.time===0));
  b.sections[0]={startBar:0,label:'intro?',end:1};
  assert.ok(plans(a,b)[0].policy.grandMix);
  const c=song('c',120,'2A'),p=plans(a,c)[0];
  assert.equal(p.route.kind,'separate');assert.equal(p.technique,'filter-sweep');
  assert.ok(p.policy.grandMix&&p.policy.separate);
  c.perBar.activity.fill(.2);assert.ok(!plans(a,c)[0].policy.separate);
});
test('GrandMix accepte le premier temps entrant et une variation modérée de vitesse',()=>{
  const route={kind:'natural'},evidence={density:.7},rate=[[0,.86],[4,1.14]];
  assert.equal(enhancementPolicy(route,'filter-sweep',true,evidence,rate).grandMix,true);
  const allowed=()=>enhancementPolicy(route,'filter-sweep',true,evidence,[[0,.84],[4,1]]).grandMix;
  assert.equal(allowed(),true);
  try{setMaxGap(.12);assert.equal(allowed(),false)}finally{setMaxGap(.34)}
  assert.equal(enhancementPolicy(route,'loop',true,evidence,rate).grandMix,false);
  assert.equal(enhancementPolicy(route,'percussion-bridge',true,evidence,rate).grandMix,true);
  assert.equal(enhancementPolicy(route,'filter-sweep',false,evidence,rate).grandMix,false);
});
test('priorité aux ruptures de phrase et aux passages moins chargés',()=>{
  const a=song('a'),b=song('b'),base=localEvidence(a,b,32,8,4,1);
  a.perBar.phraseStrength=[];a.perBar.phraseStrength[32]=1;
  b.perBar.lowActivity.fill(0);
  assert.ok(localEvidence(a,b,32,8,4,1).bonus>base.bonus);
});
test('horloge GrandMix et reprise native à l’échantillon près, sans bosse de gain',async()=>{
  const p={exit:{time:100},entry:{time:16},bDelay:.25,advanceSec:.008,rate:{points:[[0,1]]}};
  assert.ok(Math.abs(incomingSourceAt(p,100.25)-16.008)<1e-8);
  let result;globalThis.self={postMessage:r=>{result=r}};
  await import('../engine-worker.js');
  const sr=22050,L=Float32Array.from({length:2*sr},(_,i)=>.3*Math.sin(i*.15));
  const A={L,R:L},fixedAdvance=p.advanceSec;
  self.onmessage({data:{op:'prepare',sr,A,B:A,startIn:1500,outLen:sr,Lo:1,rate:[[0,1],[1,1]],xfSec:.03,fixedAdvance}});
  assert.ok(result.ok,result.error);const start=1500+Math.round(sr*fixedAdvance);
  assert.equal(result.resume,start+sr);assert.deepEqual(result.L,L.slice(start,start+sr));
});


 test('large tempo gaps share the stretch symmetrically',()=>{for(const rate of [89/120,120/89]){const p=adaptiveDeckRates({rate,mode:'ramp'});assert.ok(Math.abs(Math.log(p.rA))<=.175);assert.ok(Math.abs(Math.log(p.rB))<=.175);assert.ok(Math.abs(p.rB-rate*p.rA)<1e-9);}});

test('98 to 99 and 99 to 98 prioritize synchronized native incoming tempo',()=>{for(const [a,b] of [[98,99],[99,98]]){const p=plans(song('a',a),song('b',b))[0];assert.ok(p.align);assert.ok(Math.abs(p.rate.overlap-1)<.002);assert.ok(Math.abs(a*p.aRate.rA-b)<.002);assert.ok((p.aRate.rA-1)*(b-a)>0);}});
test('distinct synchronized points precede repeated points and fallback',()=>{const p=(e,align=true,fallback=false)=>({exit:{bar:e},entry:{bar:0},overlapBars:4,align,fallback});const a=p(1),b=p(1),c=p(2),d=p(3,false),f=p(4,false,true);assert.deepEqual(prioritizeMixAttempts([a,b,d,c,f]),[a,c,b,d,f]);});

test('crossed sweep uses complementary descending filters without changing tempo',()=>{const p=plans(song('a',98),song('b',99)).find(p=>crossedSweepVariant(p));assert.ok(p);const v=crossedSweepVariant(p);assert.equal(v.rate,p.rate);const a=v.automation.find(o=>o.target==='A.lpfHz').points,b=v.automation.find(o=>o.target==='B.hpfHz').points;assert.deepEqual(a,b);assert.equal(a[0].v,20000);assert.equal(a.at(-1).v,25);assert.ok(a.every((x,i)=>!i||x.v<=a[i-1].v&&x.t>=a[i-1].t));assert.equal(crossedSweepVariant({...p,align:false}),null);});

test('90 to 93.3 BPM with weak but usable grid attempts synchronized recovery',()=>{const a=song('a',90,'9A'),b=song('b',93.3,'12A');b.grid.confidence=.45;b.grid.tempoStatus='uncertain';const all=plans(a,b);assert.ok(all.some(p=>p.align&&p.route.recovery));assert.ok(all.every(p=>p.align&&!p.fallback));});

test('GrandMix preflight prefers feasible aligned alternatives without removing fallback',()=>{const a={align:true},b={align:true},c={align:false},d={align:true,policy:{grandMix:false}};assert.deepEqual(preferGrandMixWindows([a,b,c,d],p=>p!==a),[b,a,c,d]);assert.deepEqual(preferGrandMixWindows([a,b,c,d],()=>false),[a,b,c,d]);});

test('GrandMix 84.3 → 82 : confirmation locale après contrôle AutoMix',()=>{
  const a=song('a',84.3),b=song('b',82);
  a.grid.confidence=.28;
  const p=plans(a,b)[0],at=p.exit.time;
  assert.equal(grandMixGrid(a,at,p),a);
  p.verifier={passed:true,align:{measured:true}};
  const local=grandMixGrid(a,at,p);
  assert.equal(local.grid.confidence,.5);
  assert.equal(a.grid.confidence,.28);
  assert.equal(grandMixGrid(a,at,{...p,align:false}),a);
  a.grid.beats[p.exit.bar*4+1]+=.3;
  assert.equal(grandMixGrid(a,at,p),a);
});

test('106.1 vers 90 BPM et grille peu sure : raccord et repli energetique gardent les mesures',()=>{
  const a=song('a',106.1),b=song('b',90);
  b.grid.confidence=.18;b.grid.tempoStatus='uncertain';
  const p=plans(a,b)[0],r=energyRecoveryVariant(p);
  assert.ok(p.align&&r?.energyRecovery);
  assert.deepEqual(r.rate,p.rate);assert.deepEqual(r.aRate,p.aRate);
  assert.deepEqual(r.exit,p.exit);assert.deepEqual(r.entry,p.entry);
  assert.equal(r.overlapBars,p.overlapBars);
  assert.ok(Math.abs(p.tempo.tA*p.aRate.rA-p.tempo.tB*p.tempo.k*p.rate.overlap)<.02);
  assert.ok(!r.automation.some(x=>/Hz|echoSend/.test(x.target)));
  assert.ok(r.automation.every(x=>x.points.every(q=>q.v>=0&&q.v<=1)));
  assert.equal(r.djSequence.length,0);
  assert.equal(energyRecoveryVariant(r),null);
});

test('repli energetique : le DSP conserve le niveau et la reprise native sur un signal synthetique',()=>{
  const sr=22050,T=24,Lo=20,p=energyRecoveryVariant({align:true,route:{kind:'guarded'},Lo,T,beatSec:.6,effects:[]});
  const signal=f=>Float32Array.from({length:sr*T},(_,i)=>{const t=i/sr,q=t%.6;return .33*Math.sin(q*2*Math.PI*100)*Math.exp(-18*q)+.07*Math.sin(2*Math.PI*f*t)});
  const A=signal(330),B=signal(440),render=(side,x)=>{
    const cv={};for(const k of ['gain','gLow','gMid','gHigh'])cv[k]=sampleCurve(autoOf(p,side+'.'+k),T);
    return deckProcess(x,x,sr,cv,200,1,true,p.bandsHz,false).L;
  };
  const a=render('A',A),b=render('B',B),m=a.map((v,i)=>v+b[i]);
  const smooth=x=>x.map((_,i)=>{let sum=0,n=0;for(let j=Math.max(0,i-15);j<=Math.min(x.length-1,i+15);j++){sum+=10**(x[j]/10);n++}return 10*Math.log10(sum/n)});
  const la=loudness(A,A,sr).momentary,lb=loudness(B,B,sr).momentary,lm=smooth(loudness(m,m,sr).momentary);
  const ref=smooth(la.map((v,i)=>{const w=Math.min(1,i*.1/Lo);return 10*Math.log10((1-w)*10**(v/10)+w*10**(lb[i]/10))}));
  assert.ok(Math.max(...lm.map((v,i)=>Math.abs(v-ref[i])).slice(15,-15))<2);
  assert.equal(m.at(-1),B.at(-1));
});

test('une baisse de 10 dB sur le sortant fait avancer le transfert, sans changer l horloge',()=>{
  const sr=22050,T=24,Lo=20,p=energyRecoveryVariant({align:true,route:{kind:'guarded'},Lo,T,beatSec:.5,effects:[],rate:{points:[[0,1],[T,1]]}});
  const signal=(f,dip)=>Float32Array.from({length:sr*T},(_,i)=>{const t=i/sr,q=t%.5;return (.33*Math.sin(q*2*Math.PI*100)*Math.exp(-18*q)+.07*Math.sin(2*Math.PI*f*t))*(dip&&t>=3&&t<9?.32:1)});
  const a=signal(330,true),b=signal(440,false),r=adaptRecoveryEnergy(p,a,a,0,b,b,sr);
  assert.deepEqual(r.rate,p.rate);
  const c=autoOf(r,'B.gMid'),old=autoOf(p,'B.gMid');
  assert.ok(c[25].v>old[25].v);
  assert.equal(c[0].v,0);assert.equal(c.at(-1).v,1);
  assert.ok(c.every((x,i)=>!i||x.v>=c[i-1].v));
  assert.ok(r.effects.find(e=>e.type==='bass').start<p.effects.find(e=>e.type==='bass').start);
  const measure=plan=>{
    const render=(side,x)=>{
      const cv={};for(const k of ['gain','gLow','gMid','gHigh'])cv[k]=sampleCurve(autoOf(plan,side+'.'+k),T);
      return deckProcess(x,x,sr,cv,200,1,true,plan.bandsHz,false).L;
    };
    const x=render('A',a),y=render('B',b);let sum=0;
    for(let i=4*sr;i<8*sr;i++)sum+=(x[i]+y[i])**2;
    return 10*Math.log10(sum/(4*sr));
  };
  assert.ok(measure(r)-measure(p)>4);
  assert.equal(compensationDb(0,-10,1,false,true),6);
  assert.equal(compensationDb(0,-10,0,false,true),0);
});
test('les reserves de niveau ne suppriment pas un raccord mesure, les defauts rythmiques restent bloquants',()=>{
  const v={passed:false,align:{measured:true,afterMs:2,firstHalfMs:2,secondHalfMs:3},tempo:{errPct:.1},truePeakDb:-1,stems:{bassOverlapSec:.2},loudness:{maxDevAfterLU:5.4},energyHole:{db:9.9,sec:3},violations:['Variation de volume de 5.4 LU',"Creux d'énergie de 9.9 dB"]};
  const p={align:true,verifier:v};
  assert.ok(Number.isFinite(synchronizedReserveScore(p)));
  for(const change of [{violations:['Calage non mesurable']},{align:{...v.align,measured:false}},{align:{...v.align,afterMs:15}},{tempo:{errPct:1}},{truePeakDb:.1},{stems:{bassOverlapSec:2}}]){
    assert.equal(synchronizedReserveScore({...p,verifier:{...v,...change}}),Infinity);
  }
  assert.equal(synchronizedReserveScore({...p,align:false}),Infinity);
});

test('grands écarts BPM : recouvrement étendu, huit mesures GrandMix et relais jusqu’au transfert',async()=>{
  const {GM,drumRelay}=await import('../grandmix.js');
  const before={bars:GM.bars,maxSec:GM.maxSec,maxGap:GM.maxGap};
  try{
    Object.assign(GM,{bars:[8,6,4],maxSec:30,maxGap:.34});
    for(const [x,y] of [[120,93],[93,120],[106.1,90],[90,106.1],[180,120],[120,180]]){
      const a=song('a',x),b=song('b',y);
      const window=p=>{
        const end=grandMixHandoffEnd(p);
        return joinedGrandMixWindow(a,b,p,{earliest:1,limit:Math.min(a.durationSec,end+240/x+1.25),estimateSec:()=>0,handoff:end});
      };
      const p=plans(a,b,{grandMixFeasible:window})[0],w=window(p);
      assert.ok(p.align&&p.Lo>=22&&p.T<=30,`${x}→${y}: ${p.Lo}/${p.T}`);
      assert.ok(p.policy.grandMix&&w.ok&&w.nb>=8&&w.T<=30,w.why);
      const relay=drumRelay(p);
      assert.ok(relay&&relay.end===p.Lo);
      assert.equal(relay.points[0][1],1);
      assert.equal(relay.points.at(-1)[1],0);
      assert.ok(relay.points.at(-2)[1]>0);
      assert.ok(relay.points.every((v,i)=>!i||v[1]<=relay.points[i-1][1]));
    }
  }finally{Object.assign(GM,before)}
});

test('GrandMix : huit mesures avant un relais court, sans supprimer AutoMix',()=>{
  const short={align:true},long={align:true},fallback={fallback:true};
  const result=preferGrandMixWindows([short,fallback,long],p=>p===short?{ok:true,nb:4}:p===long?{ok:true,nb:8}:{ok:false});
  assert.deepEqual(result,[long,short,fallback]);
});
