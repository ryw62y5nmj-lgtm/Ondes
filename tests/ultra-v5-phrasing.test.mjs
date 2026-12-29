import test from 'node:test';
import assert from 'node:assert/strict';
import {planUltraGestures,ULTRA_FX,ultraWindow,ultraPhrasePlacement} from '../dj-fx-plan.js';
import {ultraCues} from '../ultra-arrangement.js';

function block(index,label){
  return {
    out:Array.from({length:17},(_,beat)=>index*8+beat*.5),
    scene:'montee',donor:'B',roles:['drums','bass'],metrics:{intensity:.9},
    landings:Array.from({length:5},()=>({section:label,strength:.3}))
  };
}
const scratchOnly=ULTRA_FX.filter(id=>id!=='scratch');

test('V5 positions a scratch on the last beat before a confident chorus and protects the whole hook',()=>{
  const verse=block(0,'verse'),chorus=block(1,'chorus');
  verse.landings[4]={section:'chorus',sectionStart:true,strength:.85};
  const cues=ultraCues({version:5,T:16,blocks:[verse,chorus],donors:[{key:'B'}],style:'performance',performance:{excluded:scratchOnly}});
  assert.equal(cues.length,1);
  assert.equal(cues[0].performanceVersion,5);
  assert.equal(cues[0].phraseRole,'setup');
  assert.equal(cues[0].phraseAnchor,16);
  assert.equal(cues[0].start,7.5);
  assert.equal(cues[0].end,8);
  assert.deepEqual(ultraCues({version:5,T:8,blocks:[chorus],donors:[]}),[]);
});

test('V5 rejects edits that would straddle a protected downbeat and recognises the response window after a break starts',()=>{
  const cell=block(0,'verse');
  cell.landings[2]={section:'drop',sectionStart:true};
  assert.equal(ultraPhrasePlacement(cell,'false-drop',ultraWindow(cell,'false-drop',8)),null);
  cell.landings[2]={section:'break',sectionStart:true};
  assert.equal(ultraPhrasePlacement(cell,'cut',ultraWindow(cell,'cut',12)).phraseRole,'response');
});

test('V5 reserves a full cell between planned structural gestures and keeps legacy requests deterministic',()=>{
  const blocks=Array.from({length:8},(_,i)=>block(i,'verse'));
  const opts={blocks,seed:'set',target:6,expressive:true,style:'performance'};
  const cues=planUltraGestures({...opts,performanceVersion:5});
  const cells=cues.map(g=>Math.floor(g.start/8));
  assert.ok(cues.length>1&&cues.length<=4);
  assert.ok(cells.slice(1).every((i,n)=>i-cells[n]>=2));
  assert.ok(cues.every(g=>g.performanceVersion===5));
  const legacy=planUltraGestures({...opts,performanceVersion:4});
  assert.deepEqual(legacy,planUltraGestures(opts));
  assert.equal(legacy.length,6);
  assert.ok(legacy.every(g=>g.performanceVersion===undefined));
});
