import {test} from 'node:test';
import assert from 'node:assert/strict';
import {drumRelay} from '../grandmix.js';
test('melodic relay follows midrange rather than bass dominance',()=>{
 const plan={Lo:20,beatSec:.5,bands:true,dominanceProfile:1,automation:[
 {target:'B.gain',points:[{t:0,v:1},{t:20,v:1}]},
 {target:'B.gLow',points:[{t:0,v:0},{t:4,v:1}]},
 {target:'B.gMid',points:[{t:0,v:0},{t:10,v:0},{t:16,v:1}]},
 {target:'B.gHigh',points:[{t:0,v:0},{t:4,v:1}]}]};
 const drums=drumRelay(plan),melody=drumRelay(plan,'melody');
 assert.ok(drums&&melody&&melody.start>drums.start);
 assert.equal(melody.points.at(-1)[1],0);
 assert.ok(melody.points.every((p,i)=>!i||p[1]<=melody.points[i-1][1]));
});
