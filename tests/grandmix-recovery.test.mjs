import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildGrandMixRecovery,recoveryWindow,gmOps,gmGains,joinedGrandMixWindow,chooseAudibleGrandMixVariant,eligibleGrandMixVariants,chooseGrandMixVariant} from '../grandmix.js';
import {PEAK_CEILING,estimatedTruePeak} from '../dsp.js';
const song=(bpm=120,duration=110)=>{
 const beats=Array.from({length:Math.floor(duration*bpm/60)+1},(_,i)=>60*i/bpm);
 return {durationSec:duration,audible:{start:0,end:duration},grid:{beatBPM:bpm,beats,downbeats:beats.filter((_,i)=>!(i%4)),pulsesPerBar:4,confidence:.9}};
};
const make=(sr,bpm,hz,duration)=>{
 const L=Float32Array.from({length:Math.floor(sr*duration)},(_,i)=>{
   const t=i/sr,q=t%(60/bpm);return .24*Math.sin(2*Math.PI*hz*q)*Math.exp(-42*q)+.045*Math.sin(2*Math.PI*190*t);
 });
 return {sampleRate:sr,length:L.length,numberOfChannels:1,getChannelData:()=>L};
};
test('annoncer 8 puis 4 puis 2 mesures sans empiéter sur le début AutoMix',()=>{
 const a=song();
 for(const [earliest,nb] of [[40,8],[88,4],[94,2]]){
   const w=recoveryWindow(a,earliest,101);assert.equal(w.nb,nb);assert.ok(w.w0>=earliest+1.4&&w.w1<=100.82);assert.equal(w.T,2*nb);
 }
 assert.equal(recoveryWindow(a,99,101),null);
 const noGrid=recoveryWindow({...a,grid:{}},40,101);
 assert.equal(noGrid.nb,null);assert.equal(noGrid.gridBased,false);
});
test('GrandMix avancé autorise 4 mesures uniquement sur demande, avec tempo commun',()=>{
 const a=song(),p={exit:{time:99},entry:{time:0},Lo:8,barSec:2,bDelay:0,aRate:{rA:1},align:true};
 const opts={earliest:20,limit:108.8,handoff:107.5,estimateSec:()=>0};
 assert.equal(joinedGrandMixWindow(a,a,p,opts).ok,false);
 const w=joinedGrandMixWindow(a,a,p,{...opts,allowShort:true});
 assert.ok(w.ok,w.why);assert.equal(w.nb,4);
 assert.equal(joinedGrandMixWindow(a,a,p,{...opts,allowShort:true,melodyOnly:true}).ok,false);
});
test('sélection de repli sur vraies pistes déjà calculées, sans violer les familles admissibles',()=>{
 const t=v=>({L:Float32Array.from({length:100},()=>v),R:Float32Array.from({length:100},()=>v)});
 const stems={other:t(0),drums:t(.1),bass:t(.09)};
 assert.equal(chooseAudibleGrandMixVariant('melody',eligibleGrandMixVariants({aligned:true,harmonicOk:true}),stems),'groove');
 assert.equal(chooseAudibleGrandMixVariant('melody',eligibleGrandMixVariants({aligned:true,harmonicOk:false}),stems),'drums');
 assert.equal(chooseAudibleGrandMixVariant('melody',eligibleGrandMixVariants({melodyOnly:true,harmonicOk:true}),stems),null);
 assert.equal(chooseAudibleGrandMixVariant('hybrid',eligibleGrandMixVariants({aligned:true,harmonicOk:true}),{...stems,other:t(.1)}),'hybrid');
});
test('geste autonome entre 91,5 et 180 BPM, puis retour exact à A avant AutoMix, sans réseau',async()=>{
 const A=make(16000,91.5,90,110),B=make(22050,180,1800,26),a=song(91.5),b=song(180,26);
 let requests=0;
 const r=await buildGrandMixRecovery({engine:{call:async m=>{assert.equal(m.op,'gmRecovery');requests++;return gmOps[m.op](m)}},
   A:{key:'a',analysis:a,buffer:A},cands:[{key:'b',idx:1,name:'B',analysis:b,load:async()=>B}],incomingKey:'b',earliest:20,boundary:100,entry:0,position:()=>20,playbackGain:1,recentEntries:[],recentRemixes:[]});
 assert.ok(r.ok,r.why);assert.equal(r.joined,false);assert.equal(r.gm.recovery,true);assert.equal(r.gm.nb,8);
 assert.ok(r.gm.localPerformance);
 const e=r.gm.djEntry;
 assert.ok(e&&e.start>=0&&e.end>e.start&&e.end<r.gm.T);
 assert.equal(r.metrics.events,({cuts:3,loop:6,combo:9})[e.family]);
 assert.equal(e.events.length,r.metrics.events);
 assert.ok(e.events.every((ev,i)=>ev.start>=e.start-1/A.sampleRate&&ev.end>ev.start&&
   ev.end<=e.end+1/A.sampleRate&&(!i||ev.start>=e.events[i-1].end-1/A.sampleRate)));
 assert.equal(r.metrics.sepCalls,0);assert.ok(requests>=1&&requests<=3);
 assert.deepEqual(r.gm.cuts,[]);assert.equal(r.clipT0,0);
 assert.ok(r.a0/A.sampleRate+r.n/A.sampleRate<=100-.045);
 const original=A.getChannelData(0).subarray(r.a0,r.a0+r.n);
 const start=Math.round(A.sampleRate*e.start),end=Math.round(A.sampleRate*e.end);
 for(const out of [r.L,r.R]){
  assert.equal(out.length,original.length);
  assert.equal(out[0],original[0]);assert.equal(out.at(-1),original.at(-1));
  assert.ok(out.subarray(0,start).every((v,i)=>v===original[i]));
  assert.ok(out.subarray(end).every((v,i)=>v===original[end+i]),'aucun extrait ajouté après le geste');
  let changed=0,event=0;
  for(let i=start;i<end;i++){
   while(event<e.events.length&&Math.round(e.events[event].end*A.sampleRate)<=i)event++;
   if(event===e.events.length||i<Math.round(e.events[event].start*A.sampleRate))
    assert.equal(out[i],original[i],'A revient seul entre les réponses de B');
   if(Math.abs(out[i]-original[i])>.01)changed++;
  }
  assert.ok(changed>(end-start)*.01,'geste réellement audible, pas un original renommé');
 }
 assert.ok(estimatedTruePeak(r.L,r.R)<=PEAK_CEILING*10**(.05/20));
 assert.ok(r.metrics.bumpDb<=3);assert.ok(r.metrics.holeDb>=-6);assert.ok(r.metrics.deltaDb>-20);
 const tail=gmGains(r.gm,e.end+.05);
 assert.equal(tail.A.bass,1);assert.equal(tail.A.drums,1);assert.equal(tail.D[0].drums,0);
});
test('sans grille de A, suivre les frappes décalées de 137 ms et refuser B silencieux',()=>{
 const A=make(16000,120,100,10),B=make(16000,90,2000,9),phase=.137;
 const L=A.getChannelData(0).subarray(phase*16000),b=B.getChannelData(0);
 const op=donor=>gmOps.gmRecovery({sr:16000,bsr:16000,L:L.slice(),R:L.slice(),bL:donor,bR:donor,beatT:null,donorBeats:[],playbackGain:1});
 const r=op(b);assert.ok(r.ok,r.why);assert.equal(r.metrics.gridBased,false);
 assert.ok(r.djEntry&&r.metrics.events>=3);assert.ok(r.metrics.peakValid);
 assert.ok(r.djEntry.beatTimes.every(t=>Math.abs(t+phase-Math.round((t+phase)*2)/2)<.05),'les repères suivent les attaques de A');
 assert.ok(r.L.some((x,i)=>Math.abs(x-L[i])>.01));
 assert.equal(op(new Float32Array(b.length)).ok,false);
});
test('le worker renvoie un verdict de repli exploitable même lorsque le donneur est silencieux',async()=>{
 let response;globalThis.self={postMessage:r=>response=r};await import('../engine-worker.js?gm-recovery-test');
 const A=make(8000,120,100,8).getChannelData(0),B=new Float32Array(8000*8);
 self.onmessage({data:{id:123,op:'gmRecovery',sr:8000,bsr:8000,L:A,R:A,bL:B,bR:B,beatT:Array.from({length:16},(_,i)=>i*.5),donorBeats:[],playbackGain:1}});
 assert.equal(response.ok,true);assert.equal(response.recoveryOk,false);assert.equal(response.id,123);
});

test('mélodie privilégiée, jamais obligatoire : une incompatibilité change la famille de pistes',()=>{
 assert.equal(chooseGrandMixVariant({preferMelody:true,harmonicOk:true,aligned:true}),'melody');
 assert.ok(['percussion','drums'].includes(chooseGrandMixVariant({preferMelody:true,harmonicOk:false,aligned:true})));
});
test('titre ambiant sans pulsation ni grille, aucune annonce ni découpe artificielle',()=>{
 const sr=8000,L=Float32Array.from({length:sr*8},(_,i)=>.16*Math.sin(i*2*Math.PI*180/sr)),B=Float32Array.from({length:sr*8},(_,i)=>.16*Math.sin(i*2*Math.PI*460/sr));
 const dry=L.slice(),donor=B.slice();
 const r=gmOps.gmRecovery({sr,bsr:sr,L,R:L,bL:B,bR:B,beatT:null,donorBeats:[],playbackGain:1});
 assert.equal(r.ok,false);assert.ok(r.why);
 assert.ok(!r.djEntry&&!r.remix);
 assert.deepEqual(L,dry);assert.deepEqual(B,donor);
});
