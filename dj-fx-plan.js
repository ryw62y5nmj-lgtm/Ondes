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
export function requiredGestureSequence({align,Lo,beatSec,beatTimes,after=0,source,sourceTime=0,sourceRate=1,exitBar,mode='auto',recentPairs=[],doubleDrop=null,sweepProfile=0,intensity='equilibre',harmonicClash=false}={}){
  if(!align||!Number.isFinite(Lo)||!(beatSec>.05))return [];
  const grid=gestureBeatGrid(beatTimes,Lo,beatSec);
  const recent=recentPairs.slice(-8),frequency=t=>recent.reduce((n,k)=>n+k.split('>').filter(x=>x===t).length,0);
  const texture=t=>['scratch','spinback','brake'].includes(t),last=recent.at(-1)?.split('>')||[];
  // Un geste prépare le suivant. Privilégier une attaque rythmique
  // avant une réponse texturée, sans imposer de frein au milieu d'un couplet.
  const activity=source?.perBar?.activity?.[exitBar]??.55;
  const dense=activity>.68,soft=intensity==='discret'||activity<.4;
  const intent=(a,b)=>(texture(a)?1.6:0)+(texture(a)&&texture(b)?3:0)+
    (soft&&texture(b)?1:0)-(dense&&a==='cut'?.65:0)-
    (b===(harmonicClash?'cut':dense?'scratch':'roll')?.55:0);
  // Les niveaux analysés sont des fenêtres de 400 ms. Lire le centre du
  // temps dans la source A, en tenant compte de sa vitesse de lecture.
  const loud=source?.loudness,db=source?.grid?.downbeats||[];
  const levels=grid.map((t,i)=>{
    const middle=sourceTime+sourceRate*(t+(grid[i+1]??t+beatSec))/2;
    return loud?.momentary?.[Math.round((middle-.20)/loud.hopSec)];
  });
  const room=levels.map((level,i)=>{
    if(!Number.isFinite(level))return 0;
    const around=levels.slice(Math.max(0,i-3),i+4).filter(Number.isFinite).sort((a,b)=>a-b);
    const ref=around[around.length>>1];
    // Un creux audible convient, un silence n'offre rien à retravailler.
    if(level<Math.max(-55,ref-15))return -3;
    return Math.max(-1,Math.min(1,(ref-level)/5));
  });
  const downbeats=new Map();
  if(db.length){
    let j=Number.isInteger(exitBar)?exitBar:Math.max(0,db.findIndex(t=>t>=sourceTime-.02));
    for(let i=0;i<grid.length;i++){
      const t=sourceTime+sourceRate*grid[i];
      while(j<db.length&&db[j]<t-.02)j++;
      if(j<db.length&&Math.abs(db[j]-t)<=.02)downbeats.set(i,source.perBar?.phraseStrength?.[j]||0);
    }
  }
  const pairs=[];
  for(const a of RHYTHMIC_GESTURES)for(const b of (doubleDrop?['double-drop']:RHYTHMIC_GESTURES)){
    if(a===b)continue;
    const k=a+'>'+b;
    const prefer=RHYTHMIC_GESTURES.includes(mode)&&a!==mode&&b!==mode?100:0;
    const reverse=b+'>'+a;
    const score=prefer+recent.filter(x=>x===k||x===reverse).length*12+(last.includes(a)?3:0)+(last.includes(b)?3:0)+intent(a,b)+(frequency(a)+frequency(b))*.65;
    pairs.push({a,b,score});
  }
  pairs.sort((a,b)=>a.score-b.score);
  // Deux espaces audibles sur A, espacés et en amont du transfert des graves.
  // Les temps exacts de la grille sont utilisés même sur un tempo variable.
  const gesture=(type,at,until,first)=>{
    const one=texture(type),preferred=one?1:2;
    const earliest=first?first.start+first.duration+Math.min(beatSec,.30):Math.max(after,Lo*.05);
    let best=null,low=Infinity;
    for(let i=1;i<grid.length&&grid[i]<until;i++){
      const t=grid[i];if(t<earliest-1e-8)continue;
      for(let count=preferred;count>=1;count--){
        const end=grid[i+count];if(!Number.isFinite(end)||end>until-.02)continue;
        const duration=end-t,beat=duration/count;
        if(!(beat>.05)||count===2&&Math.abs(grid[i+1]-t-beat)>.025)continue;
        const space=count===1?room[i]:Math.min(room[i],room[i+1]);
        const landing=downbeats.get(i+count);
        const penalty=Math.abs(t-at)/beatSec*.22+(preferred-count)*.55-
          (landing==null?0:.85+1.3*landing)+(downbeats.has(i)?.85:0)-1.5*space;
        if(penalty>=low)continue;
        const nuance=intensity==='dj'?1:intensity==='discret'?.66:.84;
        const depth=(one?.52:type==='gater'?.64:.70)*nuance*(harmonicClash?.90:1)*(space<-.5?.73:1);
        const division=one||beat<.4||soft?.5:.25;
        best={type,side:'A',start:t,duration,beat,division,depth,duty:type==='cut'?.78:.62,fadeSec:.045,edgeSec:.008};
        low=penalty;
      }
    }
    return best;
  };
  const boundary=doubleDrop?Math.min(doubleDrop.start,Lo*.60):Lo*.62;
  if(boundary-after<3*beatSec)return [];
  const arrangement=[[.12,.33],[.18,.43],[.09,.46],[.21,.39],[.12,.51],[.23,.48]][Math.abs(sweepProfile)%6]||[.16,.34];
  for(const {a,b} of pairs){
    // Réserver la fin de la fenêtre pour le second geste, même après une entrée longue.
    const first=gesture(a,Math.min(Lo*arrangement[0],boundary*.37),after+(boundary-after)*.54);if(!first)continue;
    if(doubleDrop)return [first,{type:'double-drop',side:'AB',start:doubleDrop.start,duration:doubleDrop.duration,beat:beatSec}];
    const second=gesture(b,after?Math.max(Lo*arrangement[1],first.start+first.duration+beatSec):Lo*arrangement[1],boundary,first);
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

// UltraMix V4 uses separate windows for the lead-in, landing and response.
const impacts=['cut','gater','roll','scratch','spinback','brake'];
const textures=['filter-up','filter-down','echo'];
export const ultraVariation=key=>hash(key)/4294967296;
export const ULTRA_MOVES=['juggle','false-drop','double-drop','half-time','a-cappella','recall'];
export const ULTRA_FX=[...ULTRA_MOVES,...impacts,...textures,'vocal-chop','toneplay'];

export function ultraWindow(block,type,anchor){
 const n=type==='half-time'?8:type==='juggle'?4:['scratch','spinback','brake'].includes(type)?1:2;
 const steps=block.out,first=type==='false-drop'?anchor-1:anchor-n;
 const last=type==='false-drop'?anchor+2:type==='double-drop'?anchor+1:anchor;
 if(first<0||last>16||!(steps[last]>steps[first]))return null;
 const start=steps[first],end=steps[last],beat=(end-start)/(last-first);
 if(last-first===2&&!['cut','vocal-chop','echo'].includes(type)&&Math.abs(steps[first+1]-start-beat)>.025)return null;
 return {anchor,first,last,start,end,duration:end-start,beat};
}
export function ultraSignature(g){
 return [g.type,g.scene,g.anchor,g.response].join('|');
}
export function ultraAnchors(type,block){
 if(type==='half-time')return [12];
 if(type==='juggle')return [8,12];
 if(type==='false-drop'||type==='double-drop')return [4,8,12];
 // A clip boundary stays native. Only use it when the measured downbeat
 // really lands on that boundary, and another verified cell follows.
 return block?.allowExit?[4,8,12,16]:[4,8,12];
}
const protectedSections=new Set(['chorus','drop','intro','outro']);
const setupGestures=new Set(['scratch','cut','juggle','roll','echo','filter-up','filter-down','recall']);
const replyGestures=new Set(['scratch','cut','juggle','recall','echo','vocal-chop']);

// Only use labels derived on this master's verified grid. The release time
// belongs to the source recording, even when the previous cell ends off-grid.
export function ultraPhrasePlacement(block,type,span){
 const landings=block.landings||[];
 const firstBar=Math.floor(span.first/4),lastBar=Math.ceil(span.last/4);
 for(let bar=firstBar;bar<lastBar;bar++){
  if(protectedSections.has(landings[bar]?.section))return null;
 }
 const bar=span.anchor/4,landing=landings[bar];
 if(span.last===span.anchor&&landing?.sectionStart&&setupGestures.has(type)){
  return {phraseRole:'setup',phraseAnchor:span.anchor,section:landing.section};
 }
 const first=landings[firstBar];
 if(first?.sectionStart&&['break','bridge','verse'].includes(first.section)&&
    lastBar===firstBar+1&&replyGestures.has(type)){
  return {phraseRole:'response',phraseAnchor:span.anchor,section:first.section};
 }
 return {};
}
export function planUltraGestures({blocks=[],history=[],seed='',safeOnly=false,excluded=[],target=2,style='',expressive=false,moveRatings={},memory=[],performanceVersion=4}={}){
 const forbidden=new Set(excluded),last=history.at(-1),selected=[];
 const recent=memory.slice(-3).flat(),n=blocks.length;
 const sectionAware=performanceVersion>=5&&blocks.some(b=>b.landings?.some(l=>l.section));
 const total=Math.min(n,safeOnly?2:8,Math.max(0,Math.floor(target)));
 if(!total)return selected;
 const prefix=seed+'|'+history.join(',')+'|'+recent.join(',')+'|';
 const rand=k=>ultraVariation(prefix+k);
 // One highlight on a short passage, at most two on a full arrangement.
 // Reserve the first/last cells for entry and return when space permits.
 const peaks=expressive&&!safeOnly&&n>=3?Math.min(total,n>=6?2:1):0;
 // Choose which families to spotlight per performance, while still
 // allowing any remaining type when the listener excludes the others.
 const spotlight=type=>.78*(rand('family:'+type+'|v4')-.5);
 const candidates=(i,types)=>{
  const b=blocks[i],g=b.out;if(!g||g.length<17)return [];
  const energy=b.metrics?.intensity??b.metrics?.energy??.5;
  const response=blocks[i+1]?.scene||'native';
  const options=[];
  for(const type of types){
   if(forbidden.has(type)||type===last||selected.some(s=>s.type===type))continue;
   if(['scratch','spinback','brake','false-drop','juggle'].includes(type)&&energy<.55)continue;
   if(type==='juggle'&&(!b.layer||b.roles.length<2))continue;
   if(type==='recall'&&i<2)continue;
   if(['a-cappella','false-drop','double-drop'].includes(type)&&!b.roles?.includes('bass'))continue;
   if(style==='drop'&&b.scene==='respiration'&&ULTRA_MOVES.includes(type))continue;
   if(type==='vocal-chop'&&(!expressive||i===0||b.scene==='retour'))continue;
   if(['double-drop','false-drop'].includes(type)&&selected.some(s=>['double-drop','false-drop'].includes(s.type)))continue;
   if(type==='double-drop'&&b.scene==='respiration')continue;
   for(const anchor of ultraAnchors(type,{allowExit:i<n-1&&blocks[i+1]?.out[0]===g[16]})){
    const pos=ultraWindow(b,type,anchor);if(!pos)continue;
    const phrase=sectionAware?ultraPhrasePlacement(b,type,pos):{};
    if(!phrase)continue;
    const variant=hash(prefix+':gesture:'+i+':'+type+':'+anchor)%3;
    const division=type==='cut'?2:type==='roll'?(variant===0?.25:.5):type==='gater'?(variant===0?.5:.25):.5;
    const duty=type==='cut'?[.42,.5,.58][variant]:[.48,.58,.68][variant];
    const depth=energy<.5?.58:impacts.includes(type)?.86:.78;
    const cue={type,...pos,variant,scene:b.scene,response,division,depth,duty,fadeSec:.025,edgeSec:.008,side:'instrumental'};
    if(performanceVersion>=5)Object.assign(cue,{performanceVersion:5},phrase);
    const signature=ultraSignature(cue);
    if(recent.includes(signature))continue;
    const repeated=history.filter(t=>t===type).length+recent.filter(s=>s.startsWith(type+'|')).length;
    const familiar=selected.filter(g=>g.anchor===anchor).length;
    const vote=Math.tanh((Number(moveRatings[type])||0)/2);
    const contrast=type==='a-cappella'?1-energy:energy;
    // Make the cut set up the next phrase. Prefer a short fill and
    // release in the peak, a reply in the gaps and a clean return.
    const transition=anchor===16&&['relance','temps-fort','retour'].includes(response);
    const landing=b.landings?.[anchor/4];
    const boundary=(landing?.strength||0)*.62+Math.max(0,landing?.lift||0)*.45;
    const lift=!expressive?0:boundary+spotlight(type)+
     (type==='double-drop'&&['relance','temps-fort'].includes(b.scene)?.94:0)+
     (type==='false-drop'&&response==='relance'?.54:0)+
     (type==='juggle'?(style==='performance'?.96:.44):0)+
     (type==='vocal-chop'?(b.scene==='respiration'?.1:-.32):0)+
     (['cut','scratch'].includes(type)?.33:0)+
     (transition?.42:0)+(b.scene==='retour'?(type==='echo'?.16:-.32):0);
    // A real phrase takes precedence over seeded variations of a gesture.
    const phrasePreference=phrase.phraseRole==='setup'?2.4:phrase.phraseRole==='response'?1.8:0;
    options.push({i,cue,merit:phrasePreference+rand(i+':'+signature)+vote*1.6-repeated*.85-familiar*1.2+contrast*.45+lift});
   }
  }
  return options;
 };
 const chosen=new Set();
 const choose=opts=>{
  const best=opts.sort((a,b)=>b.merit-a.merit)[0];
  if(best){chosen.add(best.i);selected.push(best.cue)}
 };
 for(let k=0;k<peaks;k++){
  const options=[];
  for(let i=1;i<n-1;i++){
   if(chosen.has(i)||[...chosen].some(j=>Math.abs(j-i)<2))continue;
   options.push(...candidates(i,[...ULTRA_MOVES,'vocal-chop']));
  }
  choose(options);
 }
 const ordinary=total-selected.length;
 for(let slot=0;slot<ordinary;slot++){
  const wantTexture=safeOnly||slot===ordinary-1&&ordinary>1||slot%2&&style!=='performance';
  const group=wantTexture?textures:impacts;
  const center=ordinary===1?n-1:(slot+.5)*n/ordinary-.5;
  const options=[];
  for(let i=0;i<n;i++){
   if(chosen.has(i)||sectionAware&&[...chosen].some(j=>Math.abs(j-i)<2))continue;
   for(const o of candidates(i,safeOnly?textures:[...impacts,'vocal-chop',...textures])){
    const distance=selected.reduce((v,s)=>Math.min(v,Math.max(s.start-o.cue.end,o.cue.start-s.end)/o.cue.beat),Infinity);
    o.merit-=Math.abs(center-i)*.54+(group.includes(o.cue.type)?0:3)+Math.max(0,5-distance)*.6;
    options.push(o);
   }
  }
  choose(options);
 }
 return selected.sort((a,b)=>a.start-b.start);
}
