/* Local fallback. The donor determines the colours and decay of short drum
   hits. Only band envelopes drive the noise carriers, never donor samples. */
import {strongOnsets,estimatedTruePeak,PEAK_CEILING,clickRate} from './dsp.js?v=2612292400';

const signatures={
  contretemps:[[.5,2.5],[.5,1.5,2.5,3.5],[1.5,3.5],[.5,1.5,2.5,3,3.5]],
  reponse:[[1,3],[.75,1,2.75,3],[1.5,3],[1,1.75,2.5,3,3.5]],
  roulement:[[1,2.5],[.5,1,2.5,3],[1,3.5],[.5,1,2.5,3,3.25,3.5,3.75]],
  espace:[[2],[.5,2,3.75],[2],[1.75,2,3.5]],
  relance:[[.75,2.5],[.5,1.5,2.75,3.5],[3.75],[0,1.5,2,3.5]],
  syncope:[[0,1.5,3],[0,1.5,3,3.75],[1.5,3],[0,.75,1.5,3,3.5]]
};
// With no isolated A stems the original mix always stays at unity. Translate
// the selected style into a percussion shape, never claim a bass/voice edit.
export function localPattern(recent=[],ratings={},style='auto',excluded=[]){
 const preferred={rhythm:'contretemps',bass:'espace',mashup:'syncope',performance:'roulement',drop:'relance',harmony:'reponse'};
 const blocked={roulement:'roll',espace:'half-time',relance:'false-drop',syncope:'juggle'};
 const allowed=Object.keys(signatures).filter(id=>!excluded.includes(blocked[id]));
 if(allowed.includes(preferred[style]))return preferred[style];
 const rank=id=>(recent.at(-1)===id?10:recent.includes(id)?2:0)-1.4*Math.tanh((Number(ratings[id])||0)/3);
 const pivot=allowed.indexOf(recent.at(-1))+1;
 return [...allowed.slice(pivot),...allowed.slice(0,pivot)].sort((a,b)=>rank(a)-rank(b))[0];
}
function kitFromHits(x,hits,sr){
 const size=Math.round(sr*.08),hop=Math.max(2,Math.round(sr*.004));
 const colours=[];
 for(const start of hits){
  if(start<1||start+size>=x.length)continue;
  const env=[];let total=0,tail=0;
  for(let j=0;j<size;j+=hop){
   let power=0;
   for(let i=j;i<Math.min(size,j+hop);i++){
    const d=x[start+i]-x[start+i-1];power+=d*d;
   }
   total+=power;if(j>size*.6)tail+=power;
   env.push(Math.sqrt(power/hop));
  }
  if(total/size>1e-10&&tail<total*.32)colours.push({env,total});
 }
 if(!colours.length)return [];
 colours.sort((a,b)=>b.total-a.total);
 let state=17;
 return colours.slice(0,8).map(({env},idx)=>{
  const peak=Math.max(...env);let low=0;
  return Float32Array.from({length:size},(_,i)=>{
   state=(Math.imul(state,1664525)+1013904223)>>>0;
   const noise=state/2147483648-1;
   low+=(noise-low)*(1-Math.exp(-2*Math.PI*(idx%2?1700:700)/sr));
   const u=i/hop,k=Math.floor(u),amp=env[k]+((env[k+1]||0)-env[k])*(u-k);
   return (noise-low)*amp/peak*Math.min(1,i/(.002*sr),(size-i)/(.012*sr));
  });
 });
}
export function localAccents({L,R,mono,sr,beats,sourceBeats,pattern,sections=[],gain},clock){
 const skip=why=>({result:{ok:false,why}});
 if(!L.length||L.length!==R.length||beats.length<17||!(gain>0)||!Number.isFinite(gain))return skip('fenêtre locale invalide');
 const hits=strongOnsets(mono,mono,sr);
 const drumClock=clock(hits,sourceBeats,sr);
 if(!drumClock)return skip('attaques du donneur non vérifiées');
 const kit=kitFromHits(mono,hits,sr);
 if(!kit.length)return skip('aucun impact isolé');
 const source=strongOnsets(L,R,sr),clicks=clickRate(L,R,sr);
 const n=(beats.length-1)/4,shape=signatures[pattern]||signatures.contretemps;
 const events=[],bars=[];
 for(let i=0;i<L.length;i++){L[i]*=gain;R[i]*=gain}
 for(let first=0;first<n;first+=4){
  const pulse=clock(source,beats.slice(first*4,first*4+17),sr);
  if(!pulse)continue;
  for(let bar=first;bar<first+4;bar++){
   const j=bar*4,lo=Math.round(beats[j]*sr),hi=Math.min(L.length,Math.round(beats[j+4]*sr));
   let power=0;
   for(let i=lo;i<hi;i+=4)power+=L[i]**2+R[i]**2;
   const rms=Math.sqrt(2*power/Math.max(1,hi-lo));
   if(!(rms>.005))continue;
   const q=bar/n,step=bar===n-1?0:q<.25?0:q<.55?1:q<.7?2:3;
   const amp=Math.min(.18,rms*(step===3?1.4:step===2?.76:1.05));
   const before=events.length;
   // A full mix cannot expose its vocal stem. Keep recognizable hooks
   // sparse and leave a detected break available for the native recording.
   const section=sections[bar];
   if(section==='break')continue;
   const accents=['intro','outro','chorus','drop'].includes(section)?shape[step].slice(0,1):shape[step];
   for(const pos of accents){
    const beat=j+Math.floor(pos),f=pos%1;
    const t=beats[beat]+(beats[beat+1]-beats[beat])*f;
    const offset=Math.round((t+pulse.beatAt(t)/1000)*sr);
    const hit=kit[(events.length+step)%kit.length];
    if(offset<.15*sr||offset+hit.length>L.length-.15*sr)continue;
    const level=amp*(pos%1===0?1:.73);
    for(let k=0;k<hit.length;k++){L[offset+k]+=level*hit[k];R[offset+k]+=level*hit[k]}
    events.push(offset/sr);
   }
   if(events.length>before)bars.push(bar);
  }
 }
 if(events.length<4||bars.length<2)return skip('rythme local insuffisant');
 const peak=estimatedTruePeak(L,R);
 if(!Number.isFinite(peak)||peak>PEAK_CEILING*1.006||clickRate(L,R,sr)>clicks+2)return skip('contrôle du raccord local');
 return {result:{ok:true,L,R,metrics:{peak,peakValid:true,events:events.length,bars,cloudCalls:0,requestSec:0}},transfer:[L.buffer,R.buffer]};
}
