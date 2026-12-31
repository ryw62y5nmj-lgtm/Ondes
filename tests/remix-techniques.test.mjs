import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseRemix,remixProfile} from '../grandmix-remix.js';
import {gmOps,gmScene,gmGains,GM_VARIANTS,incomingStage} from '../grandmix.js';

const sr=8000,T=12,len=T*sr;
const beats=Array.from({length:17},(_,i)=>i/2);
const stereo=fn=>{
  const L=Float32Array.from({length:len},(_,i)=>fn(i/sr));
  return {L,R:L.map(x=>-.7*x)};
};
const A={vocals:stereo(()=>.01),drums:stereo(()=>.02),bass:stereo(()=>.04),other:stereo(()=>.08)};
const B={drums:stereo(t=>.047+.14*Math.exp(-70*(t%.5))+.0008*Math.floor(2*t)),
  bass:stereo(()=>.051),other:stereo(()=>.13)};
const input=stereo(()=>.15);
const profile=s=>remixProfile(s,t=>Math.round(t*sr),beats,sr);
const base={beats,until:8,a:profile(A),b:profile(B),vocal:true,harmony:.87,
  eligible:['drums','groove','hybrid','melody'],section:'verse'};
const ids=['drumSwap','grooveSwap','beatJuggling','acapellaDrop','loopRoll','melodySwitch','fakeDrop'];
const pick=(id,change={})=>chooseRemix({...base,history:ids.filter(x=>x!==id).reverse(),...change});
function render(id){
  const remix=pick(id);
  assert.equal(remix?.id,id);
  const W={T,beatT:beats,beat:.5,bar:2,nb:6};
  const gm={v:2,...W,...incomingStage(W,remix.variant,8),cuts:[],donors:[{}],variant:remix.variant,
    remix:{...remix,end:10},melodyRelease:{roles:GM_VARIANTS[remix.variant],t:8,duration:2,bar:2}};
  const r=gmOps.gmRender({sr,clipT0:0,i0:0,len,gm,oL:input.L,oR:input.R,A,D:[B],
    lev:{'0.drums':1,'0.bass':1,'0.other':1}});
  assert.equal(r.djEntry,null);
  assert.equal(gmScene(gm,3).includes(remix.label),true);
  assert.deepEqual(r.L.slice(10*sr),input.L.slice(10*sr));
  const check=(t,expected)=>{
    const i=Math.round(t*sr);
    assert.ok(Math.abs(r.L[i]-expected)<.00001,id+' '+t+' '+r.L[i]+' vs '+expected);
    assert.ok(Math.abs(r.R[i]+.7*expected)<.00001);
  };
  return {gm,r,check};
}
const drum=t=>B.drums.L[Math.round(sr*t)];
test('Sept techniques choisies sur les huit derniers gestes, priorité aux deux échanges',()=>{
  let history=[];
  for(let i=0;i<32;i++){
    const p=chooseRemix({...base,history});
    assert.notEqual(p.id,history.at(-1));
    history.push(p.id);
  }
  assert.deepEqual(history.slice(0,2),['drumSwap','grooveSwap']);
  assert.deepEqual(new Set(history),new Set(ids));
  assert.equal(chooseRemix({...base,entrySection:'drop'}).id,'grooveSwap');
  assert.equal(chooseRemix({...base,history:['fakeDrop',...history.slice(-8)]}).id,chooseRemix({...base,history}).id);
});
test('Exclure les gestes sans appui musical, avec conflit de calage ou sans espace',()=>{
  for(const id of ['melodySwitch','grooveSwap','fakeDrop'])
    assert.notEqual(pick(id,{eligible:['drums'],harmony:0}).id,id);
  for(const id of ['grooveSwap','fakeDrop'])
    assert.notEqual(pick(id,{b:profile({...B,bass:null})})?.id,id);
  assert.notEqual(pick('acapellaDrop',{vocal:false}).id,'acapellaDrop');
  assert.notEqual(pick('acapellaDrop',{downbeatLimit:1}).id,'acapellaDrop');
  assert.notEqual(pick('loopRoll',{b:profile({...B,drums:A.drums})}).id,'loopRoll');
  for(const id of ['acapellaDrop','loopRoll','beatJuggling','fakeDrop'])
    assert.notEqual(pick(id,{occupied:[[0,8]]}).id,id);
  assert.equal(chooseRemix({...base,until:1.75}),null);
  assert.equal(chooseRemix({...base,beats:[0,.5,.5,1.5,2]}),null);
  assert.equal(chooseRemix({...base,b:profile({})}),null);
});
test('Drum et Groove Swap retirent les instruments A concernés, Melody Switch garde le rythme A',()=>{
  render('drumSwap').check(.2,.13+drum(.2));
  render('grooveSwap').check(.2,.141+drum(.2));
  render('melodySwitch').check(.2,.2);
});
test('Beat Juggling et Fake Drop ramènent vraiment A avant le retour de B',()=>{
  const j=render('beatJuggling'),f=render('fakeDrop');
  for(const t of [.4,4.2,6.2])j.check(t,.13+drum(t));
  for(const t of [2.4,5.2])j.check(t,.15);
  for(const t of [.4,2.4])f.check(t,.191+drum(t));
  f.check(1.7,.15);
  for(const g of [j,f])for(let n=0;n<100;n++){
    const m=gmGains(g.gm,n/10);
    for(const role of ['drums','bass','other'])assert.ok(Math.abs(m.A[role]+m.D[0][role]-1)<1e-8);
  }
});
test('Acapella Drop laisse la voix seule, puis B prend la batterie dès le premier temps',()=>{
  const {check,gm}=render('acapellaDrop');
  check(1.2,.15);check(1.6,.01);check(1.98,.01);check(2,.13+drum(2));
  assert.equal(gmGains(gm,1.7).A.bass,0);assert.match(gmScene(gm,1.7),/voix seule/);
});
test('Loop Roll relit une même attaque sur des temps, demi-temps puis quarts sans décaler la sortie',()=>{
  const {check,gm}=render('loopRoll'),{roll,cue}=gm.remix;
  assert.deepEqual(roll.slice(1).map((t,i)=>t-roll[i]),[.5,.5,.25,.25,.125,.125,.125,.125]);
  for(const t of roll.slice(0,-1))check(t+.01,.13+drum(cue+.01));
  check(roll.at(-1),.13+drum(roll.at(-1)));
});
