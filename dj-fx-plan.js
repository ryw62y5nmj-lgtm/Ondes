// Choix déterministe d'un geste rythmique court sur le titre sortant.
// Les techniques de coupure et de sortie déjà spécialisées gardent leur rendu.
export const FX_MODES=['auto','off','gater','cut','roll','filter-up','filter-down','highpass-up','highpass-down','scratch','spinback','brake','double-drop'];
const busy=new Set(['loop','cut','brake','echo-out','reverb-out','stem-drop','vocal-over','foreshadow','crossfade']);
const hash=s=>{let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0};
// Les instants sont relatifs au début du recouvrement, dans l'horloge de sortie.
export function gestureBeatGrid(beatTimes,Lo,beatSec){
  const valid=Array.isArray(beatTimes)&&beatTimes.length>=3&&Math.abs(beatTimes[0])<.001&&beatTimes.every((v,i)=>Number.isFinite(v)&&(!i||v>beatTimes[i-1]));
  if(valid)return beatTimes.filter(v=>v<=Lo+.001);
  return Array.from({length:Math.floor(Lo/beatSec)+1},(_,i)=>i*beatSec);
}
export function planDjFx({mode='auto',intensity,technique,align,Lo,beatSec,beatTimes,effects=[],seed='',route}={}){
  if(mode==='off'||mode==='double-drop'||!align||!Number.isFinite(Lo)||Lo<=0||!Number.isFinite(beatSec)||beatSec<.05||busy.has(technique))return null;
  const grid=gestureBeatGrid(beatTimes,Lo,beatSec);
  if(route?.kind==='separate'||route?.kind==='release'||route?.kind==='free')return null;
  let type=mode;
  if(mode==='auto'){
    if(intensity==='discret'||intensity==='long')return null;
    const h=hash(seed+':'+technique);
    if(intensity==='dj')type=['gater','roll','scratch','brake','cut','spinback'][h%6];
    else if(intensity==='equilibre'&&h%4!==3){
      const candidates=['gater','cut','roll','scratch','spinback','brake'];
      const bass=effects.find(e=>e.type==='bass');
      const anchor=bass&&Number.isFinite(bass.start)&&Number.isFinite(bass.end)?(bass.start+bass.end)/2:Lo*.65;
      const available=grid.filter(t=>t<=Math.min(Lo-.08,anchor-.08)).length-2;
      const ranked=candidates.filter(t=>available>= (['scratch','spinback','brake'].includes(t)?1:2)).map(t=>{
        const variation=hash(seed+':'+technique+':'+t)/4294967295;
        return {t,score:variation};
      }).sort((a,b)=>b.score-a.score);
      if(!ranked.length)return null;
      type=ranked[0].t;
    }
    else return null;
  }
  if(!FX_MODES.includes(type)||type==='auto'||type==='off')return null;
  const bass=effects.find(e=>e.type==='bass');
  const anchor=bass&&Number.isFinite(bass.start)?(bass.start+bass.end)/2:Lo*.65;
  if(!Number.isFinite(anchor))return null;
  // Fin du geste avant l'échange des graves et retour au signal sec.
  const beats=['scratch','spinback','brake'].includes(type)?1:2;
  const endIndex=grid.findLastIndex(t=>t<=Math.min(Lo-.08,anchor-.08));
  if(endIndex-beats<1)return null;
  const end=grid[endIndex],start=grid[endIndex-beats],duration=end-start;
  // Le DSP des gestes utilise une période constante locale. Ne pas étendre
  // un geste à deux temps si la dérive au milieu devient perceptible.
  const localBeat=duration/beats;
  if(beats>1&&Math.abs(grid[endIndex-1]-start-localBeat)>.025)return null;
  const highpass=type==='highpass-up'||type==='highpass-down';
  return {type:highpass?type.replace('highpass','filter'):type,...(highpass?{mode:'highpass'}:{}),side:'A',start,duration,beat:localBeat,division:type==='scratch'?.5:.25,
    depth:type==='gater'?.8:1,duty:type==='cut'?.75:.55};
}

// Superposition des bandes hautes et médiums sur une relance commune.
// Les graves passent d'un titre à l'autre sur l'attaque pour limiter leur cumul.
export function doubleDropCurves(t,lo,bar){
  if(![t,lo,bar].every(Number.isFinite)||bar<=0||t<2*bar||lo-t<2*bar)return null;
  const p=(t,v,curve='lin')=>({t,v,curve}),x=Math.min(.015,bar/32);
  const aTop=[p(0,1),p(t+bar,1),p(lo,0,'cos')];
  const bTop=[p(0,0),p(t-2*bar,0),p(t-x,.18,'smooth'),p(t+x,1,'sin')];
  return [
    {target:'A.gain',points:[p(0,1),p(lo,1)]},
    {target:'B.gain',points:[p(0,1),p(lo,1)]},
    {target:'A.gLow',points:[p(0,1),p(t-x,1),p(t,0,'cos')]},
    {target:'B.gLow',points:[p(0,0),p(t,0),p(t+x,1,'sin')]},
    ...['gMid','gHigh'].flatMap(k=>[
      {target:'A.'+k,points:aTop.map(v=>({...v}))},
      {target:'B.'+k,points:bTop.map(v=>({...v}))}
    ])
  ];
}

export function planDjSequence(options={}){
 const first=planDjFx(options);if(!first)return [];
 if(options.mode!=='auto'||options.Lo<16||!['equilibre','dj'].includes(options.intensity))return [first];
 const candidates=['gater','roll','cut','scratch','spinback','brake'];
 const ranked=candidates.filter(t=>t!==first.type).map(t=>({t,score:hash(options.seed+':second:'+t)})).sort((a,b)=>b.score-a.score);
 const grid=gestureBeatGrid(options.beatTimes,options.Lo,options.beatSec);
 const boundary=grid.findLast(t=>t<first.start-1e-8);
 if(!Number.isFinite(boundary))return [first];
 for(const {t} of ranked){
   const next=planDjFx({...options,mode:t,effects:[{type:'bass',start:boundary+.08,end:boundary+.08}]});
   if(next&&next.start+next.duration<=boundary+1e-8)return [next,first];
 }
 return [first];
}
