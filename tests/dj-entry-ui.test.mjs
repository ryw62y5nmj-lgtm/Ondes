import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {displayClock,entryStage} from '../appearance.js';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
const combo={family:'combo',start:1,loopStart:3,end:5};
test('Horloge du lecteur · le passage cuts → boucle respecte le temps audio du rendu',t=>{
 const nodes={'view-lecture':{dataset:{}},skinClock:{},seek:{valueAsNumber:0,max:10,style:{getPropertyValue(){},setProperty(){}}}};
 const document={documentElement:{dataset:{skin:'studio'}},getElementById:id=>nodes[id]};
 const old=globalThis.document;
 t.after(()=>{globalThis.document=old});
 globalThis.document=document;
 let stamp=0;
 t.mock.method(performance,'now',()=>stamp+=100);
 const show=(now,more={})=>{
   displayClock({playing:true,now,current:{},next:{},sc:{kind:'mix',tClip:10,plan:{djEntry:combo}},format:String,...more});
   return [nodes['view-lecture'].dataset.entry,nodes.skinClock.textContent];
 };
 assert.equal(show(10.9)[0],'');
 assert.deepEqual(show(11),['cuts','AutoMix · Cuts A/B']);
 assert.deepEqual(show(13),['loop','AutoMix · Boucle resserrée']);
 assert.equal(show(15)[0],'');
 const gm={gm:{djEntry:combo,w0:90},sourceTime:now=>90+(now-10)*1.25,audibleStart:10,tG1:24};
 assert.deepEqual(show(12.5,{gm}),['loop','GrandMix · Boucle resserrée']);
 assert.equal(show(12.5,{gm,playing:false})[0],'');
 assert.equal(show(12.5,{gm,ultra:{t0:9,t1:15}})[0],'');
 assert.equal(show(13,{current:null})[0],'');
 assert.equal(entryStage(null,2),'');
 assert.equal(entryStage({...combo,family:'cuts'},4),'cuts');
 assert.equal(entryStage({...combo,family:'loop'},1),'loop');
});
function player(initial){
 let data=initial;
 const context=vm.createContext({ls:(key,x)=>x===undefined?data:data=x,renderGm(){},P:{startedAt:10},rememberGrandMixPlacement(){}});
 vm.runInContext(section('const diversityKey=', 'const S={')+
   'const S={recentEntries:previousMix.entries,recentTechniques:[],recentProfiles:[],recentGesturePairs:[]};'+
   section('const GMS={','const gmTrackKey=')+section('function finishRestoredGrandMix(', 'function restoreGrandMix(')+
   'this.state=S;this.gm=GMS',context);
 return context;
}
test('La mémoire locale garde huit gestes joués sans conserver de nom de titre',()=>{
 const x=player('{"entries":["cuts","bidon",9,"combo"]}');
 assert.equal(x.state.recentEntries.join(','),'cuts,combo');
 for(let i=0;i<9;i++)x.rememberEntry({family:i%2?'cuts':'loop',variant:i%3,name:'titre privé'});
 x.saveDiversity();
 assert.equal(x.loadDiversity().entries.join(','),'cuts,loop,cuts,loop,cuts,loop,cuts,loop');
 assert.equal(x.loadDiversity().entryVariant,2);
 assert.equal(player('invalide').state.recentEntries.length,0);
});
test('Un raccord GrandMix restauré, remplacé ou sauté ne double pas le compte',()=>{
 for(const kind of ['local','integrated','joined']){
   const x=player('{}'),prepared={kind,gm:{djEntry:combo,w0:0}};
   const slot={sourceTime:t=>t-10};
   x.finishRestoredGrandMix(slot,prepared);
   assert.equal(x.state.recentEntries.length,0);
   for(let i=0;i<2;i++){
     x.gm.sched=slot;
     x.finishRestoredGrandMix(slot,prepared);
   }
   assert.equal(x.loadDiversity().entries.join(','),'combo');
   x.gm.sched=slot;x.P.startedAt=16;
   x.finishRestoredGrandMix(slot,{...prepared,counted:false});
   assert.equal(x.loadDiversity().entries.join(','),'combo');
 }
});
