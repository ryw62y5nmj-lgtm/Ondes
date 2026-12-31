import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {displayClock} from '../appearance.js';

const effects=[
  {kind:'cut',source:'B',src:.1,start:.1,end:.3},
  {kind:'scratch',source:'A',src:.2,start:.3,end:.7},
  {kind:'loop',source:'B',src:.1,start:1.75,end:1.81},
  {kind:'scratch',source:'B',src:.5,start:1.81,end:2}
];
const sc={kind:'mix',tClip:10,tSwap:13,plan:{scratch:true,Lo:2,beats:4,effects}};
let stamp=0;
function clock(t){
  const nodes={'view-lecture':{dataset:{}},skinClock:{},seek:{valueAsNumber:0,max:10,style:{getPropertyValue(){},setProperty(){}}}};
  const old=globalThis.document,language=globalThis.OndesLanguage;
  t.after(()=>{globalThis.document=old;globalThis.OndesLanguage=language});
  globalThis.document={documentElement:{dataset:{skin:'studio'}},getElementById:id=>nodes[id]};
  t.mock.method(performance,'now',()=>stamp);
  return (now,more={},elapsed=100)=>{
    stamp+=elapsed;
    displayClock({playing:true,now,current:{},next:{},sc,format:n=>'0:0'+n,...more});
    return [nodes['view-lecture'].dataset.entry,nodes.skinClock.textContent];
  };
}
test('La sortie directe suit les prises du rendu, y compris les boucles de moins de 85 ms',t=>{
  const show=clock(t);
  assert.deepEqual(show(7.7),['','Cuts · Boucle · Scratch dans 0:03']);
  assert.deepEqual(show(10),['','Sortie sur 4 temps']);
  assert.deepEqual(show(10.1),['cuts','Cut · B']);
  assert.deepEqual(show(10.3),['scratch','Scratch · A']);
  assert.deepEqual(show(10.7),['','Sortie sur 4 temps']);
  assert.deepEqual(show(11.74),['','Sortie sur 4 temps']);
  assert.deepEqual(show(11.75,{},10),['loop','Boucle resserrée · B']);
  assert.deepEqual(show(11.81,{},60),['scratch','Scratch · B']);
  assert.deepEqual(show(12),['','Entrée directe']);
  assert.deepEqual(show(12.99),['','Entrée directe']);
  assert.deepEqual(show(13,{},10),['','En lecture']);
});
test('En pause et entre deux gestes, seule la durée de la sortie est annoncée',t=>{
  const show=clock(t),long={...sc,plan:{...sc.plan,beats:8}};
  assert.deepEqual(show(10.35,{playing:false,sc:long}),['','Sortie sur 8 temps']);
  assert.deepEqual(show(10.35,{sc:long}),['scratch','Scratch · A']);
  assert.deepEqual(show(10.85,{sc:long}),['','Sortie sur 8 temps']);
  assert.deepEqual(show(10.35,{sc:{...sc,plan:{}}}),['','AutoMix en cours']);
  assert.deepEqual(show(10.35,{current:null}),['','Bibliothèque vide']);
});
test('Les traductions de la sortie directe couvrent aussi le compte à rebours',t=>{
  const show=clock(t),ctx={};
  vm.runInNewContext(readFileSync(new URL('../locales.js',import.meta.url),'utf8'),ctx);
  for(const key of ['Cuts · Boucle · Scratch','Entrée directe','Sortie sur 4 temps','Sortie sur 8 temps',
      'Cuts, boucle resserrée et scratchs avant l’entrée directe du titre suivant.',
      'Ondes choisit entre un fondu et une sortie avec cuts, boucle et scratchs.']){
    assert.equal(ctx.OndesStrings.get(key)?.length,8,key);
  }
  globalThis.OndesLanguage={text:(key,args)=>ctx.OndesStrings.get(key)[0].replace(/\{(\w+)\}/g,(_,k)=>args[k])};
  assert.deepEqual(show(8),['','Cuts · Loop · Scratch in 0:02']);
  assert.deepEqual(show(11.77),['loop','Tightening loop · B']);
  assert.deepEqual(show(12.5),['','Direct start']);
});

test('Le rappel filtré reste indiqué au passage de GrandMix à AutoMix',t=>{
  const show=clock(t);
  const mix={kind:'mix',tStart:6,tClip:10,tSwap:13,plan:{vocalEcho:[{start:-.3,end:.1},{start:.4,end:.8}]}};
  assert.equal(show(6.5,{sc:mix})[1],'AutoMix · Écho de sortie');
  assert.ok(!show(7,{sc:mix})[1].includes('Écho'));
});
