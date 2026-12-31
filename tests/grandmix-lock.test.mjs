import test from 'node:test';
import assert from 'node:assert/strict';
import {gmOps} from '../grandmix.js';

const sr=12000;
const beats=(a,b,n)=>{
  const grid=[.15];
  for(let k=0;k<n;k++)grid.push(grid[k]+60/(a+(b-a)*k/(n-1)));
  return grid;
};
function track(times,hz,extra=false,last=times.at(-1)){
  const pcm=Float32Array.from({length:Math.ceil((last+1)*sr)},
    (_,i)=>.042*Math.sin(2*Math.PI*180*i/sr));
  for(const t of times)for(const d of extra?[0,.105]:[0]){
    const at=Math.round((t+d)*sr);
    for(let i=0;i<.15*sr;i++){
      const s=i/sr;
      pcm[at+i]+=.24*Math.sin(2*Math.PI*hz*s)*Math.exp(-32*s);
    }
  }
  return pcm;
}
function render(grid,hits,bpm,family,extra=false,until){
  const donor=beats(bpm,bpm,12);
  const a=track(hits,980,false,grid.at(-1)),b=track(donor.map(t=>t+.017),1750,extra);
  const r=gmOps.gmRecovery({sr,bsr:sr,L:a,R:a,bL:b,bR:b,beatT:grid,donorBeats:donor,
    pattern:family,variant:0,joined:true,until});
  assert.ok(r.ok,r.why);
  assert.equal(r.djEntry.variant,0);
  assert.ok(r.metrics.bumpDb<=3&&r.metrics.holeDb>=-6&&r.metrics.peakValid);
  return {...r,dry:a};
}

for(const [a,b,n,family] of [[105.3,98.1,4,'loop'],[91.5,87,8,'combo']]){
  test('GrandMix sur la rampe '+a+' → '+b+' BPM : phase locale et subdivisions audibles',()=>{
    const grid=beats(a,b,n),actual=grid.map((t,i)=>t+.016+i*.0025);
    // Un contre-accent anticipé ne doit pas entraîner les autres temps.
    const hits=actual.slice();hits[2]=grid[2]-.03;
    const r=render(grid,hits,b,family);
    const {events,beatTimes}=r.djEntry;
    assert.ok(beatTimes.every((t,i)=>Math.abs(t-actual[i])<.005));
    const q=[0,1,2,2.5,3.5,3.75].map(x=>n-4+x);
    if(n===8)q.unshift(1,2,3.5);
    assert.equal(q.length,events.length);
    let ref;
    for(const [j,{start,end}] of events.entries()){
      const k=Math.floor(q[j]),t=actual[k]+(q[j]-k)*(actual[k+1]-actual[k]);
      assert.ok(Math.abs(start-t)<.005,'calage du geste '+j);
      const from=Math.round(start*sr),to=Math.round(end*sr);
      assert.equal(r.L[from],r.dry[from]);
      assert.equal(r.L[to-1],r.dry[to-1]);
      // Vérifier le son lui-même, sans se limiter aux repères du plan.
      assert.ok(r.L.slice(from,from+.006*sr).some((x,i)=>Math.abs(x-r.dry[from+i])>.05));
      const attack=r.L.slice(from+.006*sr,from+.044*sr);
      if(q[j]>=n-4){
        ref??=attack;
        assert.ok(attack.every((x,i)=>Math.abs(x-ref[i])<1e-6),'même niveau et même attaque à chaque subdivision');
      }
    }
  });
}

test('Un seul coup décalé ne déplace pas la grille, aucun deuxième coup importé à 105 ms',()=>{
  const grid=beats(91.5,87,8);
  const r=render(grid,[grid[3]+.04],87,'combo',true);
  assert.deepEqual(r.djEntry.beatTimes,grid);
  assert.ok(r.djEntry.events.every(e=>e.end-e.start<=.106));
});

test('La limite AutoMix raccourcit la prise sans accélérer la dernière double croche',()=>{
  const grid=beats(105.3,98.1,4),hits=grid.map(t=>t+.033),until=grid.at(-1);
  const r=render(grid,hits,98.1,'loop',false,until);
  const last=r.djEntry.events.at(-1);
  assert.ok(Math.abs(last.start-(hits[3]+.75*(hits[4]-hits[3])))<.005);
  assert.ok(last.end<=until+1/sr);
  const from=Math.round(until*sr);
  assert.deepEqual(r.L.slice(from),r.dry.slice(from));
});
