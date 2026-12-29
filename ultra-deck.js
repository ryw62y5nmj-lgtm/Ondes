import {wordPickup} from './ultra-wordplay.js?v=2612292500';
// Offline stereo deck gestures. All positions are relative to one verified
// cell. Only samples in the cue can change, never the transport or A's stem.
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function smooth(v){v=clamp(v,0,1);return v*v*(3-2*v)}
function power(x,lo,hi){
 let sum=0;
 for(let i=lo;i<hi;i++)sum+=x.L[i]*x.L[i]+x.R[i]*x.R[i];
 return sum/(2*Math.max(1,hi-lo));
}
const stereo=x=>x?.L instanceof Float32Array&&x?.R instanceof Float32Array&&x.L.length===x.R.length;
const moves=['cut','scratch','spinback','echo','vocal-chop'];
const overlaps=(x,y)=>x.buffer===y.buffer&&x.byteOffset<y.byteOffset+y.byteLength&&y.byteOffset<x.byteOffset+x.byteLength;

// A stereo-linked interpolating read head. Blend in a short binomial
// low-pass as the virtual platter moves faster than normal.
function platter(x,pos,filter){
 const i=Math.floor(pos),f=pos-i,a=x[i],b=x[i+1];
 const dry=a+(b-a)*f;
 if(!filter)return dry;
 const left=x[i-1]+b-2*a,right=a+x[i+2]-2*b;
 return dry+.25*filter*(left+(right-left)*f);
}
// A V5 cue is played on the separated, phase-verified drum deck. Cue up a
// measured attack and limit platter travel to the audible length of the hit.
function flareScratch({bus,hits,at,count,sr,variant,L,R}){
 const lo=at(0),beat=at(1)-lo;
 const hop=Math.max(2,Math.round(.008*sr));
 let source=-1,energy=0;
 for(const hit of hits||[]){
  if(!Number.isInteger(hit)||hit<lo-beat||hit>lo+.03*sr||hit+2*hop>=bus.L.length)continue;
  const level=power(bus,hit,hit+2*hop);
  // A recent attack is more useful than a louder stab from another beat.
  if(level>.002**2&&level>energy*.6){source=Math.max(1,hit-Math.round(.002*sr));energy=level}
 }
 if(source<0)return false;
 const limit=Math.min(Math.round(beat*.46),Math.round(sr*.17),bus.L.length-source-3);
 if(limit<hop*4)return false;
 let reach=hop*4;
 while(reach+hop<=limit&&power(bus,source+reach-hop,source+reach)>energy*.025)reach+=hop;
 const pauses=variant===1?[.34,.69]:[.5];
 for(let b=0;b<count;b++){
  const first=at(b),end=at(b+1),mid=at(b+[.50,.625,.375][variant]);
  for(let i=first;i<end;i++){
   const forward=i<mid,stroke=forward?mid-first:end-mid;
   const t=forward?(i-first)/stroke:(end-i)/stroke;
   const pos=source+reach*smooth(t),speed=6*t*(1-t)*reach/stroke;
   let gate=1;
   for(const pause of pauses)gate=Math.min(gate,smooth((Math.abs(t-pause)-.045)/.035));
   const gain=gate*smooth(speed/.17);
   const filter=clamp(speed-1,0,1),k=i-lo;
   L[k]=platter(bus.L,pos,filter)*gain;R[k]=platter(bus.R,pos,filter)*gain;
  }
 }
 return 'flare';
}

// Preserve every on-beat attack. Close the fader in the spaces between
// attacks, reopening ahead of the next beat on the actual local grid.
function accentCut({bus,hits,at,count,sr,variant,L,R}){
 const lo=at(0),end=at(count);
 L.set(bus.L.subarray(lo,end));R.set(bus.R.subarray(lo,end));
 const closures=[[.38,.68],[.28,.48,.68,.84],[.45,.79]];
 for(let b=0;b<count;b++){
  const gates=closures[(variant+b)%closures.length];
  for(let k=0;k<gates.length;k+=2){
   const start=at(b+gates[k]),stop=at(b+gates[k+1]);
   const edge=Math.min(sr*.005,(stop-start)/4);
   for(let i=start;i<stop;i++){
    const gain=1-.97*smooth(Math.min(i-start,stop-1-i)/edge);
    L[i-lo]*=gain;R[i-lo]*=gain;
   }
  }
  // If the fader closes on silence, release a short copy of the actual
  // attack on the last reopening. The live downbeat remains untouched.
  const beat=at(b),reopen=at(b+gates.at(-1)),next=at(b+1);
  const marker=hits?.find(hit=>Number.isInteger(hit)&&Math.abs(hit-beat)<=sr*.024);
  if(marker==null)continue;
  const length=Math.min(Math.round(sr*.08),next-reopen-Math.round(sr*.01),bus.L.length-marker);
  if(length<sr*.025)continue;
  const attackPower=power(bus,marker,marker+length);
  if(attackPower<.003**2||power(bus,at(b+.25),next)>.012*attackPower)continue;
  for(let i=0;i<length;i++){
   const env=.43*smooth(Math.min(i/(.0015*sr),(length-1-i)/(.012*sr)));
   L[reopen-lo+i]+=env*bus.L[marker+i];R[reopen-lo+i]+=env*bus.R[marker+i];
  }
 }
 return 'accent-cut';
}
function vinyl({bus,at,count,n,sr,variant,L,R},spin){
 const lo=at(0),beat=at(1)-lo;
 if(spin){
  const reach=Math.min(lo-2,n*[1.05,1.30,1.56][variant]);
  if(reach<n*.52)return false;
  for(let i=0;i<n;i++){
   const u=i/(n-1),pos=lo-reach*u*(.25+.75*u);
   const filter=clamp(reach/n*(.25+1.5*u)-1,0,1),gain=1-.76*u*u;
   L[i]=platter(bus.L,pos,filter)*gain;R[i]=platter(bus.R,pos,filter)*gain;
  }
  return 'spinback';
 }
 // Cue the loudest short instrumental attack, allowing a little preroll.
 // The return stroke retraces the same groove on both channels.
 const chirp=variant!==0,reach=Math.round(beat*(chirp?.30:.46));
 const hop=Math.max(2,Math.round(sr*.012));
 let start=0,level=0;
 for(let k=Math.max(1,lo-beat);k<=lo+beat-reach-3;k+=hop){
  const score=power(bus,k,k+hop)*(k>=lo?1.12:1);
  if(score>=level){start=Math.max(1,k-hop);level=score}
 }
 if(level<.002**2)return false;
 const strokes=variant===0?[0,.5,1]:variant===1?[0,.25,.5,.75,1]:[0,.34,.5,.67,1];
 for(let b=0;b<count;b++)for(let j=0;j<strokes.length-1;j++){
  const a=at(b+strokes[j])-lo,z=at(b+strokes[j+1])-lo;
  const span=Math.min(reach,1.4*(z-a));
  for(let i=a;i<z;i++){
   const u=(i-a)/(z-a),q=j%2?1-u:u;
   const speed=6*q*(1-q)*span/(z-a);
   const pos=start+span*smooth(q),filter=clamp(speed-1,0,1);
   // Chirp closes the fader before reversal and reopens it on the pull.
   const gate=chirp?1-smooth((q-.75)/.15):1;
   const gain=gate*smooth(speed/.36);
   L[i]=platter(bus.L,pos,filter)*gain;R[i]=platter(bus.R,pos,filter)*gain;
  }
 }
 return chirp?'chirp':'baby';
}

// Fader openings in fractions of the actual beat, with a different answer
// on the next beat. No periodic oscillator accumulates tempo error.
const cuts=[
 [[0,.36,.5,.78],[.25,.42,.5,.68,.75,.93]],
 [[0,.2,.25,.42,.5,.88],[.125,.36,.5,.68,.75,.93]],
 [[0,.25,1/3,.55,2/3,.92],[0,.16,.5,.70,.75,.94]]
];
function transformer({bus,at,count,sr,variant,L,R}){
 const lo=at(0);
 for(let b=0;b<count;b++){
  const shape=cuts[variant][b%2];
  for(let j=0;j<shape.length;j+=2){
   const a=at(b+shape[j]),z=at(b+shape[j+1]),ramp=Math.min(sr*.005,(z-a)/3);
   for(let i=a;i<z;i++){
    const g=smooth(Math.min(i-a,z-1-i)/ramp);
    L[i-lo]=bus.L[i]*g;R[i-lo]=bus.R[i]*g;
   }
  }
 }
 return 'transformer';
}

// Capture one instrumental stab and let progressively darker, quieter
// copies replace the dry signal. Each tap starts on A's measured grid.
function echoOut({bus,at,count,n,sr,variant,L,R}){
 const step=[.5,.75,1/3][variant],lo=at(0),size=at(step)-lo;
 if(power(bus,lo,lo+size)<.0015**2)return false;
 const ramp=Math.min(.008*sr,size*.1);
 for(let i=0;i<size;i++){
  const g=smooth((size-1-i)/ramp);
  L[i]=bus.L[lo+i]*g;R[i]=bus.R[lo+i]*g;
 }
 for(let tap=1;tap*step<count;tap++){
  const a=at(tap*step)-lo,z=at(Math.min(count,(tap+1)*step))-lo;
  const len=Math.min(n-a,size,z-a),gain=.69**tap;
  const k=1-Math.exp(-2*Math.PI*Math.min(sr*.38,5500*.68**tap)/sr);
  let l=0,r=0;
  for(let i=0;i<len;i++){
   l+=k*(bus.L[lo+i]-l);r+=k*(bus.R[lo+i]-r);
   const g=gain*smooth(Math.min(i,len-1-i)/ramp);
   L[a+i]=l*g;R[a+i]=r*g;
  }
 }
 return 'echo-out';
}

// Quote only a recent voiced fragment from A, at native pitch. Recheck
// the whole rest in short windows so a single syllable can veto the edit.
function vocalChop({bus,voice,offset,at,first,count,n,sr,variant,L,R,rms,wordCues,sourceTime}){
 const lo=at(0),end=lo+offset,hop=Math.round(.012*sr);
 if(!stereo(voice)||!Number.isInteger(offset)||offset<0||end+n>voice.L.length)return false;
 const beat=(at(1)-lo)/sr;
 const word=wordPickup(wordCues,sourceTime+lo/sr,sourceTime+(lo+n)/sr,beat);
 const size=word?Math.round((word.end-word.at)*sr):Math.round(Math.min(.155*sr,(at(1)-lo)*.39));
 let source=-1,energy=0;
 if(word){
  source=offset+Math.round((word.at-sourceTime)*sr);
  if(source<0||source+size>end)return false;
  energy=power(voice,source,source+size);
 }
 for(let i=end-size;!word&&i>=offset+at(-Math.min(2,first));i-=hop){
  const v=power(voice,i,i+size);
  if(v>energy*1.25){source=i;energy=v}
 }
 if(source<0||energy<.007**2)return false;
 const floor=Math.min(.004**2,energy*.008);
 for(let i=end;i<end+n;i+=hop)if(!(power(voice,i,Math.min(end+n,i+hop))<=floor))return false;
 let voiced=0;
 for(let i=source;i+hop<=source+size;i+=hop)if(power(voice,i,i+hop)>energy*.08)voiced++;
 if(voiced<4)return false;
 const gain=Math.min(1.35,.86*rms/Math.sqrt(energy));
 if(gain*Math.sqrt(energy)<.28*rms)return false;
 L.set(bus.L.subarray(lo,lo+n));R.set(bus.R.subarray(lo,lo+n));
 const pattern=word?[0]:[[0,.5],[0,.375,.75],[.25,.625]][variant];
 for(let b=0;b<count;b++)for(let j=0;j<pattern.length;j++){
  const a=at(b+pattern[j])-lo,z=at(b+(pattern[j+1]??1))-lo;
  const len=Math.min(size,z-a),amp=gain*.82**j;
  for(let i=0;i<len;i++){
   const w=smooth(Math.min(i,len-1-i)/(.009*sr));
   L[a+i]+=w*(amp*voice.L[source+i]-.32*L[a+i]);
   R[a+i]+=w*(amp*voice.R[source+i]-.32*R[a+i]);
  }
 }
 return word?'word-echo':'vocal-chop';
}

export function playDeckMove({cue,bus,voice,hits,offset=0,sr,wordCues,sourceTime}={}){
 if(!moves.includes(cue?.type)||!stereo(bus)||!Number.isFinite(sr)||sr<4000||sr>192000)return false;
 if(overlaps(bus.L,bus.R)&&bus.L!==bus.R)return false;
 if(stereo(voice)&&[voice.L,voice.R].some(x=>overlaps(x,bus.L)||overlaps(x,bus.R)))return false;
 if(cue.type==='vocal-chop'&&bus.L===bus.R)return false;
 const {grid,first,last,variant=0,depth=.94}=cue;
 if(grid?.length!==17||grid[0]!==0||!Number.isInteger(first)||!Number.isInteger(last)||
    first<0||last>16||first>=last||last-first>4||![0,1,2].includes(variant)||!Number.isFinite(depth)||!(depth>0&&depth<=1))return false;
 for(let i=1;i<17;i++)if(!(Number.isFinite(grid[i])&&grid[i]-grid[i-1]>.10&&grid[i]-grid[i-1]<2))return false;
 const lo=Math.round(grid[first]*sr),end=Math.round(grid[last]*sr);
 if(end>bus.L.length+1||bus.L.length<3)return false;
 const n=Math.min(end,bus.L.length)-lo;
 const at=beat=>{
  const t=first+beat,k=Math.floor(t),f=t-k;
  return Math.min(lo+n,Math.round((grid[k]+(f?f*(grid[k+1]-grid[k]):0))*sr));
 };
 const rms=Math.sqrt(power(bus,lo,lo+n));
 if(!Number.isFinite(rms)||rms<.0015)return false;
 // Render to a cue-sized scratch buffer. Nothing is committed until the
 // output passes level, finite-sample and audible-difference checks.
 const L=new Float32Array(n),R=new Float32Array(n);
 const work={bus,voice,hits,offset,sr,wordCues:cue.performanceVersion===5?wordCues:null,sourceTime,at,first,count:last-first,n,variant,L,R,rms};
 const matched=cue.performanceVersion===5;
 const technique=cue.type==='scratch'&&matched?flareScratch(work):
  cue.type==='cut'?(matched?accentCut(work):transformer(work)):cue.type==='echo'?echoOut(work):
  cue.type==='vocal-chop'?vocalChop(work):vinyl(work,cue.type==='spinback');
 if(!technique)return false;
 let max=0;
 for(let i=0;i<n;i++)max=Math.max(max,Math.abs(L[i]),Math.abs(R[i]));
 const wet=Math.sqrt(power(work,0,n));
 if(!Number.isFinite(wet)||wet<rms*.075)return false;
 const gain=Math.min(1,.95/Math.max(.001,max),rms*1.1/wet);
 const ramp=Math.min(sr*.009,n/8);
 let delta=0,cross=0;
 for(let i=0;i<n;i++){
  const w=depth*smooth(Math.min(i,n-1-i)/ramp);
  const a=bus.L[lo+i],b=bus.R[lo+i];
  L[i]=a+w*(gain*L[i]-a);R[i]=b+w*(gain*R[i]-b);
  delta+=(L[i]-a)**2+(R[i]-b)**2;
  cross+=a*(L[i]-a)+b*(R[i]-b);
 }
 // A dry transient in the splice ramp can add to a moved copy. Limit
 // the stereo pair by solving for the blend at +10% RMS, keeping the
 // exact first/last samples. No per-sample clipping or gain pumping.
 const energy=2*n*rms*rms;
 if(delta+2*cross>.21*energy){
  const scale=(Math.sqrt(cross*cross+.21*energy*delta)-cross)/delta;
  for(let i=0;i<n;i++){
   const a=bus.L[lo+i],b=bus.R[lo+i];
   L[i]=a+scale*(L[i]-a);R[i]=b+scale*(R[i]-b);
  }
  delta*=scale*scale;
 }
 if(!(delta>2*n*Math.max(.0003**2,(rms*.04)**2))||power(work,0,n)<(rms*.13)**2)return false;
 bus.L.set(L,lo);bus.R.set(R,lo);
 cue.technique=technique;
 return true;
}
