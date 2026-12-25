// Choix déterministe d'un geste rythmique court sur le titre sortant.
// Les techniques de coupure et de sortie déjà spécialisées gardent leur rendu.
export const FX_MODES=['auto','off','gater','cut','roll','filter-up','filter-down','highpass-up','highpass-down','scratch','spinback','brake','double-drop'];
const busy=new Set(['loop','cut','brake','echo-out','reverb-out','stem-drop','vocal-over','foreshadow','crossfade']);
const hash=s=>{let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0};
export function planDjFx({mode='auto',intensity,technique,align,Lo,beatSec,effects=[],seed='',route}={}){
  if(mode==='off'||mode==='double-drop'||!align||!Number.isFinite(Lo)||!Number.isFinite(beatSec)||beatSec<=0||busy.has(technique))return null;
  if(route?.kind==='separate'||route?.kind==='release'||route?.kind==='free')return null;
  let type=mode;
  if(mode==='auto'){
    if(intensity==='discret'||intensity==='long')return null;
    const h=hash(seed+':'+technique);
    if(intensity==='dj')type=['gater','roll','scratch','filter-down','cut','spinback'][h%6];
    else if(intensity==='equilibre'&&h%4!==3){
      const candidates=['gater','cut','roll','filter-up','filter-down','highpass-up','highpass-down','scratch','spinback','brake'];
      const bass=effects.find(e=>e.type==='bass');
      const anchor=bass&&Number.isFinite(bass.start)&&Number.isFinite(bass.end)?(bass.start+bass.end)/2:Lo*.65;
      const available=Math.floor(Math.min(Lo-.08,anchor-.08)/beatSec)-1;
      const ranked=candidates.filter(t=>available>= (['scratch','spinback','brake'].includes(t)?1:2)).map(t=>{
        const variation=hash(seed+':'+technique+':'+t)/4294967295;
        const filter=/filter|highpass/.test(t);
        const existingFilter=effects.some(e=>/filter|pass/i.test(e.type));
        const fit=filter&&existingFilter?.85:1;
        return {t,score:variation*fit};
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
  const end=Math.floor(Math.min(Lo-.08,anchor-.08)/beatSec)*beatSec;
  const beats=['scratch','spinback','brake'].includes(type)?1:2;
  const duration=beats*beatSec,start=end-duration;
  if(start<beatSec||end<=start)return null;
  const highpass=type==='highpass-up'||type==='highpass-down';
  return {type:highpass?type.replace('highpass','filter'):type,...(highpass?{mode:'highpass'}:{}),side:'A',start,duration,beat:beatSec,division:type==='scratch'?.5:.25,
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
 const candidates=['filter-up','filter-down','highpass-up','highpass-down','gater','roll','cut','scratch','spinback','brake'];
 const filter=t=>/filter|highpass/.test(t);
 const ranked=candidates.filter(t=>filter(t)!==filter(first.type)).map(t=>({t,score:hash(options.seed+':second:'+t)})).sort((a,b)=>b.score-a.score);
 for(const {t} of ranked){const next=planDjFx({...options,mode:t,effects:[{type:'bass',start:first.start-options.beatSec,end:first.start-options.beatSec}]});if(next&&next.start+next.duration<=first.start-options.beatSec+1e-8)return [next,first];}
 return [first];
}
