import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {grandMixAudioTime,grandMixSourceTime} from '../mix-clock.js';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const remix={id:'drumSwap',label:'Drum Swap',start:0,end:8};
function history(initial){
  let saved=initial;
  const x=vm.createContext({ls:(_k,value)=>value==null?saved:saved=value,renderGm(){},P:{startedAt:10}});
  vm.runInContext(section('const diversityKey=','const P={')+section('const GMS={','const gmTrackKey=')+
    section('function finishRestoredGrandMix(', 'function scheduleJoinedRecovery(')+'this.GMS=GMS',x);
  return x;
}
test('GrandMix · seuls les identifiants des huit derniers remixes joués sont mémorisés',()=>{
  const x=history('{"remixes":["Titre.mp3","grooveSwap",true]}');
  assert.equal(x.GMS.recentRemixes.join(','),'grooveSwap');
  const prepared={kind:'joined',gm:{w0:10,remix}},slot={sourceTime:t=>t};
  const play=p=>{x.GMS.sched=slot;x.finishRestoredGrandMix(slot,p)};
  x.finishRestoredGrandMix(slot,prepared); // programmation remplacée
  x.P.preview=true;play(prepared);
  x.P.preview=false;x.P.startedAt=18;play(prepared); // geste sauté
  x.P.startedAt=10;play({kind:'integrated',gm:{w0:10,recovery:true,variant:'percussion'}});
  assert.equal(x.loadDiversity().remixes.join(','),'grooveSwap');
  play(prepared);play(prepared); // restauration après lecture
  assert.equal(x.loadDiversity().remixes.join(','),'grooveSwap,drumSwap');
  play({kind:'integrated',gm:{w0:10,recovery:true,localDrums:true,remix}});
  assert.equal(x.loadDiversity().remixes.join(','),'grooveSwap,drumSwap,drumSwap');
  const ids=['grooveSwap','beatJuggling','acapellaDrop','loopRoll','melodySwitch','fakeDrop','grooveSwap','drumSwap'];
  for(const id of ids)play({kind:'joined',gm:{w0:10,remix:{...remix,id}}});
  assert.deepEqual(Array.from(x.loadDiversity().remixes),ids);
  assert.equal(history('bad JSON').GMS.recentRemixes.length,0);
});

test('GrandMix · affichage des sources du rendu, des silences et des gestes locaux',()=>{
  const el=()=>({style:{setProperty(){}},append(...nodes){this.children=nodes},replaceChildren(){}});
  const nodes={gmPanel:el(),gmScene:el()};
  for(const r of ['vocals','other','drums','bass']){nodes['gmSrc_'+r]=el();nodes['gmBar_'+r]=el()}
  const gm={w0:10,w1:20,T:10,nb:4,remix,variant:'drums',donors:[{name:'B.wav'}],cuts:[],
    stages:[{t0:0,t1:10,src:{other:'A',drums:0,bass:'A'}}]};
  const gains={A:{drums:0,other:1,bass:0,vocals:1},D:[{drums:1,other:0,bass:0}]};
  const x=vm.createContext({$:id=>nodes[id],document:{createElement:el},GMS:{sched:{idx:0,gm,sourceTime:t=>t,tG1:20,clipT0:0}},
    FX_LABEL:{djEntry:()=> 'Cuts A/B'},S:{cur:0},STEM_COL:{},ctx:{currentTime:12},gmOn:()=>true,time:String,esc:String,gmScene:()=>'',gmGains:()=>gains,clamp:t=>t});
  vm.runInContext(section('const GM_COL=', 'function drawGmBand('),x);
  x.renderGm();
  assert.match(nodes.gmPanel.children[0].innerHTML,/GrandMix · Drum Swap/);
  assert.match(nodes.gmPanel.children.at(-1).innerHTML,/batterie/);
  assert.equal(nodes.gmSrc_drums.textContent,'B');
  assert.equal(nodes.gmSrc_vocals.textContent,'titre en cours');
  assert.equal(nodes.gmSrc_bass.textContent,'—');
  assert.equal(nodes.gmBar_bass.style.width,'0%');
  gains.A.drums=.3;gains.D[0].drums=.7;x.gmLive();
  assert.equal(nodes.gmSrc_drums.textContent,'mélange A/B');
  gm.recovery=true;gm.integrated=true;delete gm.remix;
  gm.localPerformance=true;gm.djEntry={family:'cuts',beatTimes:[0,.5,1,1.5,2]};x.renderGm(true);
  assert.match(nodes.gmPanel.children[0].innerHTML,/Cuts A\/B/);
  assert.match(nodes.gmPanel.children[0].innerHTML,/4 temps/);
  assert.match(nodes.gmPanel.children.at(-1).innerHTML,/Platine B/);
  assert.ok(!nodes.gmPanel.children.some(c=>c.className==='gm-rows'));
  delete gm.localPerformance;delete gm.djEntry;
  gm.localDrums=true;gm.remix={...remix,start:1,label:'Drum Swap · estimation locale'};gm.autoStart=8;
  x.renderGm(true);
  assert.match(nodes.gmPanel.children[0].innerHTML,/Drum Swap · estimation locale/);
  assert.match(nodes.gmPanel.children.at(-1).innerHTML,/batterie estimée localement/);
  assert.equal(nodes.gmSrc_drums.textContent,'B estimée');
  assert.equal(nodes.gmSrc_vocals.textContent,'titre en cours');
  x.ctx.currentTime=10;x.gmLive();assert.equal(nodes.gmSrc_drums.textContent,'titre en cours');
  x.ctx.currentTime=18;x.gmLive();assert.equal(nodes.gmSrc_drums.textContent,'AutoMix');
});

// Programmer le raccord comme dans le lecteur avec un ancien clip local dont
// la fin, marquée à 0,25, ne doit pas revenir dans le remplacement à 0,125.
async function upgrade({preview=false,integrated=true,passed=true,peak=.25,resume=12}={}){
  const sr=100;
  const buffer=(n,level=0)=>{
    const data=[0,1].map(()=>new Float32Array(n).fill(level));
    return {getChannelData:c=>data[c],copyToChannel:(x,c)=>data[c].set(x),numberOfChannels:2,length:n,sampleRate:sr};
  };
  const tracks=['A','B'].map(name=>({name,duration:180,status:'ok',analysis:{grid:{beatBPM:120}},buffer:buffer(sr*180)}));
  const plan={spectralSweep:true,grandMixIntegrated:integrated,exit:{time:100},entry:{time:10},Lo:10,T:20,
    djEntry:{family:'cuts'},effects:[{type:'djEntry'},{type:'bass'}],explanation:['Cuts A/B']};
  const old={plan,resume:12,buffer:buffer(sr*20,.25)},sc={kind:'mix',j:1,tStart:100,tClip:100,tSwap:120,plan};
  const P={gen:1,srcA:{},gateA:{},sched:sc,startPos:0,startedAt:0},S={cur:0,tracks,mix:{res:old},nextIdx:1};
  const reserve={tG0:85},GMS={gen:0,recentRemixes:['grooveSwap'],sched:null};
  if(preview){
    GMS.previewEntries=['drumSwap'];GMS.previewRemixes=['drumSwap'];
    reserve.gm={djEntry:{family:'cuts'}};
  }
  const calls=[],install=()=>{GMS.sched=reserve;return true};
  const gm={remix,w0:90,w1:110,nb:8,cuts:[],melodyRelease:{t:12,duration:6}};
  const gain=()=>({gain:{setValueAtTime(){},linearRampToValueAtTime(){},cancelScheduledValues(){}},connect(){}});
  const ctx={currentTime:1,createBuffer:(c,n)=>buffer(n),createGain:gain,createBufferSource:()=>({connect(){},start(){},stop(){}})};
  P.gateA=gain();
  const x=vm.createContext({S,P,GMS,ctx,gmOn:()=>true,cacheUid:()=> 'u',gmTrackKey:t=>t.name,grandMixGrid:t=>t,
    getBuffer:async()=>tracks[1].buffer,renderGm(){},prepLog(){},diagnostic(){},curPos:()=>1,
    joinedRecoveryPlacement:()=>({mode:'before'}),buildJoinedGrandMixRecovery:async o=>{calls.push(o.recentRemixes.join(','));return {ok:integrated}},scheduleJoinedRecovery:install,
    buildGrandMixRecovery:async()=>({ok:true}),scheduleGrandMixRecovery:install,cloudUrl:()=> 'mock',cloudQual:()=> 'haute',
    grandMixHandoffEnd:()=>110,gmEstimateSec:()=>1,melodyPreviewOn:()=>false,advancedSepFor:()=>()=>assert.fail(),
    loadChroma(){},saveChroma(){},gmRecordTiming(){},buildGrandMix:async o=>{
      calls.push(o.recentRemixes.join(','));
      return {ok:true,joined:true,gm,a0:89*sr,n:22*sr,L:new Float32Array(sr*22),R:new Float32Array(sr*22),metrics:{}};
    },
    buildTransition:async (ctx,w,a,b,p,o)=>{
      calls.push([p.djEntry,p.effects.length,p.grandMixIntegrated,o.lockClock]);
      return {buffer:buffer(sr*20,.125),resume,plan:{...p,verifier:{passed}}};
    },
    measureTrackPeak:async buf=>{calls.push(buf.getChannelData(1).at(-1));return peak},
    PEAK_CEILING:.9,grid:x=>x,scheduleMix(){P.sched={...sc,plan:S.mix.res.plan};return true},
    gmKill(){GMS.sched=null},masterIn:{},learningUid:()=>null,grandMixAudioTime,grandMixSourceTime,time:String,console});
  vm.runInContext(section('function retainGrandMix(', 'function finishRestoredGrandMix(')+
    section('function mixHistory(', 'function clearPreviewHistory(')+section('async function prepareGrandMix(', 'const GM_COL='),x);
  await x.prepareGrandMix('test',new AbortController().signal,{});
  assert.equal(plan.djEntry.family,'cuts');
  assert.equal(old.buffer.getChannelData(1).at(-1),.25);
  return {old,res:S.mix.res,reserve,slot:GMS.sched,calls};
}
test('GrandMix · le remix remplace la réserve entière sans cuts supplémentaires ni queue filtrée',async()=>{
  for(const integrated of [true,false]){
    const {calls,slot,res}=await upgrade({integrated});
    assert.deepEqual(calls,['grooveSwap','grooveSwap',[null,1,undefined,true],.125]);
    assert.equal(slot.gm.remix.id,'drumSwap');
    assert.equal(res.plan.grandMixJoined,true);
    assert.equal(res.grandMixPrepared.kind,'joined');
  }
});
test('GrandMix · si le contrôle final échoue le repli intact reste seul programmé',async()=>{
  for(const options of [{passed:false},{peak:.95},{resume:13}]){
    const {old,res,slot,reserve,calls}=await upgrade(options);
    assert.equal(res,old);assert.equal(slot,reserve);
    assert.equal(calls.filter(Array.isArray).length,1);
  }
});

test('GrandMix garde les cuts prêts si le seul remix avancé répète le dernier aperçu',async()=>{
  const {old,res,reserve,slot,calls}=await upgrade({preview:true});
  assert.equal(slot,reserve);
  assert.equal(old,res);
  assert.deepEqual(calls,['grooveSwap,drumSwap','grooveSwap,drumSwap']);
});
