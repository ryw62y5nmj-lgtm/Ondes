// GrandMix fournit l'unique séparateur autorisé. Aucun envoi direct ici.
import {CFG,makeFFT} from './analysis.js?v=2612292400';

const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

// Les sections et le spectre servent à choisir l'extrait à séparer.
// Ils ne permettent pas, à eux seuls, de conclure à la présence de chant.
function voiceWindow(a,wordCues,duration){
  const first=Math.max(0,a?.audible?.start??0),end=Math.min(duration,a?.audible?.end??duration);
  if(!(end-first>=14))return null;
  const grid=a?.grid,db=grid?.downbeats||[],per=a?.perBar;
  const span=Math.min(end-first,grid?.beatBPM>0?clamp(8*240/grid.beatBPM,14,21):18);
  const last=Math.min(end-span,first+Math.min(52,(end-first)*.4));
  const starts=new Set([first]);
  const add=t=>{if(Number.isFinite(t))starts.add(clamp(t,first,last))};
  const words=(Array.isArray(wordCues)?wordCues:[]).filter(w=>Number.isFinite(w?.at)&&w.at>=first&&w.at<=last+span);
  if(words.length)add(words[0].at-1);
  const sections=a?.structure?.sections??[];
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

export async function incomingVoice({buffer,analysis,wordCues,separate,cancelled=()=>false,remaining=120}={}){
  const sr=buffer?.sampleRate,n=buffer?.length;
  if(typeof separate!=='function'||!Number.isInteger(sr)||sr<4000||sr>192000||
    !Number.isSafeInteger(n)||n<14*sr||!(buffer.numberOfChannels>=1)||!(remaining>=1)||cancelled())return null;
  const window=voiceWindow(analysis,wordCues,n/sr);
  if(!window)return null;
  const count=Math.floor(window.span*sr),start=Math.min(n-count,Math.round(window.start*sr));
  // Garder le tampon original et les pistes éventuellement en cache intacts,
  // même si le worker de rendu transfère ses deux canaux.
  const L=buffer.getChannelData(0).slice(start,start+count);
  const R=buffer.getChannelData(buffer.numberOfChannels===1?0:1).slice(start,start+count);
  let power=0;
  for(let i=0;i<count;i++)power+=L[i]*L[i]+R[i]*R[i];
  if(!(power>count*1e-8)||!Number.isFinite(power)||cancelled())return null;
  let stems;
  try{stems=await separate(L,R,sr,Math.min(120,remaining))}catch{return null}
  if(cancelled()||!isolated(stems,L,R,sr))return null;
  return {L:stems.vocals.L.slice(),R:stems.vocals.R.slice(),offset:start/sr};
}
