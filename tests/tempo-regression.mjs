import assert from 'node:assert/strict';
import {analyseTrack,SR} from '../analysis.js';
function synth(seconds, tempo){
  const L=new Float32Array(SR*seconds);
  if(!tempo)return L;
  for(let beat=0,t0=0;t0<seconds;beat++,t0+=60/tempo(beat,t0)){
    const p=Math.round(t0*SR);
    for(let n=0;n<.13*SR&&p+n<L.length;n++){
      const t=n/SR;L[p+n]+=(beat%4===0?.65:.45)*Math.exp(-t*40)*Math.sin(2*Math.PI*62*t)+(beat%2===1?.4*Math.exp(-t*80)*Math.sin(2*Math.PI*680*t):0);
    }
  }
  return L;
}
function analyse(seconds,tempo){const L=synth(seconds,tempo);return analyseTrack({L,R:L}).grid}
for(const bpm of [65,73.3,90,96.6,110,119.7,120,125.5,128,140,171,173.2]){
  const g=analyse(25,()=>bpm);
  assert.ok(Math.abs(g.beatBPM-bpm)<.03, `BPM ${bpm} → ${g.beatBPM}`);
  assert.ok(g.confidence>.65, `confidence ${bpm}: ${g.confidence}`);
  console.log(`✓ ${bpm} → ${g.beatBPM}, ${g.tempoStatus}`);
}
const silence=analyse(10,null);
assert.equal(silence.tempoStatus,'unknown');assert.equal(silence.confidence,0);
const short=analyse(1,()=>120);assert.ok(short.confidence<.5);
const variable=analyse(30,(_,t)=>t<15?120:132);
assert.equal(variable.tempoStatus,'variable');
assert.ok(variable.tempoCurve.some(x=>Math.abs(x.bpm-120)<.5));
assert.ok(variable.tempoCurve.some(x=>Math.abs(x.bpm-132)<.5));
console.log('✓ silence / short / variable');
