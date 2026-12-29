import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const app=read('app.js'),appearance=read('appearance.js');
function ui(){
  let stamp=0;
  const store=new Map([['ultra-remix-v2-owner',JSON.stringify({
    style:'performance',excluded:['roll'],moveVotes:[{type:'echo',value:1}]
  })]]);
  const nodes={
    seek:{valueAsNumber:0,style:{getPropertyValue(){},setProperty(){}}},
    ultraTarget:{dataset:{},options:[],get length(){return this.options.length},
      replaceChildren(...opts){this.options=opts;this.value=''},add(opt){this.options.push(opt)}}
  };
  const $=id=>nodes[id]??={};
  const s=vm.createContext({
    $,document:{getElementById:$,documentElement:{dataset:{skin:'studio'}}},
    Option:class{constructor(text,value){this.text=text;this.value=value}},
    performance:{now:()=>stamp+=100},status(){},learn:{enabled:true},
    cacheUid:()=> 'owner',ultraOn:()=>true,ultraAdmin:()=>true,
    ULTRA_STYLES:{performance:'Performance DJ'},
    ls:(key,value)=>value===undefined?store.get(key):store.set(key,value)
  });
  vm.runInContext(app.slice(app.indexOf("let ultraNote="),app.indexOf('function ultraParts(')),s);
  vm.runInContext(appearance.slice(appearance.indexOf('const el=id=>')).replaceAll('export function','function'),s);
  vm.runInContext(read('locales.js'),s);
  return s;
}

const variants=[
  ['vocal-chop','vocal-chop','Découpe vocale'],['double-drop',undefined,'Double drop'],
  ['scratch','baby','Baby scratch'],['scratch','chirp','Chirp scratch'],
  ['scratch','flare','Flare scratch'],['cut','accent-cut','Cut à contretemps'],
  ['juggle','chase','Beat chase'],['toneplay',undefined,'Réponse tonale'],['vocal-chop','word-echo','Rappel de mot'],
  ['cut','transformer','Cut transformer'],['echo','echo-out','Écho de sortie'],
  ['spinback','spinback','Spinback']
];

test('UltraMix V5 · chaque variante jouée possède un libellé traduit et une famille stable',()=>{
  const s=ui(),target=s.$('ultraTarget'),html=read('index.html');
  assert.match(html,/<strong>UltraMix V5<\/strong>/);
  const help=html.match(/id="ultraHelp"[^>]*>([^<]+)/)[1];
  assert.ok(s.OndesStrings.get(help).every(t=>t.includes('UltraMix V5')));
  for(const [type,technique,title] of variants){
    s.finishUltra({owner:'owner',plan:{style:'performance',gestures:[{type,technique}],donors:[]}});
    assert.equal(target.length,2);
    assert.equal(target.options[1].text,title);
    assert.equal(target.options[1].value,type);
    assert.equal(s.OndesStrings.get(title).length,8);
  }
  assert.equal(s.ultraFxLabel({type:'echo',technique:'chirp'}),'Écho');
});

test('UltraMix V5 · les votes et exclusions V3 survivent au changement de variante',()=>{
  const s=ui(),target=s.$('ultraTarget');
  const plan={style:'performance',donors:[],gestures:[
    {type:'scratch',technique:'baby'},{type:'vocal-chop'},{type:'double-drop'},
    {type:'cut',applied:false},{type:'unknown'}]};
  s.finishUltra({owner:'owner',plan});
  assert.deepEqual(target.options.map(o=>o.value),['','scratch','vocal-chop','double-drop']);
  target.value='scratch';s.rateUltra(-1);
  target.value='vocal-chop';s.rateUltra('never');
  target.value='double-drop';s.rateUltra(1);
  const prefs=s.ultraPrefs();
  assert.equal(prefs.style,'performance');
  assert.deepEqual([...prefs.excluded],['roll','vocal-chop']);
  assert.deepEqual({...prefs.moveRatings},{echo:1,scratch:-1,'double-drop':1});
  s.finishUltra({owner:'owner',plan:{...plan,local:true,pattern:'reponse'}});
  assert.deepEqual(target.options.map(o=>o.value),['']);
});

test('UltraMix V5 · l’horloge ne révèle le geste que pendant son écoute',()=>{
  const s=ui(),plan={gestures:[{type:'cut',technique:'transformer',start:2,end:3}]};
  const ultra={t0:10,t1:40,gestureLabelAt:t=>s.ultraFxAt(plan,t)};
  const caption=now=>{
    s.displayClock({now,ultra,current:{},format:String});
    return s.$('skinClock').textContent;
  };
  assert.doesNotMatch(caption(9),/transformer/);
  assert.doesNotMatch(caption(11.9),/transformer/);
  assert.equal(caption(12),'UltraMix · Cut transformer');
  assert.doesNotMatch(caption(13),/transformer/);
  plan.local=true;
  assert.doesNotMatch(caption(12),/transformer/);
});
