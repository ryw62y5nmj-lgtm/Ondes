import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gmWindow,GM} from '../grandmix.js';
const beats=Array.from({length:600},(_,i)=>i*.5);
const a={grid:{beatBPM:120,beats,pulsesPerBar:4,downbeats:beats.filter((_,i)=>i%4===0),confidence:1},
 durationSec:300,audible:{start:0,end:300},sections:[{label:'verse',startBar:0,endBar:150}],perBar:{barLUFS:Array(150).fill(-14)}};
test('huit mesures au maximum par défaut, quatre en qualité privilégiée',()=>{
 assert.deepEqual(GM.bars,[8,4]);
 assert.equal(gmWindow(a,20,180).nb,8);
 assert.equal(gmWindow(a,20,180,null,0,null,4).nb,4);
 assert.equal(gmWindow(a,20,180,null,0,null,999).nb,8);
});
test('la réserve de calcul demeure obligatoire en mode court',()=>{
 assert.equal(gmWindow(a,100,115,()=>100,0,null,4).ok,false);
});
