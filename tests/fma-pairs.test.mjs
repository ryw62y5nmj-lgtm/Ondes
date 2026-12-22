import test from 'node:test';
import assert from 'node:assert/strict';
import {selectFmaPairs,plansForFmaPair} from '../scripts/fma-pairs.mjs';
import {fmaArtistInValidation} from '../fma-ranker.js';
function song(id,bpm,camelot='8A'){
  const bar=240/bpm,beats=Array.from({length:Math.floor(160/(60/bpm))+1},(_,i)=>i*60/bpm);
  const downbeats=beats.filter((_,i)=>!(i%4)),n=downbeats.length;
  return {id,durationSec:160,audible:{start:0,end:160},
    grid:{beatBPM:bpm,pulsesPerBar:4,confidence:.95,beats,downbeats,tempoStatus:'stable'},
    key:{camelot,conf:.9},loudness:{integratedLUFS:-14},peak:.7,novelty:Array(n).fill(.15),
    perBar:{barLUFS:Array(n).fill(-14),activity:Array(n).fill(.5),lowActivity:Array(n).fill(.5)}};
}
test('pair selection preserves independent artist pools, diversity and render budgets',()=>{
  const catalog=Array.from({length:20},(_,i)=>({id:String(i),artistId:'artist'+i,analysis:song(String(i),120,i%2?'8A':'7A')}));
  const result=selectFmaPairs(catalog,{maxPairs:12,maxPerArtist:3});
  assert.equal(result.queue.length,12);
  assert.deepEqual(result.queue.map(p=>p.id),selectFmaPairs(catalog,{maxPairs:12,maxPerArtist:3}).queue.map(p=>p.id));
  const counts=new Map();
  for(const p of result.queue){
    assert.equal(fmaArtistInValidation(p.a.artistId),fmaArtistInValidation(p.b.artistId));
    assert.ok(p.plans.length>=3);
    assert.equal(p.plans.length,new Set(p.plans.map(x=>x.technique)).size);
    assert.ok(p.plans.every(x=>!x.fallback));
    for(const t of [p.a,p.b]){counts.set(t.artistId,(counts.get(t.artistId)||0)+1);assert.ok(counts.get(t.artistId)<=3)}
  }
  assert.equal(result.summary.train,8);
  assert.equal(result.summary.validation,4);
});
test('unusable pairs are skipped rather than counted as training examples',()=>{
  const catalog=Array.from({length:12},(_,i)=>({id:String(i),artistId:'artist'+i,analysis:song(String(i),120)}));
  const r=selectFmaPairs(catalog,{maxPairs:12,makePlans:()=>[{technique:'echo-out'},{technique:'reverb-out'}]});
  assert.equal(r.queue.length,0);
  assert.ok(r.summary.considered>0);
  assert.ok(plansForFmaPair(catalog[0].analysis,catalog[1].analysis).length>=3);
});
