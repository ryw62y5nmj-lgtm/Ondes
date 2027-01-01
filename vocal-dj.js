// Le bus d'effets reçoit uniquement la piste voix séparée de B. La platine A
// continue sur sa propre horloge, sans découpe ni déplacement de sa basse.
import {stretch,svf,zpf,limit,estimatedTruePeak,PEAK_CEILING,clickRate} from './dsp.js?v=2612312404';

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
function syllables(v,sr,reference,startSec=0,endSec=Infinity){
  const h=Math.round(.008*sr),energy=[];
  for(let i=0;i+h<=v.L.length;i+=h)energy.push(rms(v,i,i+h));
  const peak=Math.max(...energy),peaks=[];
  if(!(peak>Math.max(.001,reference*.09)))return [];
  for(let i=0;i+22<energy.length;i++){
    if(i*h<startSec*sr||(i+20)*h>endSec*sr)continue;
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
    // Repérer le noyau audible à 1 ms près, même après un souffle.
    const ms=Math.round(.001*sr),threshold=.38*Math.max(...energy.slice(p.i,p.i+4));
    let at=Math.max(1,start*h);
    while(at+ms<(p.i+4)*h&&rms(v,at,at+ms)<threshold)at+=ms;
    at=Math.max(1,at-Math.round(.0005*sr));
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

// Deux attaques voisines et de force comparable dans la même prise de B.
// Une syllabe trop faible, bruitée ou déjà couverte ne devient pas une réponse.
function dialogueCues(v,cues,sr,beat){
  const clean=cues.filter(c=>c.score>=.65*cues[0].score&&
    c.end-c.at>=.12*sr&&!clickRate(v.L,v.R,sr,c.at,c.end));
  for(const first of clean){
    for(const second of clean){
      if(second.at>=first.end&&second.at-first.at<=4*beat*sr)return [first,second];
    }
  }
  return null;
}

// Repérer la fin d'un fragment chanté. Le dernier phonème devient le motif,
// la courte anacrouse qui le précède revient entre deux séries de réponses.
function responseCues(v,cues,sr,beat,percussive){
  const clean=cues.filter(c=>c.end-c.at>=.10*sr&&!clickRate(v.L,v.R,sr,c.at,c.end));
  if(!clean.length)return null;
  let cue=clean[0],pickup=0;
  if(!percussive){
    for(const n of [2,1]){
      const len=Math.round(n*beat*sr);
      const c=clean.find(c=>{
        const i=c.at-len,ref=rms(v,c.at,c.end);
        if(i<1||c.score<.60*clean[0].score||ref<1e-4)return false;
        // De la matière sur les deux moitiés, sans début de phrase noyé
        // dans une respiration ni crête parasite avant la syllabe cible.
        const mid=i+Math.floor(len/2);
        return Math.min(rms(v,i,mid),rms(v,mid,c.at))>.22*ref&&
          rms(v,i,i+Math.round(.25*len))>.14*ref&&!clickRate(v.L,v.R,sr,i,c.at);
      });
      if(c){cue=c;pickup=n;break}
    }
  }
  const reply=clean.find(c=>c!==cue&&c.score>=.6*clean[0].score&&
    (c.end<=cue.at||c.at>=cue.end)&&Math.abs(c.at-cue.at)<4*beat*sr)??cue;
  return {cue,reply,pickup};
}

// Un même mot sur les temps. La main répond dans les intervalles disponibles
// et relâche le disque pour laisser réapparaître le début de la phrase.
function responsePattern(times,sr,variant,words,percussive,hook,returnToA){
  const beats=times.length-1,events=[];
  const sample=q=>{
    const i=Math.floor(q);
    return Math.round(sr*(q===i?times[i]:times[i]+(q-i)*(times[i+1]-times[i])));
  };
  const free=(a,b)=>!words?.some(([u,v])=>a/sr<v-.018&&b/sr>u+.018);
  const add=(kind,technique,q,end,weight=1)=>{
    const a=sample(q),b=sample(end);
    if(!free(a,b))return false;
    const e={kind,technique,a,b,weight};
    if(kind==='scratch'||technique==='transformer'){
      e.subdivision=Math.round(q*4);e.marks=[];
      for(let x=q+.25;x<end;x+=.25)e.marks.push(sample(x)-a);
    }
    if(kind==='scratch'){
      e.reply=true;
      e.speed=technique==='chirp'?1.48:technique==='one-click flare'?1.23:.97;
    }
    if(technique==='pickup')e.source={at:hook.cue.at-(b-a),end:hook.cue.at};
    events.push(e);
    return true;
  };
  // Deux couleurs de réponse et des silences. Une même cellule revient
  // toutes les deux mesures, puis sa dernière réponse est déplacée.
  const accents=[[0,1,3,4],[0,2,3,5],[1,2,4,5]][variant];
  const roll=beats-4;
  for(let q=1;q<roll;){
    const block=Math.floor(q/8),slot=q%8;
    const length=hook.pickup;
    const intro=q===1,recall=slot===8-length&&q+length<roll;
    if(length&&(intro||recall)&&hook.cue.at>sample(q+length)-sample(q)&&
       add('cut','pickup',q,q+length,.90)){q+=length;continue}
    if(slot===7&&q+1<roll){
      if(block%2===0)add('scratch','double flare',q,q+1,.92);
      else add('cut','transformer',q+.5,q+1,.86);
      q++;continue;
    }
    if(slot===6&&q+1<roll){q++;continue}
    const hit=add('loop','roll',q,q+(percussive?.25:.5),slot===0?1.12:slot%2?.91:1);
    const accent=beats===8&&q===3?0:accents.indexOf(slot);
    if((hit||slot===0)&&accent>=0){
      const shape=(accent+block)%3;
      add('scratch',shape===1?'one-click flare':'chirp',q+.5,q+1,shape===2?.8:.96);
    }
    q++;
  }
  // Le tempo de A ne bouge pas. Seules les relances accélèrent.
  for(let q=roll;q<beats-1;q+=.5){
    add('loop','roll',q,q+(percussive?.25:.5),Number.isInteger(q)?1.05:.86);
  }
  const close=returnToA?beats:beats-.25;
  const last=add('scratch','double flare',beats-1,close,1);
  if(!last||events.filter(e=>e.kind==='scratch').length<2||
    events.filter(e=>e.kind==='loop').length<4)return null;
  return {events,variant,response:true,cut:!returnToA?sample(close):null};
}

// Le geste s'étend sur plusieurs temps, mais la tête revient régulièrement
// au début de la syllabe. On conserve ainsi une voix intelligible même à 80 BPM.
function phrase(times,sr,preferred,mid,words,percussive,mode){
  const relay=mode==='relay',dialogue=mode==='dialogue';
  const beats=times.length-1,wide=beats>=16,short=beats===4;
  const sample=q=>{
    if(q===beats)return mid.L.length;
    const k=Math.floor(q);
    return Math.round((times[k]+(q-k)*(times[k+1]-times[k]))*sr);
  };
  const candidates=[];
  for(const variant of dialogue?[preferred]:[0,1,2]){
    const events=[];
    const add=(kind,technique,q,end,reply=false)=>{
      const e={kind,technique,a:sample(q),b:sample(end),reply};
      if(kind==='scratch'||technique==='transformer'){
        e.subdivision=Math.round(q*4);
        e.marks=[];
        for(let x=q+.25;x<end;x+=.25)e.marks.push(sample(x)-e.a);
      }
      events.push(e);
    };
    if(dialogue){
      // Laisser A respirer entre l'appel et la réponse. Garder la seconde
      // syllabe sur les temps puis les croches. La première ponctue la fin.
      const call=wide&&variant===0?1:.5,rest=wide?(variant?3.5:4):2;
      const answer=wide?(variant?5:6):2.5,roll=wide?10:4;
      add('cut','punch-in',call,call+.5);
      add('scratch','chirp',call+.5,rest);
      add('cut','transformer',answer,answer+.5,true);
      add('scratch','one-click flare',answer+.5,wide?(variant?8:9):roll,true);
      add('loop','roll',roll,roll+.5,true);
      add('loop','roll',roll+1,roll+1.5,true);
      if(variant===1)add('scratch','chirp',roll+1.5,roll+2);
      const finish=wide?14:7;
      for(let q=roll+2;q<finish;q+=.5)add('loop','roll',q,q+.5,true);
      add('scratch','double flare',finish,beats);
      // Sans piste A à retirer, ne pas intercaler de geste sur un mot connu.
      if(words?.length&&events.some(e=>words.some(([a,b])=>e.a/sr<b-.025&&e.b/sr>a+.025)))return null;
      return {variant,events};
    }
    const call=short?[.25,.25,.5][variant]:[1,.5,.75][variant];
    const cut=short||percussive?.25:.5;
    const answer=short?1.25:wide?(relay?beats-8:[8,7,7.5][variant]):[3.5,3,3.25][variant];
    const rest=short?1.25:wide?[4,3.5,4][variant]:[3,2.5,2.75][variant];
    add('cut','punch-in',call,call+cut);
    add('scratch','chirp',call+cut,rest);
    add('cut','transformer',answer,answer+cut);
    add('scratch','one-click flare',answer+cut,short?2:wide?(relay?beats-5.5:[11,10,10.5][variant]):5);
    if(relay){
      // La voix est libre entre l'annonce et la dernière mesure chantée.
      // Le scratch, la coupure et la relance restent ancrés à la fin de A.
      const q=beats-2;
      add('scratch','double flare',q-2,times[q]-times[q-1]<.38?q-1:q-.5);
      add('loop','roll',q,q+.5);add('loop','roll',q+.5,q+1);
      add('loop','roll',q+1,q+1.5);add('loop','roll',q+1.5,q+1.75);add('loop','roll',q+1.75,beats);
    }else{
      let q=short?2:wide?12.5:5;
      for(const d of short?[.5,.25,.25]:[.5,.5,.25,.25]){
        add('loop','roll',q,q+d);q+=d;
      }
      add('scratch','double flare',q,beats);
    }
    const breaks=[events[0].a,events[1].b,events[2].a,events[3].b,events[4].a];
    if(!relay&&words?.length&&breaks.some(i=>words.some(([a,b])=>i/sr>a+.025&&i/sr<b-.025)))continue;
    const first=rms(mid,events[0].a,events[1].b),second=rms(mid,events[2].a,events[3].b);
    const cost=(first+second+Math.max(first,second))*(variant===preferred?.92:1);
    candidates.push({variant,cost,events});
  }
  return candidates.sort((a,b)=>a.cost-b.cost||Number(b.variant===preferred)-Number(a.variant===preferred))[0];
}

// Une course large, puis des réponses plus serrées. Chaque demi-tour
// conserve la même position sur les deux canaux. La durée suit la grille
// locale et la course dépend de la longueur réelle du phonème.
function strokes(e,reach){
  // Une course par temps, demi-tour à la croche. Une levée courte
  // garde son propre aller-retour. Seule la distance dépend du phonème.
  const grid=[0,...e.marks,e.b-e.a],out=[];
  for(let k=0;k<grid.length-1;){
    const left=grid.length-1-k;
    const phase=(e.subdivision+k)%4;
    let steps=phase%2||left===1?1:phase===0&&left>=4?4:2;
    // Sur une attaque courte, une course plus rapide évite de transformer
    // la réponse à contretemps en une longue voyelle ralentie.
    if(e.speed&&steps===2&&reach<.58*(grid[k+2]-grid[k]))steps=1;
    const from=grid[k],to=grid[k+steps];
    const pivot=steps===1?Math.round((from+to)/2):grid[k+steps/2];
    const turn=(pivot-from)/(to-from);
    const span=Math.min(pivot-from,to-pivot);
    const distance=Math.min(reach*.84,span*(e.speed??(e.technique==='chirp'?1.16:1.28)));
    out.push({from,to,turn,distance});k+=steps;
  }
  return out;
}

function read(x,pos){
  const i=Math.floor(pos),t=pos-i,a=x[i-1],b=x[i],c=x[i+1],d=x[i+2];
  return b+.5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(-a+3*b-3*c+d)));
}
function gesture(e,cue,v,disc,sr){
  const n=e.b-e.a,L=new Float32Array(n),R=new Float32Array(n);
  const reach=cue.end-cue.at,edge=Math.max(2,Math.round(.0025*sr));
  const moves=e.kind==='scratch'?strokes(e,reach):null;
  let cycle=0;
  const clicks=e.technique==='chirp'?[]:e.technique==='one-click flare'?[.5]:[.25,.75];
  const split=e.marks?.[0]??n;
  for(let i=0;i<n;i++){
    let pos=cue.at+i,gate=1,source=v;
    if(e.kind==='scratch'){
      source=disc;
      if(i>=moves[cycle].to)cycle++;
      const {from,to,turn,distance}=moves[cycle],u=(i-from)/(to-from),forward=u<turn;
      const span=(forward?turn:1-turn)*(to-from);
      const t=forward?u/turn:(1-u)/(1-turn);
      // La main prend sa vitesse avant l'ouverture du fader. Freinage
      // bref au demi-tour, puis nouvel accent à la subdivision suivante.
      pos=cue.at-disc.from+distance*t*(1+.42*(1-t));
      const phase=forward?t:1-t;
      const ramp=Math.min(edge,span*.055);
      gate=smooth(phase*span/ramp)*smooth((1-phase)*span/ramp);
      if(e.technique==='chirp'&&forward)gate*=smooth((.88-phase)/.08);
      for(const click of clicks){
        const dt=(phase-click)*span;
        gate*=dt<0?smooth((-dt-.075*span)/ramp):smooth(dt/ramp);
      }
      if(!forward)gate*=.76;
    }else if(e.technique==='transformer'){
      // Chaque double croche relit la même consonne, y compris si le
      // tempo franchit 130 BPM ou si la voix s'éteint entre deux cuts.
      const second=i>=split,k=second?i-split:i,length=second?n-split:split;
      if(k>=reach)continue;
      pos=cue.at+k;
      const close=Math.min(reach,.54*length);
      gate=(second?.76:1)*smooth(k/edge)*smooth((close-k)/edge);
    }else{
      if(i>=reach)break;
      gate=smooth((reach-i-1)/(.007*sr));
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
  if(moves)out.strokes=moves.map(({from,to,turn,distance})=>[from/sr,to/sr,turn,distance/sr]);
  return out;
}

// Fréquences de coupure sur la voix isolée. Les bornes de chaque
// geste proviennent de la grille de A, même en cas de variation du BPM.
// Le roulement garde la même couleur sur chaque reprise de la syllabe.
function vocalSweep(part,e,index,chosen,sr,returnToA,swap){
  const n=part.L.length,profile=chosen.variant;
  const open=Math.min(.40*sr,[6000,5100,6700][profile]);
  const start=[850,1150,720][profile],response=[1600,2400,1250][profile];
  const last=index===chosen.events.length-1&&!swap;
  const [lo,hi]=chosen.response?(
    last?[open,570]:e.technique==='pickup'?[1450,open]:
    e.kind==='scratch'?[open,2300]:index===0?[1100,open]:[open,open]
  ):index===0?[start,1350]:index===1?[1350,open]:
    index===2?[response,2600]:index===3?[2600,open]:
    last?[open,returnToA?540:830]:[open,open];
  const cutoff=i=>{
    const t=i/n;
    const phase=last?smooth((t-.05)/.93):smooth(t);
    const dip=!chosen.response&&index===3&&profile!==0?1-.56*smooth(1-Math.abs(t-.52)*4):1;
    return lo*(hi/lo)**phase*dip;
  };
  // Gain mesuré AVANT filtrage pour ne pas compenser la fermeture.
  for(const x of [part.L,part.R])svf(x,x,'lowpass',cutoff,sr);
  return {startHz:Math.round(cutoff(0)),endHz:Math.round(cutoff(n)),last};
}

export function renderVocalDj({L,R,vL,vR,sr,times,variant=0,percussive=false,words,relay,returnToA=false,sendEcho=false,response=false,bBeat}={}){
  if(!Number.isInteger(sr)||sr<4000||sr>192000||![0,1,2].includes(variant)||
     ![L,R,vL,vR].every(x=>x instanceof Float32Array)||L.length!==R.length||
     vL.length!==vR.length||vL.length<.28*sr||vL.length>30*sr)return fail('voix séparée indisponible');
  const responseGrid=response&&times?.length>=9&&times.length<=49&&times.length%4===1;
  if(!(Array.isArray(times)||ArrayBuffer.isView(times))||(![5,9,17,25,33,41,49].includes(times.length)&&!responseGrid)||
      times[0]!==0||Math.abs(times.at(-1)*sr-L.length)>1.01||
      !times.every((t,i)=>Number.isFinite(t)&&(!i||t-times[i-1]>=.16&&t-times[i-1]<=1.6)))
    return fail('grille incomplète');
  const base={L,R},level=rms(base);
  if(!Number.isFinite(level+rms({L:vL,R:vR}))||level<.0001)return fail('signal non exploitable');
  const v={L:hp(vL,sr),R:hp(vR,sr)},cues=syllables(v,sr,level);
  if(!cues.length)return fail('aucune syllabe exploitable');
  const band=x=>zpf(zpf(x,'highpass',265,sr),'lowpass',Math.min(3900,sr*.4),sr,1);
  const mid={L:band(L),R:band(R)};
  const originalClicks=clickRate(L,R,sr);
  if(response&&times.length>=9){
    const beat=times.at(-1)/(times.length-1);
    const short=percussive||Number.isFinite(bBeat)&&Math.abs(bBeat/beat-1)>.14;
    const hook=responseCues(v,cues,sr,beat,short);
    const plan=hook&&responsePattern(times,sr,variant,words,short,hook,returnToA);
    if(plan){
      const take=renderTake(base,level,mid,v,hook.cue,plan,short,sr,originalClicks,
        {returnToA,sendEcho,reply:hook.reply});
      if(take.ok)return take;
    }
    if(times.length>17||times.length===13)return fail('réponses vocales indisponibles');
  }
  if(relay&&!returnToA&&times.length>=17){
    const swap=prepareRelay(base,v,sr,level,times,relay);
    if(swap){
      const plan=phrase(times,sr,variant,mid,null,false,'relay');
      // Le scratch annonce la même phrase que celle chantée juste après.
      const hooks=syllables(v,sr,level,swap.grid[0],swap.grid.at(-1));
      for(const cue of hooks){
        const take=renderTake(base,level,mid,v,cue,plan,false,sr,originalClicks,{swap});
        if(take.ok)return take;
      }
    }
  }
  // Un long relais refusé repart vers le fondu. Ne pas étirer un scratch
  // de dépannage sur la durée réservée à une vraie phrase chantée.
  if(times.length>17)return fail('relais vocal prolongé indisponible');
  // Deux déclinaisons en alternance avec la figure à une seule syllabe.
  // Une prise refusée conserve le repli normal, sans relancer la séparation.
  if(times.length>=9&&!percussive&&variant!==2&&cues.length>=2){
    const pair=dialogueCues(v,cues,sr,times.at(-1)/(times.length-1));
    const plan=pair&&phrase(times,sr,variant,mid,words,false,'dialogue');
    if(plan){
      const take=renderTake(base,level,mid,v,pair[0],plan,false,sr,originalClicks,{returnToA,sendEcho,reply:pair[1]});
      if(take.ok)return take;
    }
  }
  const chosen=phrase(times,sr,variant,mid,words,percussive);
  if(!chosen)return fail('phrase vocale déjà occupée');
  // Un même calage pour toutes les prises. Ne changer de syllabe que si le
  // rendu est refusé, sans nouvelle séparation ni assouplissement des seuils.
  let result;
  for(const cue of cues){
    result=renderTake(base,level,mid,v,cue,chosen,percussive,sr,originalClicks,{returnToA,sendEcho});
    if(result.ok)break;
  }
  return result;
}

function renderTake(base,level,mid,v,cue,chosen,percussive,sr,originalClicks,{swap,returnToA,sendEcho,reply}){
  const {L,R}=base;
  // Filtrage anti-repliement avant le balayage, seulement pour la tête mobile.
  const prepareDisc=c=>{
    const from=Math.max(0,c.at-Math.round(.015*sr));
    const prepare=x=>zpf(x.subarray(from,c.end+Math.round(.015*sr)),'lowpass',sr*.205,sr);
    return {L:prepare(v.L),R:prepare(v.R),from};
  };
  const disc=prepareDisc(cue),replyDisc=reply&&prepareDisc(reply);
  const out={L:L.slice(),R:R.slice()},events=[];
  if(swap)applyRelay(out,chosen.events,swap,sr);
  let loopGain,begin,finish,echo;
  for(const [index,e] of chosen.events.entries()){
    if(e.a!==chosen.events[index-1]?.b){
      begin=e.a;
      finish=e.b;
      for(let j=index+1;chosen.events[j]?.a===finish;j++)finish=chosen.events[j].b;
    }
    const source=e.source??(e.reply?reply:cue);
    const part=gesture(e,source,v,e.reply?replyDisc:disc,sr);
    const power=rms(part),local=clamp(rms(base,e.a,e.b),.62*level,1.32*level);
    const target=(.55*level+.45*local)*(chosen.response?
      (e.kind==='scratch'?.67:percussive?.65:.79):percussive?.53:swap&&e.kind==='loop'?.85:.66);
    if(!(power>1e-5))return fail('prise vocale trop courte');
    let gain=Math.min(3.2,target/power);
    if(e.kind==='loop'){loopGain??=gain;gain=loopGain}
    // Le fader précède le limiteur. Un phonème à forte crête ne doit pas
    // faire pomper la basse du morceau sortant.
    gain=Math.min(gain*(e.weight??1),.49/estimatedTruePeak(part.L,part.R));
    if(gain*power<.10*level)return fail('présence vocale insuffisante');
    const filter=vocalSweep(part,e,index,chosen,sr,returnToA,swap);
    if(sendEcho&&returnToA&&!echo&&e.kind==='loop'){
      // Ne jamais rééchantillonner le mix A+B pour créer le rappel.
      echo={L:part.L.map(v=>v*gain),R:part.R.map(v=>v*gain)};
    }
    const edge=Math.max(2,Math.round(.002*sr));
    for(let i=e.a;i<e.b;i++){
      const k=i-e.a,n=e.b-e.a,t=k/n;
      const envelope=index===0?.73+.27*smooth(t):filter.last?
        1-(returnToA?.68:.27)*smooth(t):1;
      const wet=gain*envelope*smooth((n-1-k)/edge);
      const duck=(swap?0:chosen.response?.50:.37)*envelope*smooth(Math.min(i-begin,finish-i-1)/(.009*sr));
      out.L[i]+=wet*part.L[k]-duck*mid.L[i];
      out.R[i]+=wet*part.R[k]-duck*mid.R[i];
    }
    events.push({kind:e.kind,technique:e.technique,filter,start:e.a/sr,end:e.b/sr,
      source:'B',stem:'vocals',src:source.at/sr,...(e.technique==='transformer'&&e.marks.length?{retrigger:e.marks[0]/sr}:{}),...(part.strokes?{strokes:part.strokes}:{})});
  }
  if(swap)events.push({source:'B',stem:'vocals',kind:'vocal',technique:swap.chorus?'chorus':'relay',
    start:swap.start/sr,end:swap.stop/sr,src:swap.grid[0],grid:swap.grid,dest:swap.dest});
  // Avant AutoMix, rendre la main au signal natif de A sur le dernier
  // mouvement, sans le fondu au silence réservé au départ direct de B.
  const stop=chosen.cut??L.length;
  const release=Math.round((returnToA?.036:chosen.response?.022:.008)*sr);
  const releaseEnd=()=>{
    for(let i=0;i<release;i++){
      const j=stop-1-i,g=smooth(i/release);
      out.L[j]=out.L[j]*g+(returnToA?L[j]*(1-g):0);
      out.R[j]=out.R[j]*g+(returnToA?R[j]*(1-g):0);
    }
  };
  releaseEnd();
  if(stop<L.length){out.L.fill(0,stop);out.R.fill(0,stop)}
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
    if(returnToA)releaseEnd();
    if(reduction<.66||estimatedTruePeak(out.L,out.R)>PEAK_CEILING+1e-6)return fail('crête excessive');
  }
  if(clickRate(out.L,out.R,sr)-originalClicks>1.2)return fail('craquements ajoutés');
  const relay=swap?{chorus:swap.chorus,cut:[events[4].end,events[5].start]}:null;
  return {ok:true,...out,events,variant:chosen.variant,relay,
    ...(chosen.response?{response:true,cut:chosen.cut==null?null:[stop/sr,L.length/sr]}:{}),...(echo?{echo}:{})};
}

// Le seul usage de la piste voix A est de la retirer de son propre mix.
// Les mesures de B sont recalées temps par temps, sans changer de note.
function prepareRelay(base,v,sr,level,times,{aL,aR,bars}){
  if(![aL,aR].every(x=>x instanceof Float32Array&&x.length===base.L.length)||!Array.isArray(bars))return null;
  const dest=times.slice(4,-4),n=dest.length-1;
  const start=Math.round(dest[0]*sr),stop=Math.round(dest[n]*sr);
  let bed=0,voice=0;
  for(let i=0;i<base.L.length;i++){
    if(!Number.isFinite(aL[i]+aR[i]))return null;
    if(i>=start&&i<stop){
      bed+=(base.L[i]-aL[i])**2+(base.R[i]-aR[i])**2;
      voice+=aL[i]**2+aR[i]**2;
    }
  }
  const ref=2*(stop-start)*level**2;
  if(!(bed>.035*ref&&voice>.008*ref&&bed<3*ref&&voice<2*ref))return null;
  // Le retrait de la voix de A doit laisser un accompagnement audible
  // pendant tout le relais, même lorsque le niveau moyen est suffisant.
  if(n>8){
    for(let k=0;k<n;k+=4){
      const a=Math.round(dest[k]*sr),b=Math.round(dest[k+4]*sr);
      let energy=0;
      for(let i=a;i<b;i++)energy+=(base.L[i]-aL[i])**2+(base.R[i]-aR[i])**2;
      if(energy<.06*(b-a)*level**2)return null;
    }
  }
  for(const {grid,chorus} of bars.slice(0,3)){
    if(!Array.isArray(grid)||grid.length!==n+1||grid[0]<0||grid[n]*sr>v.L.length||
      grid.some((t,k)=>!Number.isFinite(t)||k&&Math.abs((t-grid[k-1])/(dest[k]-dest[k-1])-1)>.09))continue;
    const origin=Math.round(grid[0]*sr),end=Math.min(v.L.length,Math.round((grid[n]+.1)*sr));
    const rate=dest.slice(1).map((t,k)=>(grid[k+1]-grid[k])/(t-dest[k]));
    const at=t=>Math.max(0,Math.min(n-1,dest.findLastIndex(u=>u<=t+dest[0])));
    const positionAt=t=>{
      const k=at(t);
      return (grid[k]-grid[0]+(t+dest[0]-dest[k])*rate[k])*sr;
    };
    const exact=rate.every(r=>Math.abs(r-1)<1e-6);
    const take=ch=>ch.subarray(origin,exact?origin+stop-start:end);
    const L=take(v.L),R=take(v.R);
    const hook=exact?{L,R}:stretch(L,R,sr,0,stop-start,t=>rate[at(t)],null,{positionAt,maxShiftSec:.007});
    if(hook.L.length!==stop-start)continue;
    const power=rms(hook),peak=estimatedTruePeak(hook.L,hook.R);
    const gain=Math.min(2.4,.7*level/power,.52/peak);
    if(!(power*gain>level*.18))continue;
    if(n>8){
      // La voix de B s'ouvre sur le premier temps puis se referme sur le
      // dernier. La zone centrale conserve le timbre et la diction.
      const enter=(dest[1]-dest[0])*sr,leave=(dest[n]-dest[n-1])*sr;
      const cutoff=i=>1300*(Math.min(8500,.4*sr)/1300)**smooth(Math.min(i/enter,(stop-start-i)/leave));
      for(const ch of ['L','R']){
        // À vitesse identique, la prise est une vue sur la piste des gestes.
        const filtered=new Float32Array(stop-start);
        svf(hook[ch],filtered,'lowpass',cutoff,sr);
        hook[ch]=filtered;
      }
    }
    return {start,stop,grid,dest,hook,gain,aL,aR,chorus:!!chorus};
  }
  return null;
}
function applyRelay(out,events,swap,sr){
  const {start,stop,hook,gain,aL,aR}=swap;
  const first=events[0].a,cut=events[4].b,edge=Math.round(.01*sr);
  const fade=Math.min(first,Math.round(.09*sr));
  // Remplacement progressif de la voix, puis coupure unique avant les
  // reprises de B. Le grave de A reste entier jusqu'à la coupure.
  for(let i=first-fade;i<cut;i++){
    const remove=smooth((i-first+fade)/fade),level=smooth((cut-i-1)/edge);
    out.L[i]=(out.L[i]-aL[i]*remove)*level;
    out.R[i]=(out.R[i]-aR[i]*remove)*level;
  }
  out.L.fill(0,cut);out.R.fill(0,cut);
  for(let i=start;i<stop;i++){
    const k=i-start,fade=smooth(Math.min(k,stop-i-1)/(.026*sr));
    const under=smooth(Math.min(i-events[2].a,events[3].b-i)/(.035*sr));
    const weight=gain*fade*(1-.79*under);
    out.L[i]+=weight*hook.L[k];out.R[i]+=weight*hook.R[k];
  }
}
