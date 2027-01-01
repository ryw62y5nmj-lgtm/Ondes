// Choix automatique du relais vocal ou de la sortie courte. La grille de A commande tous les gestes.
// Après le dernier scratch, B démarre à sa vitesse native, sans balayage AutoMix.
import {leadElapsedAtSource} from './mix-clock.js?v=2612272000';
import {zpf,clickRate,estimatedTruePeak,PEAK_CEILING} from './dsp.js?v=2612292400';
import {tempoRelation,localPhraseHarmony} from './intelligence-v4.js';
import {structureBoundary} from './music-structure.js?v=2612292400';
import {harmony,AUTO_MIX_MIN_SEC,CONFIG} from './engine.js?v=2701010003';
import {voiceSpan} from './vocal-source.js?v=2701010003';
import {entryGrid} from './dj-entry.js?v=2612312300';

export function finishState(saved){
  const [count,variant,relay,run]=String(saved??'').split(',').map(Number);
  return {...(count===0&&saved?{streak:run===2?2:1}:{}),...(relay===1?{relay:true}:{}),regular:[0,1,2].includes(count)&&saved?count:null,variant:[0,1,2].includes(variant)?variant:-1};
}

// Une préparation, une suppression ou un déplacement ne valent pas une écoute.
export function heardFinish(state,sc,now){
  if(!state||!sc?.res||sc.kind!=='mix'||!sc.plan||sc.plan.ultra||sc.res.finishHeard)return false;
  // Un préambule effectivement entendu compte aussi, même si le fondu
  // qui le suit est un AutoMix classique. Un déplacement n'est pas une écoute.
  const lead=sc.res.grandMixPrepared?.gm?.vocalLead;
  const first=sc.plan.scratch?(sc.plan.effects.find(e=>e.kind==='scratch')||sc.plan.effects[0]).end:Math.min(1,sc.plan.T);
  if(!(now>=sc.tClip+first))return false;
  sc.res.finishHeard=true;
  if(sc.plan.scratch||lead&&sc.res.leadPlayed){
    state.streak=state.regular===0?2:1;
    state.regular=0;state.variant=sc.plan.scratch?sc.plan.variant:lead.variant;state.relay=!!sc.plan.relay;
  }else{state.streak=0;state.regular=Math.min(2,(state.regular??0)+1)}
  return true;
}

function endOfMusic(a){
  const end=Math.min(a.durationSec,a.audible?.end??Infinity);
  const levels=a.loudness?.momentary,hop=a.loudness?.hopSec,ref=a.loudness?.integratedLUFS;
  // Ne pas placer le dernier scratch dans les dernières secondes d'un long
  // fondu naturel. Les mesures de niveau sont déjà calculées à l'import.
  if(a.fadeOut&&levels?.length&&hop>0&&Number.isFinite(ref)){
    const min=Math.max(end-12,a.fadeOut.start);
    for(let i=Math.min(levels.length-1,Math.floor(end/hop));i*hop>=min&&i>=0;i--)
      if(levels[i]>=ref-11)return Math.min(end,(i+1)*hop);
    return min;
  }
  return end;
}

// Mesurer le début de B, sans confondre la pulsation locale avec le BPM
// global du fichier, ni 96 avec 192. Une grille lacunaire reste inutilisable.
function incomingPulse(grid,entry){
  const beats=entryGrid(grid);
  if(!Array.isArray(beats))return null;
  const first=beats.findIndex(t=>t>=entry-.08);
  if(first<0)return null;
  const anchors=beats.slice(first,first+6);
  if(anchors.length<4||anchors.some(t=>!Number.isFinite(t)))return null;
  const period=(anchors.at(-1)-anchors[0])/(anchors.length-1);
  if(!(period>=.19&&period<=1.6)||anchors.some((t,i)=>i&&Math.abs((t-anchors[i-1])/period-1)>.13))return null;
  return {period,anchors};
}

export function scratchProposal(a,b,state,{minStart=0,ultra=false,grand=false,wordCues,preferOverlap=false,preferResponse=false}={}){
  if(!a||!b||!state||(state.regular===0&&(!grand||state.streak!==1||state.relay))||ultra||a.profile?.speech||b.profile?.speech)return null;
  const g=a.grid,entry=b.audible?.start??0;
  if(!(g?.confidence>=.56)||g.tempoStatus==='unknown'||b.fadeIn?.end-entry>2||
     !(b.durationSec-entry>=3)||!(b.grid?.confidence>=.4)||b.grid.tempoStatus==='unknown')return null;
  const end=endOfMusic(a),beats=entryGrid(g);
  if(!Array.isArray(beats)||beats.length<5||!(end>minStart))return null;
  const pulse=incomingPulse(b.grid,entry);
  if(!pulse)return null;
  const db=g.downbeats||[],key=harmony(a,b);
  const intro=Math.max(0,b.grid.downbeats?.findLastIndex(t=>t<=entry+.08)??0);
  // Dernière mesure encore jouée. Aucun tempo moyen reconstitué si des
  // temps manquent. Préférer quatre temps stables à huit temps irréguliers.
  let choice=null,top=-Infinity;
  for(let k=beats.length-1;k>=4;k--){
    const t=beats[k];
    if(t>end)continue;
    if(t<end-4.8||t<minStart)break;
    const bar=db.findLastIndex(d=>Math.abs(d-t)<.025);
    if(bar<0)continue;
    for(const n of grand?[16,8,4]:[8,4]){
      if(k<n)continue;
      const slice=beats.slice(k-n,k+1),start=slice[0],step=(t-start)/n;
      if(!(start>=Math.max(minStart,a.audible?.start??0)&&step>=.245&&step<=.92)||
          end-t>step*5||slice.some((v,i)=>!Number.isFinite(v)||i&&Math.abs(v-slice[i-1]-step)>.14*step))continue;
      const relation=tempoRelation(60/step,60/pulse.period);
      // Une variation plus large appelle le raccord long et sa rampe de tempo.
      if(!relation||Math.abs(relation.gap)>.12)continue;
      const bBeat=pulse.period/relation.k;
      const activity=a.perBar?.activity?.[Math.max(0,bar-1)]??.5;
      const attack=b.perBar?.activity?.[intro]??.5;
      const bass=b.perBar?.lowActivity?.[intro]??.5;
      if(activity<.12||Math.max(attack,bass)<.16)continue;
      const bars=beats===g.beats?n/4:1;
      // Sur quatre mesures, vérifier aussi les temps forts intérieurs. Une
      // pulsation double ou une rupture d'arrangement impose la forme courte.
      if(n===16&&(bars!==4||bar<4||start<8||step>.76||g.confidence<.7||
        [0,1,2,3].some(i=>Math.abs(db[bar-4+i]-slice[4*i])>.033||
          (a.perBar?.activity?.[bar-4+i]??.5)<.2)))continue;
      const local=bars>=2?localPhraseHarmony(a,b,bar-2,intro,2,relation.k):null;
      // Sur les réponses dissonantes, raccourcir la partie tenue du son.
      // L'absence de chroma exploitable n'est pas assimilée à un conflit.
      const percussive=key.tier==='clash'||(local!=null&&local.score<.60);
      // Ne pas faire naître une sortie DJ uniquement parce que deux fondus
      // ont déjà été entendus. Une relance à l'intérieur du motif serait
      // masquée : préférer alors la seule mesure après cette relance.
      const boundary=i=>Math.max(a.perBar?.phraseStrength?.[i]??0,structureBoundary(a,i));
      const begins=boundary(bar-bars),ends=boundary(bar);
      const interrupted=bars>=2&&boundary(bar-1)>.48||
        bars===4&&Math.max(boundary(bar-2),boundary(bar-3))>.58;
      const score=.35*activity+.35*attack+.15*bass+.15*g.confidence+
        (grand?.04:0)-.5*Math.abs(relation.gap);
      // La basse et le nombre d'attaques de la toute première mesure de B
      // ne prédisent pas seuls la qualité d'un scratch pris dans son refrain.
      const steady=grand&&n>=8&&g.confidence>=.7&&b.grid.confidence>=.6&&
        activity>=.45&&Math.max(attack,bass)>=.36&&Math.abs(relation.gap)<=.10;
      const threshold=steady?(state.regular===0?.56:.49):.60;
      if(!(score>=threshold)||interrupted||state.regular===0&&(!steady||percussive))continue;
      // Une frontière plus forte une mesure avant la fin ne suffit pas
      // à sacrifier la dernière mesure lorsqu'elle reste exploitable.
      const rank=score+.18*ends+.12*begins+(n===16?.22:n===8?.09:0)-.06*(end-t)/step;
      if(rank<=top)continue;
      top=rank;
      const variant=state.variant<0?(attack>.68?1:0):(state.variant+1)%3;
      // Le relais chanté est réservé à deux grilles de même métrique
      // et à des tonalités compatibles. Jamais deux relais chantés de suite.
      const relay=n===16&&!state.relay&&relation.k===1&&Math.abs(relation.gap)<=.065&&
        key.score>=.85&&b.grid.confidence>=.7&&b.grid.tempoStatus!=='uncertain';
      choice={start,end:t,beats:slice,entry,variant,bBeat,anchors:pulse.anchors,relay,bar,
        percussive,minStart:Math.max(minStart,a.audible?.start??0),maxEnd:end};
    }
  }
  // GrandMix joue en priorité une boucle vocale avec réponses scratchées.
  // Une seule bonne attaque de B suffit. Une phrase entière et une deuxième
  // séparation ne sont requises que pour le relais chanté alternatif.
  if(choice&&grand&&preferOverlap){
    const step=(choice.end-choice.start)/(choice.beats.length-1);
    const roomA=choice.end-choice.minStart,roomB=(b.audible?.end??b.durationSec)-entry;
    if(roomA>=AUTO_MIX_MIN_SEC+CONFIG.exitLeadSec+16*step+6&&roomB>=AUTO_MIX_MIN_SEC+4*choice.bBeat){
      const response=preferResponse&&(!choice.relay||state.regular!==0);
      if(!response&&(!choice.relay||choice.percussive))return null;
      if(response&&(beats!==g.beats||g.confidence<.67||b.grid.confidence<.56||
         Math.abs(choice.bBeat/step-1)>.105))return null;
      const k=beats.indexOf(choice.end),bar=choice.bar;
      const windowB=voiceSpan(b.grid);
      let selected=null;
      for(const count of [48,40,32,24]){
        if(!response&&(count-8)*choice.bBeat>windowB-.6)continue;
        const bars=count/4,first=bar-bars;
        if(first<0||k<count)continue;
        const grid=beats.slice(k-count,k+1),span=choice.end-grid[0];
        if(grid[0]<choice.minStart||span<12||span>(response?20.5:17.75)||
          grid.some((t,i)=>!Number.isFinite(t)||i&&Math.abs((t-grid[i-1])/step-1)>.12))continue;
        let stable=true;
        for(let i=0;i<bars;i++){
          const j=first+i;
          if(!(Math.abs(db[j]-grid[i*4])<.033)||(a.perBar?.activity?.[j]??.5)<.2||
              a.perBar?.barLUFS?.[j]<-45||i>0&&Math.max(a.perBar?.phraseStrength?.[j]??0,structureBoundary(a,j))>.65){
            stable=false;break;
          }
        }
        if(!stable)continue;
        if(!response)return {...choice,start:grid[0],beats:grid,extended:true};
        selected={...choice,start:grid[0],beats:grid,response:true,relay:false};
        break;
      }
      if(!selected)return null;
      choice=selected;
    }else if(preferResponse&&choice.beats.length>=9&&!choice.relay){
      choice.response=true;
    }
  }
  // Les balises synchronisées sont facultatives. Ne fournir au rendu que
  // les bornes locales exploitables, jamais de texte ou d'identifiant.
  if(choice&&Array.isArray(wordCues)){
    choice.words=wordCues.filter(w=>w.at<choice.end+.05&&w.end>choice.start-.05&&
      w.end-w.at>.065&&w.end-w.at<.9).map(w=>[w.at,w.end]);
  }
  return choice;
}

// Repérer la phrase complète du chant de B dans la fenêtre déjà
// séparée. Ne demander A que si cette prise est réellement exploitable.
export function relayBars(a,b,p,voice,sr){
  if(!p.relay||!voice?.L?.length||!voice.R||!Number.isFinite(voice.offset))return [];
  const db=b.grid.downbeats||[],beats=b.grid.beats||[],out=[],offset=voice.offset;
  const n=p.beats.length-9,bars=n/4;
  if(![8,16,24,32,40].includes(n))return [];
  const energy=(lo,hi)=>{
    const start=Math.round(lo*sr),end=Math.round(hi*sr);
    let sum=0;
    for(let i=start;i<end;i+=4)sum+=voice.L[i]**2+voice.R[i]**2;
    return Math.sqrt(2*sum/Math.max(1,end-start));
  };
  for(let j=0;j+bars<db.length;j++){
    const t=db[j]-offset;
    if(t<.04||db[j+bars]-offset>voice.L.length/sr-.08)continue;
    const k=beats.findIndex(q=>Math.abs(q-db[j])<.032);
    if(k<0||k+n>=beats.length)continue;
    const grid=beats.slice(k,k+n+1).map(q=>q-offset);
    if(grid.some((q,i)=>i%4===0&&!(Math.abs(q+offset-db[j+i/4])<=.032))||
      grid.some((q,i)=>!Number.isFinite(q)||q<0||i&&Math.abs((q-grid[i-1])/(p.beats[4+i]-p.beats[3+i])-1)>.09))continue;
    const harmony=localPhraseHarmony(a,b,p.bar-bars-1,j,bars);
    if(harmony&&harmony.score<.55)continue;
    const levels=grid.slice(1).map((end,i)=>energy(grid[i],end)),peak=Math.max(...levels);
    if(!(peak>.006)||levels.filter(v=>v>=.18*peak).length<Math.ceil(.625*n)||Math.max(...levels.slice(0,2))<.2*peak)continue;
    // Un début de refrain puissant ne compense pas une mesure entière vide
    // ou un changement d'harmonie au milieu d'un passage prolongé.
    if(n>8&&levels.some((_,i)=>i%4===0&&(
      Math.max(...levels.slice(i,i+4))<.18*peak||
      i%8===0&&(localPhraseHarmony(a,b,p.bar-bars-1+i/4,j+i/4,2)?.score??1)<.55)))continue;
    const chorus=!!voice.chorus&&grid[0]>=voice.chorus[0]-.05&&grid[n]<=voice.chorus[1]+.05;
    const score=(chorus?3:0)+(harmony?.score??.6)+levels.reduce((s,v)=>s+v,0)/(n*peak);
    out.push({grid,chorus,score});
  }
  return out.sort((x,y)=>y.score-x.score).slice(0,3);
}

function channel(buf,k){return buf.getChannelData(Math.min(k,buf.numberOfChannels-1))}
function excerpt(buf,k,i,j,gain){
  const x=channel(buf,k).slice(i,j);
  if(gain!==1)for(let p=0;p<x.length;p++)x[p]*=gain;
  return x;
}

// Enveloppe stéréo à pas de 2 ms. Ne pas annuler un son en opposition de phase.
function envelope(buf,from,to,hop){
  const L=channel(buf,0),R=channel(buf,1),levels=[];
  for(let i=from;i+hop<=to;i+=hop){
    let energy=0;
    for(let k=i;k<i+hop;k++)energy+=L[k]*L[k]+R[k]*R[k];
    levels.push(Math.sqrt(energy/(2*hop)));
  }
  return levels;
}

// Une grille peut suivre le pic des coups de batterie et non leur attaque.
// N'appliquer qu'un décalage commun que plusieurs frappes indépendantes
// confirment. Garder les intervalles réels (y compris les variations de jeu).
function phaseOffset(buf,p,sr){
  const hop=Math.round(.002*sr),offsets=[];
  for(const beat of p.beats.slice(0,-1)){
    const middle=Math.round(beat*sr),from=middle-30*hop,to=middle+30*hop;
    if(from<0||to>buf.length)continue;
    const env=envelope(buf,from,to,hop),peak=Math.max(...env);
    if(!(peak>.004))continue;
    let best=.38*peak,at=-1;
    for(let i=6;i<env.length-6;i++){
      const before=(env[i-5]+env[i-4]+env[i-3]+env[i-2])/4;
      const after=(env[i]+env[i+1]+env[i+2])/3;
      if(after-before>best&&after>2.2*before){best=after-before;at=i}
    }
    if(at>=0)offsets.push((at-30)*hop);
  }
  const median=offsets.sort((a,b)=>a-b)[offsets.length>>1];
  if(!(Math.abs(median)>.005*sr&&Math.abs(median)<.045*sr)||
    offsets.filter(t=>Math.abs(t-median)<=.008*sr).length<Math.max(3,Math.ceil(offsets.length*.65)))return 0;
  if(p.start+median/sr<(p.minStart??0)||p.end+median/sr>(p.maxEnd??buf.length/sr))return 0;
  return median;
}

// Une entrée peut comporter un léger souffle avant la première note. Distinguer
// cette note d'un clic isolé, sans supprimer une levée chantée ou une syllabe.
function findEntry(buf,p,sr){
  const hop=Math.round(.002*sr),from=Math.max(0,Math.floor((p.entry-.15)*sr));
  const env=envelope(buf,from,Math.min(buf.length,Math.floor((p.entry+1.5)*sr)),hop);
  const levels=env.map((_,i)=>((env[i-1]||0)+env[i]+(env[i+1]||0))/3);
  const ref=Math.max(...levels);
  if(!(ref>.001))return null;
  const first=levels.findIndex((v,i)=>v>=.18*ref&&
    levels.slice(i,i+10).filter(x=>x>=.13*ref).length>=5);
  if(first<0)return null;
  let index=env[first]<.10*ref?first+1:first;
  while(index>0&&first-index<8&&env[index-1]>.10*ref)index--;
  const at=from+index*hop,anchors=p.anchors??[];
  const tolerance=Math.min(.085,(p.bBeat??.5)*.15);
  const onGrid=anchors.some(t=>Math.abs(t-at/sr)<tolerance);
  // Si une vraie levée précède une frappe plus marquée, garder toute l'intro
  // dans le raccord classique plutôt que couper le premier mot sur le temps.
  if(!onGrid&&anchors.some(t=>{
    const distance=t-at/sr;
    if(distance<=tolerance||distance>(p.bBeat??.5))return false;
    const k=Math.round((t*sr-from)/hop);
    const attack=Math.max(...levels.slice(Math.max(0,k-18),k+18));
    return attack>1.8*Math.max(...levels.slice(first,first+25));
  }))return null;
  return {off:Math.max(from,at-hop),locked:true};
}

// Mesurer le niveau du relais sans jamais envoyer le mix de B au moteur de gestes.
function arrivalGain(A,B,tail,end,off,stop,bBeat,gainA,gainB){
  function level(buf,i,j,gain){
    let sum=0;
    for(let c=0;c<2;c++){
      const data=channel(buf,c);
      for(let k=i;k<j;k++)sum+=data[k]*data[k];
    }
    return gain*Math.sqrt(sum/(2*(j-i)));
  }
  const a=level(A,tail,end,gainA),b=level(B,off,Math.min(stop,off+Math.round(bBeat*B.sampleRate)),gainB);
  if(!(a>.001&&b>.001))return 1;
  const delta=20*Math.log10(a/b);
  if(Math.abs(delta)<4)return 1;
  const gain=10**(Math.max(-3,Math.min(3,delta))/20);
  if(gain<=1)return gain;
  const peak=gainB*estimatedTruePeak(channel(B,0).subarray(off,stop),channel(B,1).subarray(off,stop));
  return Math.max(1,Math.min(gain,PEAK_CEILING/peak));
}

export async function buildScratchTransition(ctx,worker,A,B,proposal,gainA,gainB,voice,outgoing=null,bars=[]){
  if(!voice?.L?.length||voice.L.length!==voice.R?.length||!Number.isFinite(voice.offset)||voice.offset<0)return null;
  const sr=ctx.sampleRate;
  if(!proposal||A.sampleRate!==sr||B.sampleRate!==sr)return null;
  const cue=findEntry(B,proposal,sr);
  if(!cue)return null;
  const offset=phaseOffset(A,proposal,sr);
  const start=Math.round(proposal.start*sr)+offset,end=Math.round(proposal.end*sr)+offset;
  const off=cue.off,stop=off+2*sr;
  if(off<0||stop>=B.length||start<0||end>A.length||end<=start)return null;
  const times=proposal.beats.map(t=>(Math.round(t*sr)+offset-start)/sr);
  const L=excerpt(A,0,start,end,gainA),R=excerpt(A,1,start,end,gainA);
  const vL=voice.L.slice(),vR=voice.R.slice();
  const bBeat=proposal.bBeat??times.at(-1)/(times.length-1);
  const transfer=[L.buffer,R.buffer,vL.buffer,vR.buffer];
  let relay=null;
  if(proposal.relay&&outgoing&&bars.length){
    const from=start-Math.round(outgoing.offset*sr),to=from+L.length;
    if(from>=0&&to<=outgoing.L.length&&to<=outgoing.R.length){
      const aL=outgoing.L.slice(from,to),aR=outgoing.R.slice(from,to);
      if(gainA!==1)for(let k=0;k<aL.length;k++){aL[k]*=gainA;aR[k]*=gainA}
      relay={aL,aR,bars};transfer.push(aL.buffer,aR.buffer);
    }
  }
  if(proposal.extended&&!relay)return null;
  const result=await worker.call({op:'scratchOut',relay,sr,times,variant:proposal.variant,L,R,vL,vR,
    bBeat,response:!!proposal.response,percussive:proposal.percussive,
    words:proposal.words?.map(([a,b])=>[a-start/sr,b-start/sr])},
    transfer);
  if(!result.rendered||proposal.extended&&!result.relay||!result.events?.length||
    result.events.some(e=>e.source!=='B'||e.stem!=='vocals')||result.L.length!==end-start||result.R.length!==end-start)return null;
  // Le WAV et le lecteur emploient exactement le même raccord, y compris
  // deux secondes de B. La lecture native reprend sur l'échantillon suivant.
  const length=end-start,buffer=ctx.createBuffer(2,length+stop-off,sr);
  const release=Math.min(2*sr-1,Math.round(2*bBeat*sr));
  const entryGain=arrivalGain(A,B,start+Math.round(times.at(-5)*sr),end,off,stop,bBeat,gainA,gainB);
  for(let c=0;c<2;c++){
    const dest=channel(buffer,c),src=channel(B,c);
    dest.set(c?result.R:result.L);
    for(let j=off;j<stop;j++){
      const t=Math.min(1,(j-off)/release),gain=entryGain+(1-entryGain)*t*t*(3-2*t);
      dest[length+j-off]=src[j]*gainB*gain*Math.min(1,(j-off)/(.0015*sr));
    }
  }
  const plan={scratch:true,vocalOnly:true,...(result.response?{response:true,cut:result.cut}:{}),relay:result.relay||null,vocalOffset:voice.offset,entryGain,technique:'scratch-out',clipStart:start/sr,exit:{time:start/sr},entry:{time:off/sr},
    T:buffer.length/sr,Lo:length/sr,inputSpan:(stop-off)/sr,beatSec:times.at(-1)/(times.length-1),
    beats:times.length-1,bBeat,percussive:!!proposal.percussive,phaseShift:offset/sr,variant:result.variant,effects:result.events.map(e=>({...e,type:'scratchAction'}))};
  return {plan,buffer,resume:stop/sr};
}

export function scratchPosition(plan,dt){
  if(dt>=plan.Lo)return {va:0,vb:1,bPos:plan.entry.time+dt-plan.Lo,phase:'Entrée directe'};
  const cut=plan.cut??plan.relay?.cut;
  if(cut&&dt>=cut[0]&&dt<cut[1])return {va:0,vb:0,bPos:plan.entry.time,phase:'Coupure'};
  const e=plan.effects.find(x=>x.start<=dt&&dt<x.end),b=e?.source==='B';
  let moved=e?dt-e.start:0;
  if(e?.kind==='scratch'){
    const stroke=e.strokes?.find(([start,end])=>moved>=start&&moved<end);
    if(stroke){
      const [start,end,turn,distance]=stroke,q=(moved-start)/(end-start);
      const u=q<turn?q/turn:(1-q)/(1-turn);
      moved=distance*u*(1+.42*(1-u));
    }else moved=0;
  }else if(e?.retrigger&&moved>=e.retrigger){
    moved-=e.retrigger;
  }else if(e?.kind==='vocal'){
    const k=Math.max(0,Math.min(e.dest.length-2,e.dest.findLastIndex(t=>t<=dt)));
    moved=e.grid[k]-e.src+(dt-e.dest[k])*(e.grid[k+1]-e.grid[k])/(e.dest[k+1]-e.dest[k]);
  }
  return {va:cut&&dt>=cut[0]?0:1,vb:b?1:0,bPos:b?plan.vocalOffset+(e.src??0)+moved:plan.entry.time,
    phase:e?scratchLabel(e):'Cuts · Boucle · Scratch'};
}
const vocalLabels={pickup:'Phrase vocale',chorus:'Refrain',relay:'Relais vocal','punch-in':'Punch-in',transformer:'Cut transformer',chirp:'Chirp scratch',
  'one-click flare':'Flare scratch','double flare':'Double flare',roll:'Boucle resserrée'};
export const scratchLabel=e=>vocalLabels[e.technique]||'Voix';

// Si une entrée directe de B couperait son introduction ou exigerait un
// saut de tempo, seul le geste vocal suit A, juste avant le fondu validé.
// Aucun déplacement de l'entrée de B, aucune déformation de la piste A.
export function vocalLeadProposal(a,b,plan,state,wordCues,earliest=0,preferResponse=false){
  const grid=a?.grid,stop=plan?.clipStart??plan?.exit?.time;
  if(!state||!plan?.vocalOnly||!Number.isFinite(stop)||plan.scratch||plan.ultra||
      state.regular===0&&(state.streak!==1||state.relay)||
      a.profile?.speech||b.profile?.speech||!(b.durationSec>=14)||
      !(grid?.confidence>=.64)||grid.tempoStatus==='unknown')return null;
  const beats=entryGrid(grid),db=grid.downbeats||[];
  const long=plan.T>=19&&grid.confidence>=.70&&beats===grid.beats;
  const startMin=Math.max(earliest,a.audible?.start??0,stop-(long?16:10));
  // clipStart désigne le début du changement de vitesse de A. La platine B
  // n'entre qu'à exit.time. Conserver les temps source jusqu'à ce repère.
  const exit=plan.exit?.time,pre=plan.preSec,rate=plan.aRate?.rA??1;
  const last=preferResponse&&pre>=5&&pre<22&&rate>0&&
      Math.abs(exit-stop-pre*(1+rate)/2)<.003&&db.some(t=>Math.abs(t-exit)<.032)
    ?beats.findLastIndex(t=>Math.abs(t-exit)<.032):-1;
  let choice=null,top=-Infinity;
  for(let k=beats.length-1;k>=4;k--){
    const end=beats[k];
    if(end>stop)continue;
    if(end<stop-4)break;
    const bar=db.findLastIndex(d=>Math.abs(d-end)<.032);
    if(bar<1)continue;
    for(const n of long?[16,8,4]:[8,4]){
      if(k<n)continue;
      const slice=beats.slice(k-n,k+1),start=slice[0],step=(end-start)/n;
      if(!(start>=startMin&&step>=.245&&step<=.92)||stop-end>5*step||
          slice.some((t,i)=>!Number.isFinite(t)||i&&Math.abs(t-slice[i-1]-step)>.14*step))continue;
      const bars=beats===grid.beats?n/4:1,first=bar-bars;
      const boundary=i=>Math.max(a.perBar?.phraseStrength?.[i]??0,structureBoundary(a,i));
      if(first<0||Math.abs(db[first]-start)>.04)continue;
      if(slice.some((t,i)=>i>0&&i<n&&i%4===0&&bars>1&&(
          boundary(first+i/4)>.48||!(Math.abs(db[first+i/4]-t)<.04)||
          (a.perBar?.activity?.[first+i/4]??.5)<.40)))continue;
      const energy=Math.min(a.perBar?.activity?.[first]??.5,a.perBar?.activity?.[bar-1]??.5);
      if(energy<.45||a.perBar?.barLUFS?.[bar-1]<-45)continue;
      const words=Array.isArray(wordCues)?wordCues.filter(w=>w.at<end&&w.end>start&&w.end>w.at)
        .map(w=>[w.at-start,w.end-start]):[];
      const occupancy=words.reduce((s,[x,y])=>s+Math.min(y,end-start)-Math.max(0,x),0)/(end-start);
      if(occupancy>.42)continue;
      const count=last-k+n;
      let ramp;
      if(last>k&&count>=16&&count<=48&&count%4===0&&stop-start+pre<=22){
        const grid=beats.slice(k-n,last+1);
        if(grid.every((t,i)=>Number.isFinite(t)&&(!i||Math.abs((t-grid[i-1])/step-1)<=.14))){
          const marks=Array.isArray(wordCues)?wordCues.filter(w=>w.at<exit&&w.end>start-.05&&w.end>w.at)
            .map(w=>[w.at,w.end]):[];
          ramp={grid,marks};
        }
      }
      const score=energy+(n===16?.54:n===8?.25:0)+.12*boundary(bar)-.08*(stop-end)/step-occupancy+(ramp?1:0);
      if(score<=top)continue;
      top=score;
      choice={lead:true,start,end,stop,beats:slice,following:beats.slice(k,k+5),words,variant:(state.variant+1)%3,
        percussive:preferResponse?harmony(a,b).tier==='clash':harmony(a,b).score<.6,...(preferResponse?{response:true,ramp}:{})};
    }
  }
  return choice;
}

// Après la dernière figure, chaque rappel relit la voix seule. Reporter
// les frappes de A sur la rampe de tempo déjà rendue, sans déplacer B.
function echoReturn(prefix,mix,seed,p,offset,end,variant){
  const sr=prefix.sampleRate,{buffer,plan}=mix,following=p.following;
  const pre=Math.round(plan.preSec*sr),gap=Math.round(p.stop*sr)-end;
  if(!seed?.L?.length||seed.R?.length!==seed.L.length||!following?.length||
      buffer?.sampleRate!==sr||buffer.numberOfChannels!==2||!(pre>0&&pre<buffer.length))return null;
  const step=p.end-p.beats.at(-2),grid=[];
  for(const beat of following){
    const t=beat+offset/sr;
    if(grid.length&&Math.abs(beat-following[grid.length-1]-step)>.12*step)break;
    grid.push(t<p.stop?Math.round(t*sr)-end:
      gap+Math.round(sr*leadElapsedAtSource(plan.preSec,plan.aRate?.rA??1,t-p.stop)));
  }
  const pattern=[[0,1,2,3],[0,.75,1.5,3],[0,.5,1.5,2.5]][variant];
  const taps=[],edge=Math.round(.012*sr);
  for(const q of pattern){
    const k=Math.floor(q);
    if(k>=grid.length||q!==k&&k+1>=grid.length)break;
    const at=q===k?grid[k]:Math.round(grid[k]+(grid[k+1]-grid[k])*(q-k));
    if(at<0||at<(taps.at(-1)?.end??0))continue;
    const length=Math.min(seed.L.length,Math.round(.45*step*sr),gap+pre-at-edge);
    if(length<.075*sr)break;
    const hz=[1500,1050,760,520][taps.length],gain=[.43,.30,.20,.12][taps.length];
    taps.push({at,end:at+length,hz,gain});
  }
  if(taps.length<2)return null;
  const n=taps.at(-1).end,guard=Math.round(.025*sr);
  // Inclure la jonction des deux tampons dans les contrôles de crête et
  // de clics. Garder les originaux intacts en cas de refus ou d'annulation.
  const dry=[],wet=[];
  for(let c=0;c<2;c++){
    const x=new Float32Array(n+guard*2),y=new Float32Array(x.length);
    x.set(channel(prefix,c).subarray(prefix.length-gap-guard,Math.min(prefix.length,prefix.length-gap+n+guard)));
    if(n+guard>gap)x.set(channel(buffer,c).subarray(0,n+guard-gap),guard+gap);
    for(const {at,end,hz,gain} of taps){
      const size=end-at,voice=zpf((c?seed.R:seed.L).subarray(0,size),'lowpass',hz,sr);
      for(let j=0;j<size;j++){
        const fade=Math.min(1,j/(.002*sr),(size-1-j)/edge);
        y[guard+at+j]=voice[j]*gain*fade*fade*(3-2*fade);
      }
    }
    dry.push(x);wet.push(y);
  }
  const clicks=clickRate(...dry,sr);
  for(const gain of [1,.64,.4]){
    const sum=dry.map((x,c)=>x.map((v,i)=>v+gain*wet[c][i]));
    const peak=estimatedTruePeak(...sum);
    if(peak>PEAK_CEILING||clickRate(...sum,sr)>clicks+.6)continue;
    const prefixN=Math.min(gap,n);
    for(let c=0;c<2;c++)channel(prefix,c).set(sum[c].subarray(guard,guard+prefixN),prefix.length-gap);
    const sound=sum.map(x=>x.slice(guard+prefixN,guard+n));
    return {sound,peak,taps:taps.map(t=>({start:(t.at-gap)/sr,end:(t.end-gap)/sr,hz:t.hz}))};
  }
  return null;
}

export async function buildVocalLead(ctx,worker,A,B,p,gain,voice,mix){
  const sr=ctx.sampleRate,stop=Math.round(p.stop*sr);
  const offset=phaseOffset(A,{...p,maxEnd:p.stop},sr);
  const start=Math.round(p.start*sr)+offset,end=Math.round(p.end*sr)+offset;
  if(!voice?.L?.length||voice.L.length!==voice.R?.length||A.sampleRate!==sr||
     start<0||stop>A.length||stop<end||end<=start)return null;
  const sendEcho=!!(mix?.buffer&&mix.plan?.preSec>0);
  const T=(stop-start)/sr,bpm=B.analysis?.grid?.beatBPM;
  const render=async(L,R,times,words,through)=>{
    const vL=voice.L.slice(),vR=voice.R.slice();
    const response=!!p.response&&times.length>=9;
    const r=await worker.call({op:'scratchOut',returnToA:true,sendEcho:sendEcho&&!through,sr,times,L,R,vL,vR,words,
      response,bBeat:bpm>0?60/bpm:undefined,percussive:p.percussive,variant:p.variant},[L.buffer,R.buffer,vL.buffer,vR.buffer]);
    const length=Math.round(times.at(-1)*sr);
    if(!r.rendered||!r.events?.some(e=>e.kind==='scratch')||r.L?.length!==length||r.R?.length!==length||
       r.events.some(e=>e.source!=='B'||e.stem!=='vocals'||!(e.start>=0&&e.start<e.end&&e.end<=times.at(-1))))return null;
    return r;
  };
  let r,echo;
  if(p.ramp&&sendEcho){
    const {plan,buffer}=mix,pre=Math.round(plan.preSec*sr),prefix=stop-start,total=prefix+pre;
    const {grid,marks}=p.ramp;
    // Un seul rendu continu. A est déjà normalisé et étiré après la jonction.
    // Les paroles sont exprimées en secondes source, sans correction de phase.
    const sample=t=>t<p.stop?Math.round(t*sr)-start:
      prefix+Math.round(sr*leadElapsedAtSource(plan.preSec,plan.aRate?.rA??1,t-p.stop));
    const clock=grid.map((t,i)=>(i===grid.length-1?total:sample(t+offset/sr))/sr);
    if(buffer.sampleRate===sr&&buffer.numberOfChannels===2&&pre<buffer.length&&total<=22*sr&&
       clock[0]===0&&clock.every((t,i)=>!i||t-clock[i-1]>=.16&&t-clock[i-1]<=1.6)){
      const joint=c=>{
        const x=new Float32Array(total);
        x.set(excerpt(A,c,start,stop,gain));
        x.set(channel(buffer,c).subarray(0,pre),prefix);
        return x;
      };
      const words=marks.map(([a,b])=>[Math.max(0,sample(a))/sr,sample(b)/sr]).filter(([a,b])=>b>a);
      const take=await render(joint(0),joint(1),clock,words,true);
      if(take?.response&&take.events[0].start<T&&take.events.some(e=>e.end>T)){
        const peak=estimatedTruePeak(take.L,take.R);
        if(peak<=PEAK_CEILING+1e-6&&take.L.at(-1)===channel(buffer,0)[pre-1]&&take.R.at(-1)===channel(buffer,1)[pre-1]){
          r=take;
          // La publication est différée jusqu'à la validation de la session.
          // Le WAV et la lecture ne prennent chacun qu'une seule copie de la rampe.
          const sound=[r.L.slice(prefix),r.R.slice(prefix)];
          const taps=r.events.filter(e=>e.end>T).map(e=>({...e,start:e.start-T,end:e.end-T}));
          echo={sound,taps,peak,response:true};
        }
      }
    }
  }
  const times=p.beats.map(t=>(Math.round(t*sr)+offset-start)/sr);
  if(!r){
    const words=p.words?.map(([a,b])=>[a-offset/sr,b-offset/sr]);
    r=await render(excerpt(A,0,start,end,gain),excerpt(A,1,start,end,gain),times,words,false);
    if(!r)return null;
  }
  const buffer=ctx.createBuffer(2,stop-start,sr);
  for(let c=0;c<2;c++){
    const dst=channel(buffer,c);
    dst.set((c?r.R:r.L).subarray(0,dst.length));
    if(!echo&&stop>end)dst.set(excerpt(A,c,end,stop,gain),end-start);
  }
  const gestureStart=r.events[0].start,gestureEnd=echo?T:times.at(-1);
  if(sendEcho&&!echo)echo=echoReturn(buffer,mix,r.echo,p,offset,end,r.variant);
  const gm={v:2,recovery:true,integrated:true,localPerformance:true,placement:'before',
    w0:0,w1:T,T,beatT:times,beat:times.at(-1)/(times.length-1),autoStart:T,cuts:[],
    gestureStart,gestureEnd,displayStart:start/sr,displayEnd:stop/sr,
    gestureSourceStart:start/sr+gestureStart,gestureSourceEnd:start/sr+gestureEnd,
    stages:r.events.filter(e=>e.start<T).map(e=>({t0:e.start,t1:Math.min(T,e.end),src:{other:'A',drums:'A',bass:'A',vocals:0}})),
    donors:[{name:B.name,roles:['vocals']}],vocalLead:{events:r.events,variant:r.variant,offset:voice.offset,response:!!r.response}};
  return {kind:'integrated',gm,metrics:{events:r.events.length},buffer,gainApplied:true,
    start:start/sr,clipT0:0,audibleOffset:-T,endOffset:0,...(echo?{echo}:{})};
}
