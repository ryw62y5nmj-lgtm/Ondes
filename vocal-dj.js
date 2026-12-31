// Le bus d'effets reçoit uniquement la piste voix séparée de B. La platine A
// continue sur sa propre horloge, sans découpe ni déplacement de sa basse.
import {zpf,limit,estimatedTruePeak,PEAK_CEILING,clickRate} from './dsp.js?v=2612292400';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
const fail=why=>({ok:false,why});
const hp=(x,sr)=>zpf(x,'highpass',190,sr);
function smooth(x){x=clamp(x,0,1);return x*x*(3-2*x)}
function rms({L,R},a=0,b=L.length){
  let e=0;
  for(let i=a;i<b;i++)e+=L[i]*L[i]+R[i]*R[i];
  return Math.sqrt(e/(2*Math.max(1,b-a)));
}

// Vérification sur une voyelle de 48 ms. Un souffle est peu périodique,
// une sinusoïde seule se prédit presque exactement par deux échantillons.
// Ces indices servent à écarter des prises douteuses, jamais à séparer la voix.
function voicing(voice,at,sr){
  const step=Math.max(1,Math.round(sr/7000)),rate=sr/step,n=Math.round(.048*rate);
  if(at<0||at+n*step>voice.L.length)return 0;
  let left=0,right=0;
  for(let i=at;i<at+n*step;i+=step){left+=voice.L[i]**2;right+=voice.R[i]**2}
  const x=left>=right?voice.L:voice.R,y=new Float32Array(n);
  let aa=0,ab=0,bb=0;
  for(let i=0;i<n;i++){
    let sum=0;
    for(let k=0;k<step;k++)sum+=x[at+i*step+k];
    y[i]=sum/step;
    if(i>1){
      const a=y[i]+y[i-2],b=y[i-1];
      aa+=a*a;ab+=a*b;bb+=b*b;
    }
  }
  if(bb<1e-8||aa-ab*ab/bb<bb*.00015)return 0;
  let best=0;
  for(let lag=Math.ceil(rate/500);lag<=rate/78;lag++){
    let dot=0,p=0,q=0;
    for(let i=lag;i<n;i++){
      dot+=y[i]*y[i-lag];p+=y[i]**2;q+=y[i-lag]**2;
    }
    best=Math.max(best,dot/Math.sqrt(p*q+1e-20));
  }
  return best;
}

// Repérer une attaque, un noyau voisé et une tenue suffisante pour deux
// mouvements. Un claquement isolé ou la queue d'un kick ne suffisent pas.
function syllables(v,sr,reference){
  const h=Math.round(.008*sr),energy=[];
  for(let i=0;i+h<=v.L.length;i+=h)energy.push(rms(v,i,i+h));
  const peak=Math.max(...energy),peaks=[];
  if(!(peak>Math.max(.001,reference*.09)))return [];
  for(let i=0;i+22<energy.length;i++){
    const attack=(energy[i]+energy[i+1]+energy[i+2])/3;
    if(attack<peak*.14)continue;
    const before=((energy[i-1]||0)+(energy[i-2]||0)+(energy[i-3]||0))/3;
    const rise=attack-before;
    if(rise<attack*.32)continue;
    const body=energy.slice(i+3,i+17).sort((a,b)=>a-b)[6];
    if(body<Math.max(peak*.075,attack*.21))continue;
    peaks.push({i,score:Math.sqrt(body*attack)+.55*rise});
  }
  const tried=[],cues=[];
  for(const p of peaks.sort((a,b)=>b.score-a.score)){
    if(tried.length===16)break;
    if(tried.some(k=>Math.abs(k-p.i)<12))continue;
    tried.push(p.i);
    const voiced=[1,6,11].map(k=>voicing(v,(p.i+k)*h,sr)).sort((a,b)=>a-b)[1];
    if(voiced<.37)continue;
    const score=p.score*(.6+.4*voiced);
    let start=p.i;
    while(start>0&&p.i-start<3&&energy[start-1]>.10*energy[p.i])start--;
    const at=Math.max(1,start*h-Math.round(.001*sr));
    let end=Math.min(v.L.length-3,at+Math.round(.42*sr));
    for(let k=p.i+14;k+1<energy.length&&k*h<end;k++){
      if(Math.max(energy[k],energy[k+1])<.09*peak){end=k*h;break}
    }
    cues.push({at,end,score});
  }
  cues.sort((a,b)=>b.score-a.score);
  // Les prises de secours restent des attaques nettes, pas une fin de mot.
  const selected=[];
  for(const cue of cues){
    if(cue.score<cues[0].score*.40||selected.length===4)break;
    if(!selected.some(c=>Math.abs(c.at-cue.at)<.19*sr))selected.push(cue);
  }
  return selected;
}

// Les deux appels occupent les mêmes subdivisions. Choisir les espaces
// ensemble, sans masquer les mots horodatés de la platine qui reste en jeu.
function phrase(times,sr,preferred,mid,words,percussive,bBeat){
  const beats=times.length-1,full=beats===8,repeat=full?4:1;
  const sample=q=>{
    if(q===beats)return mid.L.length;
    const k=Math.floor(q);
    return Math.round((times[k]+(q-k)*(times[k+1]-times[k]))*sr);
  };
  const loop=full?6:2.5,cut=full&&!percussive?.5:.25,hand=full?.5:.25;
  const candidates=[];
  for(const variant of [0,1,2]){
    const q=[1,.5,.75][variant],events=[];
    const gap=loop-(q+repeat+cut+hand),reply=hand+(gap===.25?.25:0);
    for(const offset of [0,repeat]){
      const t=q+offset;
      events.push({kind:'cut',technique:offset?'transformer':'punch-in',a:sample(t),b:sample(t+cut)});
      events.push({kind:'scratch',technique:offset?'one-click flare':'chirp',a:sample(t+cut),b:sample(t+cut+reply)});
    }
    const breaks=[events[0].a,events[1].b,events[2].a,events[3].b,sample(loop)];
    if(words?.length&&breaks.some(i=>words.some(([a,b])=>i/sr>a+.025&&i/sr<b-.025)))continue;
    const first=rms(mid,events[0].a,events[1].b),second=rms(mid,events[2].a,events[3].b);
    const cost=(first+second+Math.max(first,second))*(variant===preferred?.92:1);
    candidates.push({variant,cost,events});
  }
  const chosen=candidates.sort((a,b)=>a.cost-b.cost)[0];
  if(!chosen)return null;
  const {events}=chosen;
  let q=loop;
  for(const d of full?[.5,.5,.25,.25]:[.5,.25,.25]){
    events.push({kind:'loop',technique:'roll',a:sample(q),b:sample(q+d)});
    q+=d;
  }
  // Pendant que A joue encore, conserver toutes ses attaques. Seule
  // la dernière fermeture glisse de 12 ms au plus vers le tempo de B.
  const final=events.at(-1),end=sample(beats),margin=Math.round(.012*sr);
  if(Number.isFinite(bBeat)&&bBeat>0)
    final.b=clamp(end-Math.round(.5*bBeat*sr),final.b-margin,final.b+margin);
  events.push({kind:'scratch',technique:'double flare',a:final.b,b:end});
  return chosen;
}

function read(x,pos){
  const i=Math.floor(pos),t=pos-i,a=x[i-1],b=x[i],c=x[i+1],d=x[i+2];
  return b+.5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(-a+3*b-3*c+d)));
}
function gesture(e,cue,v,disc,sr){
  const n=e.b-e.a,L=new Float32Array(n),R=new Float32Array(n);
  const reach=cue.end-cue.at,edge=Math.max(2,Math.round(.0025*sr));
  const passes=e.technique==='double flare'&&n>=sr*.26?2:1;
  const clicks=e.technique==='chirp'?[]:e.technique==='one-click flare'?[.50]:[.35,.67];
  for(let i=0;i<n;i++){
    let pos=cue.at+i,gate=1,source=v;
    if(e.kind==='scratch'){
      source=disc;
      const phase=i*passes/n,cycle=Math.floor(phase),u=phase-cycle;
      const turn=cycle===0?.46:.54,forward=u<turn;
      const span=(forward?turn:1-turn)*n/passes;
      const t=forward?u/turn:(1-u)/(1-turn);
      // Accélération et freinage d'une seule tête stéréo, vitesse < 2×.
      const distance=Math.min(reach,1.26*Math.min(turn,1-turn)*n/passes)*(cycle?.83:1);
      const speed=6*t*(1-t)*distance/span;
      pos=cue.at-disc.from+distance*smooth(t);
      gate=smooth(speed/.24);
      if(e.technique==='chirp')gate*=1-smooth((t-.68)/.16);
      else for(const click of clicks)
        gate*=smooth((Math.abs(t-click)-.042)*span/Math.min(edge,span*.065));
    }else{
      if(i>=reach)break;
      gate=smooth((reach-i-1)/(.007*sr));
      // Ouverture du crossfader en doubles croches ou en triolets brefs.
      if(e.technique==='transformer'){
        const count=n>sr*.23?3:2,phase=i*count/n%1;
        gate*=smooth((phase-.02)/.065)*smooth((.76-phase)/.08);
      }
    }
    L[i]=gate*read(source.L,pos);
    R[i]=gate*read(source.R,pos);
  }
  // Même filtrée à la source, une voix ralentie peut recréer du grave.
  const out={L:hp(L,sr),R:hp(R,sr)};
  for(let i=0;i<n;i++){
    const fade=smooth(i/edge)*smooth((n-1-i)/edge);
    out.L[i]*=fade;out.R[i]*=fade;
  }
  return out;
}

export function renderVocalDj({L,R,vL,vR,sr,times,variant=0,percussive=false,words,bBeat}={}){
  if(!Number.isInteger(sr)||sr<4000||sr>192000||![0,1,2].includes(variant)||
     ![L,R,vL,vR].every(x=>x instanceof Float32Array)||L.length!==R.length||
     vL.length!==vR.length||vL.length<.28*sr||vL.length>30*sr)return fail('voix séparée indisponible');
  if(!(Array.isArray(times)||ArrayBuffer.isView(times))||![5,9].includes(times.length)||
      times[0]!==0||Math.abs(times.at(-1)*sr-L.length)>1.01||
      !times.every((t,i)=>Number.isFinite(t)&&(!i||t-times[i-1]>=.16&&t-times[i-1]<=1.6)))
    return fail('grille incomplète');
  const base={L,R},level=rms(base);
  if(!Number.isFinite(level+rms({L:vL,R:vR}))||level<.0001)return fail('signal non exploitable');
  const v={L:hp(vL,sr),R:hp(vR,sr)},cues=syllables(v,sr,level);
  if(!cues.length)return fail('aucune syllabe exploitable');
  const band=x=>zpf(zpf(x,'highpass',265,sr),'lowpass',Math.min(3900,sr*.4),sr,1);
  const mid={L:band(L),R:band(R)};
  const chosen=phrase(times,sr,variant,mid,words,percussive,bBeat);
  if(!chosen)return fail('phrase vocale déjà occupée');
  // Un même calage pour toutes les prises. Ne changer de syllabe que si le
  // rendu est refusé, sans nouvelle séparation ni assouplissement des seuils.
  const originalClicks=clickRate(L,R,sr);
  let result;
  for(const cue of cues){
    result=renderTake(base,level,mid,v,cue,chosen,percussive,sr,originalClicks);
    if(result.ok)break;
  }
  return result;
}

function renderTake(base,level,mid,v,cue,chosen,percussive,sr,originalClicks){
  const {L,R}=base;
  // Filtrage anti-repliement avant le balayage, seulement pour la tête mobile.
  const from=Math.max(0,cue.at-Math.round(.015*sr));
  const prepare=x=>zpf(x.subarray(from,cue.end+Math.round(.015*sr)),'lowpass',sr*.205,sr);
  const disc={L:prepare(v.L),R:prepare(v.R),from};
  const out={L:L.slice(),R:R.slice()},events=[];
  let loopGain,begin,finish;
  for(const [index,e] of chosen.events.entries()){
    if(e.a!==chosen.events[index-1]?.b){
      begin=e.a;
      finish=e.b;
      for(let j=index+1;chosen.events[j]?.a===finish;j++)finish=chosen.events[j].b;
    }
    const part=gesture(e,cue,v,disc,sr);
    const power=rms(part),local=clamp(rms(base,e.a,e.b),.62*level,1.32*level);
    const target=(.55*level+.45*local)*(percussive?.53:.66);
    if(!(power>1e-5))return fail('prise vocale trop courte');
    let gain=Math.min(3.2,target/power);
    if(e.kind==='loop'){loopGain??=gain;gain=loopGain}
    // Le fader précède le limiteur. Un phonème à forte crête ne doit pas
    // faire pomper la basse du morceau sortant.
    gain=Math.min(gain,.49/estimatedTruePeak(part.L,part.R));
    if(gain*power<.10*level)return fail('présence vocale insuffisante');
    for(let i=e.a;i<e.b;i++){
      const k=i-e.a,duck=.37*smooth(Math.min(i-begin,finish-i-1)/(.009*sr));
      out.L[i]+=gain*part.L[k]-duck*mid.L[i];
      out.R[i]+=gain*part.R[k]-duck*mid.R[i];
    }
    events.push({kind:e.kind,technique:e.technique,start:e.a/sr,end:e.b/sr,
      source:'B',stem:'vocals',src:cue.at/sr});
  }
  out.L[L.length-1]=out.R[L.length-1]=0;
  for(let i=1;i<.008*sr;i++){
    const j=L.length-1-i,g=smooth(i/(.008*sr));
    out.L[j]*=g;out.R[j]*=g;
  }
  const peak=estimatedTruePeak(out.L,out.R);
  if(!Number.isFinite(peak))return fail('signal non fini');
  if(peak>PEAK_CEILING){
    // Garder le raccord amont identique à A, même si le limiteur doit
    // corriger une crête inter-échantillons survenue plus tard.
    const lead=Math.round(.018*sr),from=chosen.events[0].a-lead;
    const reduction=limit(out.L.subarray(from),out.R.subarray(from),sr,PEAK_CEILING,0);
    for(let i=0;i<lead;i++){
      const j=from+i,t=smooth(i/lead);
      out.L[j]=L[j]+t*(out.L[j]-L[j]);out.R[j]=R[j]+t*(out.R[j]-R[j]);
    }
    if(reduction<.66||estimatedTruePeak(out.L,out.R)>PEAK_CEILING+1e-6)return fail('crête excessive');
  }
  if(clickRate(out.L,out.R,sr)-originalClicks>1.2)return fail('craquements ajoutés');
  return {ok:true,...out,events,variant:chosen.variant};
}
