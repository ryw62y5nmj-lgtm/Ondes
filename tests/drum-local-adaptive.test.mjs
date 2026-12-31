import test from 'node:test';
import assert from 'node:assert/strict';
import {localDrumSwap} from '../drum-local.js';
import {estimatedTruePeak} from '../dsp.js';

const sr=8000;
const times=(tempo,count)=>Array.from({length:count},(_,i)=>i*60/tempo);
function track(bpm,kick,{from=0,to=24,shift=0,bed=310}={}){
  const grid=times(bpm,25),L=new Float32Array(Math.round(grid.at(-1)*sr)),d=60/bpm;
  for(let i=0;i<L.length;i++){
    const t=i/sr;
    L[i]=.055*Math.sin(2*Math.PI*bed*t)+.06*Math.sin(2*Math.PI*70*t);
  }
  let seed=21;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1);
  // Mesures de contrôle non uniformes, kick, clap, charleston à la croche.
  for(let k=from;k<to;k++){
    const at=Math.round((grid[k]+shift)*sr);
    for(let i=0;i<sr*.16;i++){
      const t=i/sr;
      L[at+i]+=.35*Math.sin(2*Math.PI*kick*t)*Math.exp(-20*t)+noise()*(k%2?.33:.17)*Math.exp(-52*t);
      L[at+Math.round(d*.5*sr)+i]+=noise()*.18*Math.exp(-62*t);
      if(k%4===2)L[at+Math.round(d*.75*sr)+i]+=noise()*.13*Math.exp(-72*t);
    }
  }
  return {L,grid};
}
function pair(opts={},aOpts={}){
  const A=track(90.1,58,aOpts),B=track(98,98,{bed:670,...opts});
  return {L:A.L,R:A.L,bL:B.L,bR:B.L,beats:A.grid.slice(4,13),source:B.grid.slice(0,9),sr,bsr:sr,
    donorBeats:B.grid,donorDownbeats:B.grid.filter((_,k)=>k%4===0)};
}
const level=(x,from,to)=>x.slice(from,to).reduce((s,v)=>s+v*v,0)/Math.round(to-from);
test('B avec intro tonale à 98 BPM, mesure rythmée sélectionnée et calée sur les 90,1 BPM de A',()=>{
  const opts=pair({from:12}),{L,bL,beats}=opts;
  const l=L.slice(),b=bL.slice();
  assert.equal(localDrumSwap({...opts,donorDownbeats:[]}),null);
  const r=localDrumSwap(opts);
  assert.ok(r);
  assert.ok(r.sourceStart>=opts.donorBeats[12]-.0001);
  assert.equal(r.start,Math.round(beats[0]*sr));
  assert.equal(r.end,Math.round(beats.at(-1)*sr));
  assert.ok(r.pairs>=7);
  assert.ok(estimatedTruePeak(r.mix.L,r.mix.R)<.8913);
  assert.deepEqual(L,l);assert.deepEqual(bL,b);
  assert.equal(r.mix.L[0],L[r.start]);assert.equal(r.mix.L.at(-1),L[r.end-1]);
  const diff=r.mix.L.map((x,i)=>x-L[r.start+i]);
  for(const [k,t] of beats.slice(1,-1).entries()){
    const at=Math.round(t*sr)-r.start;
    assert.ok(level(diff,at,at+.08*sr)>.003,'appui '+k);
    assert.ok(level(diff,at+.2*sr,at+.25*sr)<1e-6,'sans nappe de B '+k);
  }
  for(let k=0;k<8;k++){
    const at=Math.round((beats[k]+beats[k+1])*.5*sr)-r.start;
    const clap=level(diff,at,at+.01*sr);
    assert.ok(clap>.00002,'croche présente '+k);
    assert.ok(level(diff,at-.04*sr,at-.02*sr)<.1*clap,'sans anticipation '+k);
  }
});

test('Recherche d’une seule mesure si A ne contient que quatre appuis avant la sortie',()=>{
  const opts=pair({from:20},{from:8});
  const r=localDrumSwap({...opts,source:null});
  assert.ok(r);
  assert.equal(r.start,Math.round(opts.beats[4]*sr));
  assert.equal(r.end,Math.round(opts.beats.at(-1)*sr));
  assert.equal(r.pairs,4);
  assert.ok(Math.abs(r.sourceStart-opts.donorBeats[20])<1/sr);
});

test('Rejette une grille absente, un retard de 35 ms ou une intro sans batterie',()=>{
  const opts=pair({from:12});
  for(const o of [{...opts,source:null,donorDownbeats:[]}, {...opts,source:null,donorBeats:[]},
    {...opts,source:null,donorDownbeats:opts.donorDownbeats.map(t=>t+.04)},
    pair({from:12,shift:.035}),pair({from:24})]){
    assert.equal(localDrumSwap(o),null);
  }
});
