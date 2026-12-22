/* Executed exclusively in the DSP worker. Conservatively enrich an already
   verified transition without changing its duration, resume point or edges. */
import {analyseTrack,loudness,SR} from './analysis.js?v=2612210600';
import {stretch,strongOnsets,zpf,clickRate} from './dsp.js?v=2612220800';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const rms=(x,start=0,end=x.length)=>{let s=0;for(let i=start;i<end;i++)s+=x[i]*x[i];return Math.sqrt(s/Math.max(1,end-start))};
function resample(x,sr){
  if(sr===SR)return x;
  const n=Math.floor(x.length*SR/sr),y=new Float32Array(n),ratio=sr/SR;
  for(let i=0;i<n;i++){let s=0,w=0;const a=i*ratio,b=a+ratio;for(let j=Math.floor(a);j<Math.ceil(b)&&j<x.length;j++){const v=Math.max(0,Math.min(b,j+1)-Math.max(a,j));s+=x[j]*v;w+=v}y[i]=w?s/w:0}
  return y;
}
function peak4(L,R){
  let p=0;for(const x of [L,R])for(let i=0;i<x.length;i++){
    const a=x[Math.max(0,i-1)],b=x[i],c=x[Math.min(x.length-1,i+1)],d=x[Math.min(x.length-1,i+2)];
    p=Math.max(p,Math.abs(b));for(const t of [.25,.5,.75])p=Math.max(p,Math.abs(b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)))));
  }return p;
}
function compatible(x,k){
  if(!x||!k||x.conf<0.4)return false;
  return x.pc===k.pc&&x.minor===k.minor||(x.minor!==k.minor&&(x.minor?(x.pc+3)%12===k.pc:(k.pc+3)%12===x.pc));
}
export function hybridRender({L,R,generatedL,generatedR,sr,plan}){
  if(!Number.isInteger(sr)||sr<22050||sr>96000||L.length!==R.length||generatedL.length!==generatedR.length||L.length>sr*120||generatedL.length>sr*45)throw Error('Invalid audio dimensions');
  for(const x of [L,R,generatedL,generatedR])for(const v of x)if(!Number.isFinite(v))throw Error('Non-finite audio');
  const analysis=analyseTrack({L:resample(generatedL,sr),R:resample(generatedR,sr)});
  return renderAnalyzed({L,R,generatedL,generatedR,sr,plan,analysis});
}
// Separately testable with measured grid fixtures; production always calls analyseTrack.
export function renderAnalyzed({L,R,generatedL,generatedR,sr,plan,analysis}){
  const g=analysis.grid, reject=reason=>({accepted:false,reason});
  if(!g||g.confidence<0.55||g.tempoStatus==='variable'||g.tempoStatus==='unknown'||g.stabilityCV>0.012||!g.downbeats?.length)return reject('Grille IA incertaine');
  if(!compatible(analysis.key,plan.key)||!compatible(analysis.key,plan.sourceKey))return reject('Tonalité IA non compatible');
  const candidates=[g.beatBPM,g.beatBPM*2,g.beatBPM/2].sort((a,b)=>Math.abs(a-plan.bpm)-Math.abs(b-plan.bpm));
  const rate=plan.bpm/candidates[0];
  if(!Number.isFinite(rate)||Math.abs(rate-1)>0.055)return reject('Tempo IA trop éloigné');
  // Do not guess octave/downbeat phase: require the actual downbeat interval to match the desired measure.
  const breaks=g.downbeats.map((v,i)=>i? v-g.downbeats[i-1]:0).slice(1);
  if(breaks.length<3||breaks.filter(x=>Math.abs(x/rate-plan.bar)<.045).length/breaks.length<.8)return reject('Mesures IA incertaines');
  const start=Math.round(plan.start*sr),n=Math.round(plan.seconds*sr);
  if(start<sr/2||start+n>L.length-sr/2||n<sr*2)return reject('Fenêtre invalide');
  const source=g.downbeats.find(t=>t>=.08&&t+plan.seconds*rate+.1<generatedL.length/sr);
  if(source==null)return reject('Phrase IA trop courte');
  const x=stretch(generatedL,generatedR,sr,Math.round(source*sr),n,()=>rate,strongOnsets(generatedL,generatedR,sr));
  // Re-measure attacks on the actual stretched audio against the planned grid.
  const delta=plan.bar/4,onsets=strongOnsets(x.L,x.R,sr),errors=[];
  for(let t=delta;t<plan.seconds-delta/2;t+=delta){
    let best=Infinity;for(const o of onsets)best=Math.min(best,Math.abs(o/sr-t));
    if(best<.12)errors.push(best);
  }
  const expected=Math.max(1,Math.round(plan.seconds/delta)-1),coverage=errors.length/expected;
  const baseOnsets=strongOnsets(L.slice(start,start+n),R.slice(start,start+n),sr);
  let baseHits=0;
  for(let t=delta;t<plan.seconds-delta/2;t+=delta){
    if(baseOnsets.some(o=>Math.abs(o/sr-t)<.06))baseHits++;
  }
  if(baseHits/expected<.6)return reject('Grille du mix de référence non confirmée');
  const maxMs=errors.length?Math.max(...errors)*1000:Infinity,meanMs=errors.length?errors.reduce((a,b)=>a+b,0)/errors.length*1000:Infinity;
  if(coverage<.65||meanMs>25||maxMs>60)return reject('Attaques IA hors grille');
  // High-pass the new layer, leaving bass ownership to the verified DSP plan.
  const gl=zpf(x.L,'highpass',220,sr),gr=zpf(x.R,'highpass',220,sr);
  const genLevel=loudness(gl,gr,sr).integratedLUFS,baseLevel=loudness(L.slice(start,start+n),R.slice(start,start+n),sr).integratedLUFS;
  if(!Number.isFinite(genLevel)||genLevel<-48||!Number.isFinite(baseLevel)||baseLevel<-40)return reject('Niveau insuffisant');
  const wanted=clamp(Math.pow(10,(baseLevel-genLevel-12)/20),.015,.65)*(.6+.4*plan.creativity);
  const oldPeak=peak4(L,R),oldClick=clickRate(L,R,sr),fade=Math.round(Math.min(plan.bar/2,.7)*sr);
  const oldLoud=loudness(L,R,sr);
  for(const strength of [1,.5,.25]){
    const a=L.slice(),b=R.slice();
    for(let i=0;i<n;i++){
      const w=.5-.5*Math.cos(Math.PI*clamp(Math.min(i,n-1-i)/fade,0,1)),v=w*wanted*strength;
      const mix=1-.055*w*strength;
      a[start+i]=a[start+i]*mix+gl[i]*v;b[start+i]=b[start+i]*mix+gr[i]*v;
    }
    const p=peak4(a,b),l=loudness(a,b,sr),click=clickRate(a,b,sr);
    const difference=Math.max(...l.momentary.map((v,i)=>Math.abs(v-oldLoud.momentary[i])).filter(Number.isFinite));
    const integrated=Math.abs(l.integratedLUFS-oldLoud.integratedLUFS);
    // No global limiting: this would change the already sample-matched borders.
    // Instead reduce the overlay or reject it. Preserve the existing true-peak ceiling.
    if(!Number.isFinite(p)||p>Math.max(.891,oldPeak+1e-6)||!Number.isFinite(difference)||difference>1.5||integrated>.7||click>oldClick+.01)continue;
    if(rms(gl)*wanted*strength<rms(L,start,start+n)*.025)continue;
    return {accepted:true,L:a,R:b,metrics:{rate,bpm:g.beatBPM,meanMs,maxMs,coverage,key:analysis.key.name,peakDb:20*Math.log10(p),maxLoudnessDelta:difference,integratedDelta:integrated,genLUFS:genLevel,score:coverage*(1-meanMs/60)*(1-difference/3)}};
  }
  return reject('Le rendu dégrade les mesures du mix DSP');
}
