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

// Six véritables gestes DSP, sans filtres supplémentaires : le balayage EQ
// appartient au moteur de transition. Les paires ordonnées sont diversifiées.
export const RHYTHMIC_GESTURES=Object.freeze(['gater','cut','roll','scratch','spinback','brake']);
export const gesturePairKey=seq=>(seq||[]).map(g=>g.type).join('>');
export function requiredGestureSequence({align,Lo,beatSec,beatTimes,seed='',mode='auto',recentPairs=[],doubleDrop=null,sweepProfile=0,intensity='equilibre',harmonicClash=false}={}){
  if(!align||!Number.isFinite(Lo)||!(beatSec>.05))return [];
  const grid=gestureBeatGrid(beatTimes,Lo,beatSec);
  const recent=recentPairs.slice(-8),frequency=t=>recent.reduce((n,k)=>n+k.split('>').filter(x=>x===t).length,0);
  const texture=t=>['scratch','spinback','brake'].includes(t),last=recent.at(-1)?.split('>')||[];
  const pairs=[];
  for(const a of RHYTHMIC_GESTURES)for(const b of (doubleDrop?['double-drop']:RHYTHMIC_GESTURES)){
    if(a===b)continue;
    const k=a+'>'+b;
    const prefer=RHYTHMIC_GESTURES.includes(mode)&&a!==mode&&b!==mode?100:0;
    const reverse=b+'>'+a;
    const score=prefer+recent.filter(x=>x===k||x===reverse).length*12+(last.includes(a)?3:0)+(last.includes(b)?3:0)+(texture(a)&&texture(b)?2.5:0)+(frequency(a)+frequency(b))*.65+hash(seed+':'+k)/4294967295;
    pairs.push({a,b,score});
  }
  pairs.sort((a,b)=>a.score-b.score);
  // Deux espaces audibles sur A, espacés et en amont du transfert des graves.
  // Les temps exacts de la grille sont utilisés même sur un tempo variable.
  const gesture=(type,at,until)=>{
    const one=['scratch','spinback','brake'].includes(type),preferred=one?1:2;
    const candidates=grid.map((t,i)=>({t,i})).filter(({t,i})=>i>=1&&t>=Lo*.05&&t<until-.05).sort((a,b)=>Math.abs(a.t-at)-Math.abs(b.t-at));
    for(const {t,i} of candidates)for(const count of [...new Set([preferred,1])]){
      const end=grid[i+count];if(!Number.isFinite(end)||end>until-.02)continue;
      const duration=end-t,beat=duration/count;
      if(!(beat>.05)||count===2&&Math.abs(grid[i+1]-t-beat)>.025)continue;
      const nuance=intensity==='dj'?1:intensity==='discret'?.66:.84;
      const depth=(one?.52:type==='gater'?.64:.70)*nuance*(harmonicClash?.90:1);
      const division=type==='scratch'?.5:type==='roll'?(sweepProfile%2?.5:.25):(.25+(sweepProfile%2)*.25);
      return {type,side:'A',start:t,duration,beat,division,depth,duty:type==='cut'?.78:.62,fadeSec:.045,edgeSec:.008};
    }
    return null;
  };
  const boundary=doubleDrop?Math.min(doubleDrop.start,Lo*.60):Lo*.62;
  if(boundary<3*beatSec)return [];
  const arrangement=[[.12,.33],[.18,.43],[.09,.46],[.21,.39],[.12,.51],[.23,.48]][Math.abs(sweepProfile)%6]||[.16,.34];
  for(const {a,b} of pairs){
    const first=gesture(a,Math.min(Lo*arrangement[0],boundary*.37),boundary*.54);if(!first)continue;
    if(doubleDrop)return [first,{type:'double-drop',side:'AB',start:doubleDrop.start,duration:doubleDrop.duration,beat:beatSec}];
    const second=gesture(b,Lo*arrangement[1],boundary);
    if(second&&second.start>=first.start+first.duration+Math.min(beatSec,.30)-1e-8)return [first,second];
  }
  return [];
}

export function planDjSequence(options={}){
 if(options.required)return requiredGestureSequence(options);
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

// UltraMix uses only instrumental buses. Effects land on a measured
// downbeat; vocal phrasing is preserved because the vocal bus is never touched.
export function planUltraGestures({blocks=[],history=[],seed='',safeOnly=false,excluded=[],target=2,style=''}={}){
 const impacts=['cut','gater','roll','scratch','spinback','brake'],textures=['filter-up','filter-down','echo'];
 const candidates=safeOnly?textures:[...impacts,...textures];
 const used=new Set(excluded),last=history.at(-1),selected=[];
 // Spread the gestures across verified cells. The first cell can be
 // left exposed on long passages, so the new groove is heard on its own.
 const total=Math.min(blocks.length,safeOnly?2:8,Math.max(0,Math.floor(target)));
 const first=total===2?Math.floor((blocks.length-1)*.25):Number(blocks.length>total);
 const indices=Array.from({length:total},(_,i)=>total===1?blocks.length-1:
   first+Math.round(i*(blocks.length-1-first)/(total-1)));
 for(const [slot,index] of indices.entries()){
  const block=blocks[index],g=block?.out;if(!g||g.length<17)continue;
  const energy=block.metrics?.energy??.5;
  const group=slot===total-1||block.scene==='respiration'||(slot%2&&style!=='performance')?textures:impacts;
  const ordered=candidates.filter(t=>t!==last&&!used.has(t)&&(!['scratch','spinback','brake'].includes(t)||energy>=.55)).sort((a,b)=>{
   const rank=t=>history.filter(v=>v===t).length*2+hash(seed+':'+index+':'+t)/4294967295+(safeOnly||group.includes(t)?0:3);
   return rank(a)-rank(b);
  });
  const type=ordered[0];if(!type)continue;
  const end=g[12],count=['scratch','spinback','brake'].includes(type)?1:2,start=g[12-count],duration=end-start,beat=duration/count;
  if(count===2&&Math.abs(g[11]-start-beat)>.025)continue;
  const variant=hash(seed+':gesture:'+index+':'+type)%3;
  const division=type==='cut'?count:type==='roll'?(variant===0?.25:.5):type==='gater'?(variant===0?.5:.25):.5;
  const duty=type==='cut'?[.42,.5,.58][variant]:[.48,.58,.68][variant];
  const depth=energy<.5?.58:impacts.includes(type)?.86:.78;
  used.add(type);selected.push({type,start,duration,end,beat,division,depth,duty,fadeSec:.025,edgeSec:.008,side:'instrumental'});
 }
 return selected;
}
