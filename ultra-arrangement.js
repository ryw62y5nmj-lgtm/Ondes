// One complete four-bar cell per step. A always supplies the lead voice.
// A missing role means "retain A", never a gap in the arrangement.
import {planUltraGestures,ultraVariation} from './dj-fx-plan.js?v=2612312300';

export const ULTRA_STYLES=Object.freeze({
 rhythm:'Reconstruction rythmique',bass:'Fusion des basses',mashup:'Mashup instrumental',
 performance:'Performance DJ',drop:'Break & Drop',harmony:'Remix harmonique'
});
const styles=Object.keys(ULTRA_STYLES);
const mean=(rows,f,def=.5)=>{
 const values=rows.map(f).filter(Number.isFinite);
 return values.length?values.reduce((a,b)=>a+b)/values.length:def;
};
export function chooseUltraStyle(blocks,banks,{style,recent=[],ratings={},trackKey=''}={}){
 const harmonic=banks.some(b=>!b.rhythmOnly),duo=banks.length>1;
 const possible=styles.filter(s=> (harmonic||['rhythm','performance','drop'].includes(s)) &&
  (s!=='mashup'||duo) && (s!=='drop'||blocks.length>=4));
 if(possible.includes(style))return style;
 const harmony=mean(blocks,b=>b.metrics?.harmony),energy=mean(blocks,b=>b.metrics?.intensity??b.metrics?.energy);
 const score={rhythm:harmonic?.35:1.2,bass:.58+energy*.32,mashup:1+harmony*.25,
  performance:.26+energy*.52,drop:.44+Math.min(.4,blocks.length*.04),harmony:.46+harmony*.48};
 // Spread equally suitable first choices across records, even with no
 // history yet. The same record and preferences always yield the same pick.
 const seed=[trackKey,blocks[0]?.out[16],...banks.map(b=>b.key)].join('|');
 if(style==='auto'&&harmonic){
  score.mashup=.72+harmony*.28;
  score.rhythm=.45+(1-energy)*.42;
  score.performance=.39+energy*.69;
  score.drop=.46+energy*.32+Math.min(.2,blocks.length*.02);
 }
 const weight=s=>{
  const votes=Number.isFinite(ratings[s])?Math.tanh(ratings[s]/3):0;
  const age=recent.slice(-4).reverse().indexOf(s);
  const variation=style==='auto'?.58*(ultraVariation(s+'|'+seed)-.5):0;
  return score[s]+variation+.42*votes-(age===-1?0:[2,1.05,.65,.3][age]);
 };
 return possible.sort((a,b)=>weight(b)-weight(a))[0];
}

function sceneAt(i,n,style,pause){
 if(i===0)return 'intro';
 if(i===n-1)return 'retour';

 if(n>=4&&i===pause)return 'respiration';
 if(i===pause+1&&n>=4)return 'relance';
 return i<n*.42?'montee':'temps-fort';
}
// d = beat from the primary bank. b/m = bass / pitched instruments.
// An optional second bank supplies the tonal parts together. This avoids
// combining two unrelated chord progressions even when both match A.
const parts={
 //                       intro, build, peak, breath, drop, return
 rhythm:                  ['d','d','db','d','d','d'],
 bass:                    ['d','db','db','d','db','d'],
 mashup:                  ['d','db','dbm','dm','dbm','d'],
 performance:             ['d','dm','db','d','dbm','d'],
 drop:                    ['d','dm','dbm','d','db','d'],
 harmony:                 ['dm','dm','dbm','dm','dm','d']
};
const stages=['intro','montee','temps-fort','respiration','relance','retour'];
export function scoreArrangement(blocks,banks,prefs){
 const style=chooseUltraStyle(blocks,banks,prefs);
 // Prefer a natural trough before a rebound. On a flat energy curve,
 // rotate the breath instead of repeating the same final three cells.
 const n=blocks.length,history=prefs?.memory||[];
 const age=history.length?1+Math.floor(ultraVariation(history.flat().join(','))*Math.max(1,n-4)):0;
 let pause=style==='drop'?Math.min(n-3,Math.max(1,Math.floor(n*.55))):n-3;
 if(n>=6){
  const first=Math.max(1,Math.floor(n*.36));
  const candidates=blocks.map((b,i)=>({i,level:b.metrics?.intensity??.5}));
  const value=({i,level})=>candidates[i+1].level-level+(i===pause?.08:0)
   -(age&&i===pause?.09:0)-Math.abs(i-(n-3-age%Math.max(1,n-2-first)))*.002;
  pause=candidates.slice(first,n-2).sort((a,b)=>value(b)-value(a))[0].i;
 }
 // Keep the entry/return intact. Prefer a measured break and the first
 // bar of the next refrain over the generic intensity-based pause.
 const hook=b=>b.section==='chorus'||b.section==='drop';
 let strongest=0;
 for(let i=1;i<=n-3;i++){
  const b=blocks[i],next=blocks[i+1];
  if(hook(b))continue;
  const weight=(b.section==='break'?2:0)+(next.sectionStart&&hook(next)?3:0);
  if(weight>strongest){strongest=weight;pause=i}
 }
 for(const [i,b] of blocks.entries()){
  b.scene=sceneAt(i,n,style,pause);
  if(i>0&&i<n-1){
   if(b.section==='break')b.scene='respiration';
   if(hook(b))b.scene=b.sectionStart?'relance':'temps-fort';
  }
  const mask=parts[style][stages.indexOf(b.scene)];
  b.roles=['drums'];
  if(b.rhythmOnly)continue;
  if(mask.includes('b')&&b.section!=='break')b.roles.push('bass');
  // Keep the recognizable hook on A, even in a gap between vocal lines.
  if(mask.includes('m')&&!hook(b))b.roles.push('other');
  const alt=banks.find(d=>d.key!==b.donor&&!d.rhythmOnly&&d.blocks[i]&&!d.blocks[i].rhythmOnly);
  if(!alt||b.roles.length===1)continue;
  const c=alt.blocks[i];
  // bankOptions checked the alternate against this exact interval in A.
  if(style==='mashup'||style==='bass'||b.scene==='relance'||(style==='harmony'&&i%3===1)){
   b.layer={donor:alt.key,variant:c.variant,warpSource:c.warpSource,warpOut:c.warpOut};
  }
 }
 return style;
}
export function ultraCues(plan,history=[]){
 const blocks=plan.blocks.filter(b=>b.roles.length);
 if(!blocks.length)return [];
 const safeOnly=plan.provisionalMeter;
 // Leave at least one full four-bar cell between structural performances.
 // On unclassified material retain the existing duration-based density.
 const sectionAware=plan.version>=5&&blocks.some(b=>b.landings?.some(l=>l.section));
 const durationBudget=safeOnly?2:Math.min(6,Math.max(1,Math.round(plan.T/(plan.style==='performance'?12:16))));
 const target=sectionAware?Math.min(durationBudget,Math.ceil(blocks.length/2)):durationBudget;
 return planUltraGestures({blocks,history,seed:[plan.performance?.trackKey,...plan.donors.map(d=>d.key),plan.style].join('|'),
  ...plan.performance,performanceVersion:plan.version||4,safeOnly,target,expressive:true,style:plan.style});
}
