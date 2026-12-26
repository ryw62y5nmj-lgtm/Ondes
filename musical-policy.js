// Les indices d'activité décrivent le mix stéréo, jamais une identification de chanteur.
const unit=x=>Number.isFinite(x)?Math.min(1,Math.max(0,x)):0;
// Plafond d'écart de tempo, réglable depuis l'interface. Infinity = sans limite.
let MAX_GAP=0.34;
export function setMaxGap(v){MAX_GAP=v==null||!Number.isFinite(v)||v<=0?Infinity:v}
export function getMaxGap(){return MAX_GAP}
function meanIn(a,key,start,count){
  if(!Number.isFinite(start)||start<0||!Number.isFinite(count)||count<=0)return null;
  const values=(a?.perBar?.[key]||[]).slice(start,start+Math.ceil(count)).filter(Number.isFinite).map(unit);
  return values.length?values.reduce((x,y)=>x+y,0)/values.length:null;
}
export function localEvidence(a,b,e,f,n,k){
  const activity=(track,start,len)=>meanIn(track,'activity',start,len);
  const x=activity(a,e,n),y=activity(b,f,n/k);
  const lx=meanIn(a,'lowActivity',e,n),ly=meanIn(b,'lowActivity',f,n/k);
  const strength=(s,i)=>unit(s?.perBar?.phraseStrength?.[i]);
  const phrase=unit(.35*strength(a,e)+.35*strength(a,e+n)+.3*strength(b,f));
  const density=x==null||y==null?null:Math.min(x,y);
  const bass=lx==null||ly==null?null:Math.min(lx,ly);
  const continuity=x==null||y==null?0.5:1-Math.abs(x-y);
  return {phrase,density,bass,bonus:.15*phrase+.06*(continuity-.5)-.08*(density??0)-.05*(bass??0)};
}
export function musicalRoute(a,b,tm,H){
  const grids=[a?.grid||{},b?.grid||{}],conf=Math.min(...grids.map(g=>unit(g.confidence)));
  const unknown=grids.some(g=>g.tempoStatus==='unknown'||!Number.isFinite(g.beatBPM)||g.beatBPM<=0);
  const variable=grids.some(g=>g.tempoStatus==='variable'||g.stabilityCV>.02);
  const uncertain=grids.some(g=>g.tempoStatus==='uncertain');
  const usableLocal=grids.every(g=>{const d=g.downbeats||[];if(d.length<5||!Number.isFinite(d[0])||d[0]<0)return false;const spans=d.slice(1).map((t,i)=>t-d[i]);return spans.every(v=>Number.isFinite(v)&&v>0);});
  const recover=usableLocal&&!unknown;
  const fragile=!Number.isFinite(conf)||conf<.55||variable&&conf<.68||tm?.mode==='echo';
  const ratio=1+(tm?.gap??0),gap=Number.isFinite(ratio)&&ratio>0?Math.max(ratio,1/ratio)-1:Infinity;
  // Seule une grille réellement inutilisable bloque. Un tempo inconnu se
  // contente d'un raccord court et vérifié.
  if(!usableLocal)
    return {kind:'blocked',reason:'Grille rythmique insuffisante : aucun mélange non synchronisé',maxBars:0};
  // Une pulsation fragile n'annule pas une dissonance déjà identifiée.
  // Garder les filtres dédiés à la séparation harmonique ET la récupération locale.
  if(H?.tier==='clash')
    return {kind:'separate',reason:'Tonalités éloignées, relais percussif / filtré',maxBars:8,...(unknown||fragile?{recovery:true}:{})};
  if(unknown)
    return {kind:'guarded',reason:'Tempo incertain : raccord court, calage vérifié',maxBars:8,recovery:true};
  if(recover&&fragile)
    return {kind:'guarded',reason:'Pulsation fragile : tentative de raccord local vérifiée',maxBars:16,recovery:true};
  // Au-delà du plafond réglé, on raccourcit et on vérifie, mais on n'arrête rien.
  if(MAX_GAP!==Infinity&&gap>MAX_GAP)
    return {kind:'guarded',reason:'Écart de tempo au-delà du plafond réglé : raccord court et vérifié',maxBars:8};
  if(variable||uncertain||conf<.75||gap>.14)
    return {kind:'guarded',reason:variable?'Tempo variable, calage local contrôlé':'Calage prudent sur un passage court',maxBars:16};
  return {kind:'natural',reason:'Pulsations compatibles, passage progressif des graves',maxBars:32};
}
export function enhancementPolicy(route,tech,align,evidence,rate){
  // Le raccord tient jusqu'au plafond réglé, dans un sens comme dans l'autre.
  const valid=Array.isArray(rate)&&rate.length>0&&rate.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&p[1]>0);
  const worst=valid?Math.max(...rate.map(([,r])=>Math.max(r,1/r))):Infinity;
  const capped=valid&&worst>1+MAX_GAP;
  const stable=['natural','guarded','separate'].includes(route?.kind)&&!!align&&valid&&!capped;
  const grandMix=stable&&tech!=='loop';
  const separate=!!align&&valid&&route?.kind==='separate'&&Number.isFinite(evidence?.density)&&evidence.density>.55;
  const reason=grandMix?'Annonce possible sur le préambule du titre suivant':
    capped?'Écart de tempo au-delà du plafond réglé : transition simple conservée':
    !stable?'Le raccord simple préserve le calage et le timbre':
    'La technique garde le rythme du titre sortant';
  return {grandMix,separate,reason};
}
