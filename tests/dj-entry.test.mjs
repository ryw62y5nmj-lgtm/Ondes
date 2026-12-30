import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseDjEntry,renderDjEntry,entryGrid} from '../dj-entry.js';

const sr=12000;
const grid=[0,.48,.99,1.46,1.95,2.4,2.86,3.35,3.84];
const plan=(p={})=>chooseDjEntry({aligned:true,beatTimes:grid,...p});
const entry=(family,variant=0)=>({family,variant,beatTimes:grid.slice(0,family==='combo'?9:5)});
const stereo=(f=()=>0)=>({
  L:Float32Array.from({length:sr*5},(_,i)=>f(i/sr,i,0)),
  R:Float32Array.from({length:sr*5},(_,i)=>f(i/sr,i,1))
});
const sample=t=>Math.round(t*sr);
const tone=(freq,amp=.2)=>t=>amp*Math.sin(2*Math.PI*freq*t);
function power(x,t,d=.1){
  const window=x.slice(sample(t),sample(t+d));
  return Math.sqrt(window.reduce((s,v)=>s+v*v,0)/window.length);
}

test('Entrées : fenêtres mesurées, repli si grille ou confiance insuffisante',()=>{
  assert.equal(plan({aligned:false}),null);
  assert.equal(plan({beatTimes:[0,.5,1,1.5]}),null);
  assert.equal(plan({beatTimes:[0,.5,.5,1,1.5]}),null);
  assert.equal(plan({beatTimes:[0,.5,1,2,2.5]}),null);
  assert.equal(plan({a:{grid:{tempoStatus:'unknown'}}}),null);
  assert.equal(plan({b:{grid:{confidence:.1}}}),null);
  assert.equal(plan({beatTimes:grid.slice(0,5),recentEntries:['loop']}).family,'cuts');
  assert.equal(plan({beatTimes:grid.slice(0,5),recentEntries:['cuts']}).family,'loop');
  assert.equal(plan({beatTimes:[...grid.slice(0,8),NaN]}).end,grid[4]);
});

test('Les deux modes tiennent compte de la paire, du rythme et des dernières entrées',()=>{
  for(const mode of ['auto','grand']){
    const history=[],patterns=new Set();
    for(let i=0;i<32;i++){
      const args={mode,recentEntries:history,seed:'a:b:'+i},p=plan(args);
      assert.deepEqual(p,plan(args));
      assert.notEqual(p.family,history.at(-1));
      assert.equal(p.start,0);
      assert.equal(p.end,p.family==='combo'?grid[8]:grid[4]);
      assert.equal(p.loopStart,p.family==='combo'?grid[4]:p.family==='loop'?0:null);
      history.push(p.family);patterns.add(p.variant);
    }
    assert.equal(new Set(history).size,3);
    assert.equal(patterns.size,3);
  }
  const track=(pace,label)=>({perBar:{activity:[pace],lowActivity:[pace]},structure:{
    version:'structure-v1',sections:[{label,startBar:0,endBar:1,confidence:.95}]
  }});
  for(let i=0;i<24;i++){
    const seed=String(i);
    assert.equal(plan({a:track(1),b:track(.1,'verse'),seed}).family,'cuts');
    assert.notEqual(plan({a:track(1),b:track(1,'drop'),seed}).family,'cuts');
  }
});

test('Cuts A/B : le grave reste sur A, les aigus viennent du vrai B puis cèdent la place à A',()=>{
  const bass=tone(55,.13),hi=tone(760),A=stereo(t=>bass(t)+hi(t)),B=stereo(tone(1500));
  const outA=stereo(()=>.04),outB=stereo(),before=structuredClone({A,B});
  assert.ok(renderDjEntry({entry:entry('cuts'),A,B,outA,outB,sr,gainA:.85,gainB:.91}));
  assert.deepEqual({A,B},before);
  for(const c of ['L','R']){
    assert.ok(power(outA[c],.15)>.11);
    assert.equal(power(outB[c],.15),0);
    for(const t of [grid[1]+.02,grid[2]+.02]){
      assert.ok(power(outB[c],t)>.09);
      for(let i=sample(t);i<sample(t+.08);i++)assert.ok(Math.abs(outA[c][i]-.85*bass(i/sr))<.003);
    }
    assert.ok(power(outA[c],.77)>.11);
    assert.equal(power(outB[c],.77),0);
    assert.equal(outA[c][0],Math.fround(.04));
    assert.equal(outA[c][sample(grid[4])-1],Math.fround(.04));
    assert.equal(power(outB[c],grid[4]),0);
  }
});

test('GrandMix : même prise aux intervalles 1, ½ et ¼ de temps sur grille non uniforme, sans recaler la sortie',()=>{
  const a=stereo(()=>.1),b=stereo((t,i,c)=>(c?-1:1)*(.18+.05*Math.sin(271*t)));
  const mix=stereo(()=>-.08),offsetS=.2,saved=structuredClone(mix);
  assert.ok(renderDjEntry({entry:entry('combo'),a,b,mix,sr,offsetS}));
  const at=t=>sample(t+offsetS);
  // Réponse A, B, A dès la première mesure.
  assert.equal(mix.L[at(.35)],a.L[at(.35)]);
  assert.ok(mix.L[at(.6)]>0&&mix.R[at(.6)]===-mix.L[at(.6)]);
  assert.equal(mix.L[at(.81)],a.L[at(.81)]);
  const q=[grid[4],grid[5],grid[6],(grid[6]+grid[7])/2,grid[7]+.5*(grid[8]-grid[7]),grid[7]+.75*(grid[8]-grid[7])];
  for(const c of ['L','R']){
    const y=mix[c];
    // Comparer la forme, indépendamment du gain local compensé.
    for(const t of q.slice(1)){
      for(let i=120;i<600;i++){
        const src=y[at(q[0])+i]/y[at(q[0])+120],actual=y[at(t)+i]/y[at(t)+120];
        assert.ok(Math.abs(src-actual)<1e-5);
      }
    }
    for(let i=1;i<y.length;i++)assert.ok(Math.abs(y[i]-y[i-1])<.01);
    assert.deepEqual(y.slice(0,at(0)+1),saved[c].slice(0,at(0)+1));
    assert.deepEqual(y.slice(at(grid[8])-1),saved[c].slice(at(grid[8])-1));
  }
});

test('Frappes courtes : un donneur parcellaire ne coupe pas le fond sonore entre les attaques',()=>{
  const a=stereo(()=>.12),b=stereo(t=>t>=grid[1]&&t<grid[1]+.1?-.13:0);
  for(const family of ['cuts','loop','combo'])for(let variant=0;variant<3;variant++){
    const mix=stereo(()=>.12);
    assert.ok(renderDjEntry({entry:entry(family,variant),a,b,mix,sr}));
    assert.ok(power(mix.L,0,grid[4])>.1);
    assert.ok(mix.L.filter(v=>v<-.05).length>sr*.13);
    assert.ok(mix.L.every(Number.isFinite));
  }
  // Un cut décalé peut commencer sur un silence suivi d'une nouvelle
  // attaque. Dans ce cas B reprend le coup présent sur la grille.
  const b2=stereo(t=>t%.5<.1?.2:0);
  for(let variant=0;variant<3;variant++){
    const mix=stereo(()=>.12),beats=[0,.5,1,1.5,2];
    assert.ok(renderDjEntry({entry:{family:'cuts',variant,beatTimes:beats},a,b:b2,mix,sr}));
    let hole=0;
    for(const v of mix.L){hole=v<.01?hole+1:0;assert.ok(hole<.015*sr)}
  }
});

test('Aucune écriture partielle si le rendu est impossible',()=>{
  const a=stereo(tone(610)),b=stereo(tone(720)),mix=stereo(()=>.123),saved=structuredClone(mix);
  const bad=structuredClone(b);bad.L[sample(1.2)]=NaN;
  for(const patch of [{b:stereo()},{a:stereo()},{b:bad},{offsetS:2},{offsetS:-.01},{sr:0},{gainA:NaN},{entry:null}]){
    assert.equal(renderDjEntry({entry:entry('combo'),a,b,mix,sr,...patch}),false);
    assert.deepEqual(mix,saved);
  }
});

test('Demi-tempo : préférer les 8 pulsations réellement mesurées à 70 BPM sur une grille à 35',()=>{
  const beats=[.04,1.76,3.47,5.18,6.88],pulses=[.04,.89,1.76,2.60,3.47,4.32,5.18,6.03,6.88];
  const grid={beatBPM:35,pulseBPM:70,pulsesPerBar:8,beats,pulses};
  assert.equal(entryGrid(grid),pulses);
  for(const patch of [{pulses:null},{pulsesPerBar:4},{beatBPM:70},{pulseBPM:63},{pulses:pulses.slice(0,4)}])
    assert.equal(entryGrid({...grid,...patch}),beats);
});

test('Tonalités éloignées : uniquement des réponses brèves et aiguës sur une pulsation fiable',()=>{
  const a={id:'a',grid:{confidence:.9,tempoStatus:'stable'}};
  const b={id:'b',grid:{confidence:.76,tempoStatus:'uncertain',beatBPM:35,pulseBPM:70,pulsesPerBar:8,
    pulses:[.04,.89,1.76,2.60,3.47],stabilityCV:.004,hitRate:.95}};
  const args={a,b,distantKey:true};
  const p=plan(args),p2=plan({...args,recentEntries:['cuts']});
  assert.equal(p.family,'cuts');
  assert.equal(p2.family,'cuts');
  assert.notEqual(p2.variant,p.variant);
  const recentEntries=Array(8).fill('cuts'),variants=[];
  for(let i=0;i<9;i++){
    const next=plan({...args,recentEntries,recentEntryVariant:variants.at(-1)});
    assert.notEqual(next.variant,variants.at(-1));
    variants.push(next.variant);
  }
  assert.equal(new Set(variants).size,3);
  for(const bad of [{confidence:.74},{hitRate:.85},{tempoStatus:'variable'},{pulsesPerBar:4},{pulses:null}]){
    assert.equal(plan({...args,b:{...b,grid:{...b.grid,...bad}}}),null);
  }
  const hi=tone(1320),low=tone(190);
  const A=stereo(hi),B=stereo(t=>low(t)+hi(t)),outA=stereo(),outB=stereo();
  assert.ok(renderDjEntry({entry:p,A,B,outA,outB,sr}));
  assert.ok(outB.L.filter(x=>Math.abs(x)>.01).length>.2*sr);
  assert.ok(outB.L.filter(x=>x!==0).length<.33*sr);
  let leak=0;
  outB.L.forEach((v,i)=>{leak+=v*low(i/sr)});
  assert.ok(Math.abs(leak)/sr<1e-5);
});
