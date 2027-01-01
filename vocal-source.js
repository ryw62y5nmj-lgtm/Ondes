// GrandMix fournit l'unique séparateur autorisé. Aucun envoi direct ici.
import {CFG,makeFFT} from './analysis.js?v=2612292400';

const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

// La sélection du relais et la séparation doivent réserver la même durée.
export function voiceSpan(grid){
  return grid?.beatBPM>0?clamp(8*240/grid.beatBPM,14,21):18;
}

// Les sections et le spectre servent à choisir l'extrait à séparer.
// Ils ne permettent pas, à eux seuls, de conclure à la présence de chant.
function voiceWindow(a,wordCues,duration,preferChorus){
  const first=Math.max(0,a?.audible?.start??0),end=Math.min(duration,a?.audible?.end??duration);
  if(!(end-first>=14))return null;
  const grid=a?.grid,db=grid?.downbeats||[],per=a?.perBar;
  const span=Math.min(end-first,voiceSpan(grid));
  const sections=Array.isArray(a?.structure?.sections)?a.structure.sections.filter(Boolean):[];
  if(preferChorus){
    // Ces bornes sont en secondes dans le titre. L'analyse fournit aussi des
    // indices de mesure, qui ne sont pas des positions dans le tampon audio.
    const chorus=sections.filter(s=>s.label==='chorus'&&Number.isFinite(s.confidence)&&s.confidence>=.65&&
      Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&Math.min(end,s.end)-Math.max(first,s.start)>=1)
      .sort((a,b)=>a.start-b.start)[0];
    if(chorus)return {start:clamp(chorus.start-.5,first,end-span),span,chorus};
  }
  const last=Math.min(end-span,first+Math.min(52,(end-first)*.4));
  const starts=new Set([first]);
  const add=t=>{if(Number.isFinite(t))starts.add(clamp(t,first,last))};
  const words=(Array.isArray(wordCues)?wordCues:[]).filter(w=>Number.isFinite(w?.at)&&w.at>=first&&w.at<=last+span);
  if(words.length)add(words[0].at-1);
  for(const s of sections)if(s.confidence>=.6&&s.start<=last+span)add(s.start-.5);
  const bars=[];
  for(let i=0;i<db.length&&db[i]<last+span;i++){
    const t=db[i];
    if(!Number.isFinite(t)||t<first)continue;
    if(t<=last)add(t);
    const spectrum=per?.spectrum?.[i];
    let mid=0;
    if(spectrum?.length)for(let k=0;k<spectrum.length;k++){
      const hz=CFG.fMin*(CFG.fMax/CFG.fMin)**((k+.5)/spectrum.length);
      if(hz>=250&&hz<=3400&&Number.isFinite(spectrum[k]))mid+=spectrum[k];
    }
    const quiet=per?.barLUFS?.[i]<-48;
    bars.push({t,value:quiet?-1:Math.sqrt(clamp(mid,0,1))});
  }
  // Favoriser un premier couplet ou refrain et conserver les syllabes
  // loin des deux bords de la séparation. Préférer le début à égalité.
  let start=first,best=-Infinity;
  for(const s of starts){
    const stop=s+span;
    let score=-.008*(s-first),count=0,energy=0,marks=0;
    for(const w of words)if(w.at>=s+.35&&w.at<=stop-.7)marks++;
    score+=marks?1.6+Math.min(12,marks)*.12:0;
    for(const part of sections){
      if(!(part.confidence>=.6&&part.start<stop&&part.end>s))continue;
      const weight=['verse','chorus'].includes(part.label)?1:['intro','outro','break'].includes(part.label)?-.7:0;
      const overlap=Math.min(stop,part.end)-Math.max(s,part.start);
      score+=weight*part.confidence*overlap/span;
    }
    for(const bar of bars)if(bar.t>=s&&bar.t<stop){energy+=bar.value;count++}
    if(count)score+=energy/count;
    if(score>best){best=score;start=s}
  }
  return {start,span};
}

// Une simple égalisation du master conserve un rapport complexe quasi fixe
// par fréquence au fil du temps. Vérification sur des trames espacées, en
// complément du contrôle de reconstruction des quatre pistes. Sur un spectre
// trop pauvre, cette mesure n'est pas interprétable.
function filteredCopy(x,v,sr){
  const n=sr>32000?1024:512,fft=makeFFT(n),array=()=>new Float64Array(n);
  const xr=array(),xi=array(),vr=array(),vi=array(),win=array();
  const xx=array(),vv=array(),re=array(),im=array();
  const from=Math.ceil(220*n/sr),to=Math.min(n/2,Math.floor(4200*n/sr));
  for(let j=0;j<n;j++)win[j]=.5-.5*Math.cos(2*Math.PI*j/n);
  for(let f=0;f<40;f++){
    const p=Math.floor((f+.5)*(v.length-n)/40);
    for(let j=0;j<n;j++){xr[j]=win[j]*x[p+j];vr[j]=win[j]*v[p+j]}
    xi.fill(0);vi.fill(0);fft(xr,xi);fft(vr,vi);
    for(let j=from;j<to;j++){
      xx[j]+=xr[j]**2+xi[j]**2;vv[j]+=vr[j]**2+vi[j]**2;
      re[j]+=xr[j]*vr[j]+xi[j]*vi[j];im[j]+=xi[j]*vr[j]-xr[j]*vi[j];
    }
  }
  let sum=0,predicted=0,bands=0;
  const peak=Math.max(...vv);
  for(let j=from;j<to;j++)if(vv[j]>peak*.002){
    sum+=vv[j];predicted+=(re[j]**2+im[j]**2)/(xx[j]+1e-20);bands++;
  }
  return bands>=10&&predicted>.995*sum;
}

function isolated(stems,L,R,sr){
  const tracks=[stems?.vocals,stems?.drums,stems?.bass,stems?.other];
  if(!tracks.every(t=>t&&[t.L,t.R].every(x=>x instanceof Float32Array&&x.length===L.length)))return false;
  let master=0,voice=0,cross=0,error=0;
  for(const ch of ['L','R']){
    const x=ch==='L'?L:R,[v,d,b,o]=tracks.map(t=>t[ch]);
    if(v===x||v===d||v===b||v===o)return false;
    for(let i=0;i<x.length;i++){
      master+=x[i]*x[i];voice+=v[i]*v[i];cross+=x[i]*v[i];
      const residual=x[i]-v[i]-d[i]-b[i]-o[i];
      error+=residual*residual;
    }
  }
  if(!Number.isFinite(master+voice+error)||master<=0||error>master*.001||
    voice<Math.max(master*.001,2*L.length*1e-7)||cross*cross>.995*master*voice)return false;
  return !filteredCopy(L,stems.vocals.L,sr)&&!filteredCopy(R,stems.vocals.R,sr);
}

function validRequest(buffer,separate,cancelled,remaining){
  const sr=buffer?.sampleRate,n=buffer?.length;
  return typeof separate==='function'&&Number.isInteger(sr)&&sr>=4000&&sr<=192000&&
    Number.isSafeInteger(n)&&n>=14*sr&&buffer.numberOfChannels>=1&&typeof buffer.getChannelData==='function'&&
    remaining>=1&&!cancelled();
}

async function separateWindow(buffer,start,count,separate,cancelled,remaining,accept){
  const sr=buffer.sampleRate;
  // Garder le tampon original et les pistes éventuellement en cache intacts,
  // même si le worker de rendu transfère ses deux canaux.
  const L=buffer.getChannelData(0).slice(start,start+count);
  const R=buffer.getChannelData(buffer.numberOfChannels===1?0:1).slice(start,start+count);
  let power=0;
  for(let i=0;i<count;i++)power+=L[i]*L[i]+R[i]*R[i];
  if(!(power>count*1e-8)||!Number.isFinite(power)||cancelled())return null;
  let stems;
  try{stems=await separate(L,R,sr,Math.min(120,remaining))}catch{return null}
  if(cancelled()||!isolated(stems,L,R,sr)||(accept&&!accept(stems,L,R)))return null;
  return {L:stems.vocals.L.slice(),R:stems.vocals.R.slice(),offset:start/sr};
}

export async function incomingVoice({buffer,analysis,wordCues,preferChorus=false,separate,cancelled=()=>false,remaining=120}={}){
  if(!validRequest(buffer,separate,cancelled,remaining))return null;
  const sr=buffer.sampleRate,n=buffer.length,window=voiceWindow(analysis,wordCues,n/sr,preferChorus);
  if(!window)return null;
  const count=Math.floor(window.span*sr),start=Math.min(n-count,Math.round(window.start*sr));
  const voice=await separateWindow(buffer,start,count,separate,cancelled,remaining);
  if(voice&&window.chorus)voice.chorus=[Math.max(0,window.chorus.start-voice.offset),
    Math.min(count/sr,window.chorus.end-voice.offset)];
  return voice;
}

// Vérifier le passage exact du relais. Un couplet actif dix secondes avant
// une outro instrumentale ne justifie pas d'enlever la voix sur cette outro.
function audibleRelay({vocals:v,drums,bass,other},L,R,sr,lo,hi){
  const hop=Math.round(.05*sr),frames=hi-lo;
  let active=0,bed=0,master=0,voice=0,cross=0,error=0;
  for(let i=lo;i<hi;i+=hop){
    const stop=Math.min(i+hop,hi),n=stop-i;
    let m=0,w=0,a=0;
    for(let k=i;k<stop;k++){
      const l=v.L[k],r=v.R[k];
      m+=L[k]**2+R[k]**2;
      w+=l*l+r*r;
      a+=(L[k]-l)**2+(R[k]-r)**2;
      cross+=l*L[k]+r*R[k];
      error+=(L[k]-l-drums.L[k]-bass.L[k]-other.L[k])**2+
        (R[k]-r-drums.R[k]-bass.R[k]-other.R[k])**2;
    }
    if(w>=Math.max(2*n*.006**2,.025*m))active+=n;
    if(a>=Math.max(2*n*.006**2,.04*m))bed+=n;
    master+=m;voice+=w;
  }
  return active>=Math.max(.15*sr,.12*frames)&&bed>=.5*frames&&
    error<=master*.001&&cross*cross<.995*master*voice;
}

export async function outgoingVoice({buffer,proposal,separate,cancelled=()=>false,remaining=120}={}){
  if(!validRequest(buffer,separate,cancelled,remaining))return null;
  const sr=buffer.sampleRate,n=buffer.length;
  if(!Number.isFinite(proposal?.start)||!Number.isFinite(proposal.end))return null;
  const lo=Math.round(proposal.start*sr),hi=Math.round(proposal.end*sr);
  if(lo<0||hi>n||hi-lo<.15*sr)return null;
  const margin=Math.ceil(.1*sr),left=Math.max(0,lo-margin),right=Math.min(n,hi+margin);
  const count=Math.min(n,Math.max(16*sr,right-left));
  if(count>18*sr)return null;
  // Une mesure de gestes précède et suit le passage chanté de B.
  const grid=proposal.beats;
  const from=grid?.length>=17?Math.round(grid[4]*sr):lo;
  const to=grid?.length>=17?Math.round(grid.at(-5)*sr):hi;
  if(!(from>=lo&&to<=hi&&to-from>=.15*sr))return null;
  // Centrer les gestes, puis décaler la prise entière si le morceau finit
  // avant la fin de la fenêtre. Aucune extrapolation au-delà du fichier.
  const start=clamp(Math.round((left+right-count)/2),0,n-count);
  return separateWindow(buffer,start,count,separate,cancelled,remaining,
    (stems,L,R)=>audibleRelay(stems,L,R,sr,from-start,to-start));
}
