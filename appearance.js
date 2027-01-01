import {scratchLabel} from './scratch-transition.js?v=2701010001';
import {createPaper4d} from './paper4d.js?v=2612272311';

// Appearance is independent of audio permissions. Only the original optional
// texture experiment keeps its administrator-only preference.
export function createAppearance({root,panel,toggle,read,write,nightButton,themeColor}){
  const texture=createPaper4d({root,panel,toggle,read:(k)=>read(k)??'1',write});
  const palettes={studio:['#f7e6d1','#141f1d']};
  let uid=null,skin='studio',dark=false,admin=false;
  function paint(){
    root.dataset.skin=skin;
    root.dataset.tone=dark?'night':'day';
    root.classList.toggle('paper4d',skin==='studio'&&(!admin||toggle.checked));
    root.classList.toggle('paper4d-night',dark&&skin==='studio');
    panel.hidden=!admin||skin!=='studio';
    nightButton.hidden=nightButton.disabled=!uid;
    nightButton.setAttribute('aria-pressed',String(dark));
    if(themeColor)themeColor.content=palettes[skin][Number(dark)];
  }
  toggle.addEventListener('change',paint);
  const seek=root.ownerDocument.getElementById('seek');
  seek.addEventListener('input',()=>paintProgress(seek));

  nightButton.addEventListener('click',()=>{
    if(!uid)return;
    dark=!dark;write('paper4d-night-'+uid,dark?'1':'0');paint();
  });
  function sync(account){
    const owner=account.active&&account.uid||null;
    admin=!!owner&&account.isAdmin&&!account.asClient;
    if(uid!==owner){
      uid=owner;
      skin='studio';
      dark=!!uid&&read('paper4d-night-'+uid)==='1';
    }
    texture.sync(account);paint();
  }
  paint();
  return {sync};
}

// Reflect the actual playback clock and levels. No new timers or audio nodes.
const el=id=>document.getElementById(id);
function label(id,value){const node=el(id);if(node&&node.textContent!==value)node.textContent=value}
export function displayDecks(current,next,key){
  label('tapeTitle',current?.name||'Ondes');
  label('keyA',current?.analysis?.key?.camelot||'');
  label('keyB',next?.analysis?.key?.camelot||'');
  label('currentKey',current?key:'');
  el('view-lecture').classList.toggle('no-track',!current);
}
// Use the range's actual value for keyboard, touch and playback. Only the
// thumb track is invalidated, with no extra timer or layout measurement.
function paintProgress(seek){
  const progress=(100 * seek.valueAsNumber / (Number(seek.max)||1)).toFixed(1)+'%';
  if(seek.style.getPropertyValue('--played')!==progress)seek.style.setProperty('--played',progress);
}
// Use the playback clock, including tempo changes on the joined GrandMix clip.
// A combined entrance changes label on its actual loop boundary.
export function entryStage(entry,time){
  if(!entry||!(time>=entry.start&&time<entry.end))return '';
  if(entry.family==='drumSwap')return 'drumSwap';
  if(entry.family==='loop'||(entry.family==='combo'&&time>=entry.loopStart))return 'loop';
  return entry.family==='cuts'||entry.family==='combo'?'cuts':'';
}
// Les gestes sont exprimés dans le temps du clip. Comparer les bornes sur
// l’horloge audio évite de décaler d’une image un départ à la fraction de seconde.
function scratchClock(sc,now,playing,t,format){
  const {tClip,plan}=sc;
  const mode=t(plan.relay?'Relais vocal':'Cuts · Boucle · Scratch');
  if(now<tClip)return [t('{mode} dans {time}',{mode,time:format(Math.ceil(tClip-now))}),''];
  if(now>=tClip+plan.Lo)return [t('Entrée directe'),''];
  if(playing&&plan.relay&&now>=tClip+plan.relay.cut[0]&&now<tClip+plan.relay.cut[1])return [t('Coupure'),'cuts'];
  const fx=playing&&plan.effects?.find(e=>now>=tClip+e.start&&now<tClip+e.end);
  if(fx){
    if(fx.stem==='vocals')return [t(scratchLabel(fx))+' · '+t('Voix')+' B',fx.kind==='cut'?'cuts':fx.kind];
    const cue=fx.source==='A'||fx.source==='B'?' · '+fx.source:'';
    if(fx.kind==='cut')return [t('Cut')+cue,'cuts'];
    if(fx.kind==='loop')return [t('Boucle resserrée')+cue,'loop'];
    if(fx.kind==='scratch')return [t('Scratch')+cue,'scratch'];
  }
  return [plan.beats===16?t('Sortie sur 16 temps'):plan.beats===4?t('Sortie sur 4 temps'):plan.beats===8?t('Sortie sur 8 temps'):mode,''];
}
let lastFrame=-1;
export function displayClock({now,active,current,next,pos,bPos,va,vb,gm,ultra,sc,playing,format}){
  if(el('view-lecture').hidden)return;
  const stamp=performance.now();
  const scratch=sc?.kind==='mix'&&sc.plan?.scratch===true&&Number.isFinite(sc.tClip);
  // Certaines reprises de la boucle durent moins de 85 ms.
  if(lastFrame>0&&stamp-lastFrame<85&&!(scratch&&now>=sc.tClip))return;
  lastFrame=stamp;
  paintProgress(el('seek'));
  const t=globalThis.OndesLanguage?.text??((x,params)=>params?x.replace(/\{(\w+)\}/g,(_,k)=>params[k]):x);
  let caption='',stage='';
  if(current&&scratch){
    if(now<sc.tSwap)[caption,stage]=scratchClock(sc,now,playing,t,format);
    else caption=t('En lecture');
  }else if(current){
    const gmEnd=gm?.gm?.gestureEnd==null?gm?.tG1:gm.audibleStart+gm.gm.gestureEnd;
    const plan=ultra&&now<ultra.t1?['UltraMix',ultra.t0]:
      gm&&now<gmEnd?['GrandMix',gm.audibleStart+(gm.gm?.gestureStart??0)]:sc?.kind==='mix'?['AutoMix',sc.tClip]:null;
    if(plan&&Number.isFinite(plan[1])){
      const dt=plan[1]-now;
      const gesture=plan[0]==='UltraMix'&&dt<=0&&ultra.gestureLabelAt?.(-dt);
      const vocalFx=plan[0]==='GrandMix'&&playing&&gm.gm?.vocalLead?.events.find(e=>{
        const t=gm.sourceTime(now);return t>=e.start&&t<e.end;
      });
      if(vocalFx)stage=vocalFx.kind==='cut'?'cuts':vocalFx.kind;
      if(playing&&dt<=0){
        if(plan[0]==='AutoMix')stage=entryStage(sc.plan?.djEntry,-dt);
        if(plan[0]==='GrandMix'&&gm.gm?.djEntry)stage=entryStage(gm.gm.djEntry,gm.sourceTime(now)-gm.gm.w0);
      }
      const remix=playing&&plan[0]==='GrandMix'&&gm.gm?.remix;
      const position=remix?gm.sourceTime(now)-gm.gm.w0:-1;
      const activeRemix=remix&&position>=remix.start&&position<remix.end;
      if(activeRemix&&remix.roll&&position>=remix.roll[0]&&position<remix.roll.at(-1))stage='loop';
      if(activeRemix&&remix.switches&&position<remix.switches.at(-1))stage='cuts';
      const echo=playing&&plan[0]==='AutoMix'&&sc.plan?.vocalEcho;
      const tail=echo?.length&&now>=sc.tStart+echo[0].start&&now<sc.tStart+echo.at(-1).end;
      const action=(tail&&'Écho de sortie')||(vocalFx&&scratchLabel(vocalFx))||gesture||(activeRemix&&(gm.gm.localDrums?'Batterie estimée':remix.label))||(stage==='drumSwap'?'Batterie estimée':stage==='cuts'?'Cuts A/B':stage==='loop'?'Boucle resserrée':'');
      caption=action?plan[0]+' · '+t(action):dt>0?t('{mode} dans {time}',{mode:plan[0],time:format(Math.ceil(dt))}):t('{mode} en cours',{mode:plan[0]});
    }else caption=t(!next?'Fin de file':!active?'Lecture originale':playing?'Préparation…':'Prêt à mixer');
  }else caption=t('Bibliothèque vide');
  label('skinClock',caption);
  const view=el('view-lecture').dataset;
  if(view&&view.entry!==stage)view.entry=stage;
  if(document.documentElement.dataset.skin==='tape'){
    el('tapeDeck').classList.toggle('turning',playing);
    for(const [id,tr,p,g] of [['vuA',current,pos,va],['vuB',next,bPos,vb]]){
      const samples=tr?.peaks,n=samples?.length||0;
      const sample=n?samples[Math.min(n-1,Math.max(0,Math.floor(p*n/(tr.duration||1))))]:0;
      const level=playing&&sample>0?Math.min(1,Math.sqrt(Math.abs(sample))*g):0;
      el(id).style.setProperty('--needle',Math.round(level*82-41)+'deg');
    }
  }
}
