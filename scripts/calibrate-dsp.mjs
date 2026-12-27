// Offline DSP benchmark. No downloads, cloud, music synthesis or automatic model promotion.
import {readFile,writeFile} from 'node:fs/promises';
import {analyseTrack,SR} from '../analysis.js';
import {planTransition} from '../engine.js';
import {tempoRelation} from '../intelligence-v4.js';
const [mode,output='dsp-report.json']=process.argv.slice(2);
if(!mode)throw Error('Usage: node scripts/calibrate-dsp.mjs --diagnostic|manifest.json report.json');
const diagnostics=mode==='--diagnostic';
const manifest=diagnostics?[90,100,120].map(bpm=>({id:'pulse-'+bpm,bpm})):JSON.parse(await readFile(mode,'utf8')).tracks;
if(!Array.isArray(manifest)||manifest.length<2||manifest.length>30)throw Error('Expected 2–30 authorized tracks');
const wrap=(L,R)=>({sampleRate:SR,numberOfChannels:2,length:L.length,duration:L.length/SR,getChannelData:i=>i?R:L});
let answer;globalThis.self={postMessage:r=>{answer=r}};await import('../engine-worker.js');
const engine={async call(data){answer=null;self.onmessage({data});if(!answer?.ok)throw Error(answer?.error||'No DSP response');return answer}};
const records=[],tracks=[];
for(const row of manifest){
 let L,R;
 if(diagnostics){
  L=Float32Array.from({length:SR*80},(_,i)=>{const t=i/SR,q=t%(60/row.bpm),beat=Math.floor(t/(60/row.bpm));return (.55*Math.sin(2*Math.PI*100*q)*Math.exp(-35*q)+.12*Math.sin(2*Math.PI*650*q)*Math.exp(-70*q))*(beat%4===0?1:.7)});R=L.slice();
 }else{
  if(row.authorized!==true||typeof row.file!=='string'||/^[a-z]+:\/\//i.test(row.file))throw Error('Explicit local-file authorization required');
  // Manifest files contain signed little-endian 16-bit stereo PCM, 22050 Hz.
  const raw=await readFile(row.file);if(raw.length%4||raw.length<SR*4*30||raw.length>SR*4*600)throw Error('Invalid PCM length (30–600 s)');
  L=new Float32Array(raw.length/4);R=new Float32Array(L.length);
  for(let i=0;i<L.length;i++){L[i]=raw.readInt16LE(i*4)/32768;R[i]=raw.readInt16LE(i*4+2)/32768}
 }
 const analysis=analyseTrack({L,R,id:row.id});
 const relation=tempoRelation(row.bpm,analysis.grid.beatBPM,{adaptive:true});
 records.push({id:row.id,bpm:analysis.grid.beatBPM,confidence:analysis.grid.confidence,reference:row.bpm??null,octaveError:relation?.error??null});
 tracks.push({analysis,buffer:wrap(L,R)});
}
const pairs=[];
for(let i=0;i<tracks.length-1;i++){
 const A=tracks[i],B=tracks[i+1],p=planTransition(A.analysis,B.analysis,'equilibre',{adaptive:true,fixedAutoMix:true});
 const result={a:A.analysis.id,b:B.analysis.id,planned:p.ok,measured:false,passed:false,reason:p.reason??null};
 if(p.ok)try{
  const plan=p.plans.find(p=>p.align);
  if(!plan)throw Error('No rhythmic candidate');
  const duration=Math.min(12,plan.Lo),n=Math.round(duration*SR);
  const a0=Math.round(plan.exit.time*SR),b0=Math.round(plan.entry.time*SR);
  const rateA=plan.aRate?.rA??1;
  const slice=(t,ch,start,len)=>t.buffer.getChannelData(ch).slice(start,start+len);
  let aL=slice(A,0,a0,Math.ceil(n*rateA)+SR),aR=slice(A,1,a0,Math.ceil(n*rateA)+SR);
  if(rateA!==1){const a=await engine.call({op:'stretchTest',sr:SR,L:aL,R:aR,startIn:0,n,rate:[[0,rateA],[duration,rateA]]});aL=a.L;aR=a.R}
  else {aL=aL.slice(0,n);aR=aR.slice(0,n)}
  const bStart=Math.max(0,b0-Math.round(.15*SR)),bLen=Math.ceil((plan.inputSpan+2)*SR);
  const r=await engine.call({op:'prepare',sr:SR,B:{L:slice(B,0,bStart,bLen),R:slice(B,1,bStart,bLen)},startIn:b0-bStart,outLen:n,rate:plan.rate.points,Lo:duration,A:{L:aL,R:aR},align:true,maxShiftMs:120,xfSec:.03});
  const align=r.align;
  Object.assign(result,{measured:!!align?.ok,passed:!!align?.ok&&Math.abs(align.afterMs)<=10,align});
 }catch(e){result.reason=e.message}
 pairs.push(result);
}
const report={version:4,diagnostics,tracks:records,pairs,measured:pairs.filter(p=>p.measured).length,trained:false};
await writeFile(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({tracks:records.length,pairs:pairs.length,measured:report.measured,passed:pairs.filter(p=>p.passed).length}));
if(!report.measured)process.exitCode=1;
