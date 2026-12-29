import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectMusicStructure,structureSectionAt,structureBoundary,STRUCTURE_VERSION} from '../music-structure.js';

// Synthetic independent feature fixtures. Distinct spectra and local rhythmic
// densities express structural relationships without reproducing any recording.
const kinds={
 intro:[-19,.27,.25,-1,[0,0,1,1]],
 verse:[-13,.64,.59,1,[1,.2,0,0]],
 chorus:[-10,.81,.72,2,[.1,1,0,0]],
 bridge:[-14,.80,.70,-1,[0,0,1,.2]],
 break:[-23,.15,.15,-1,[0,0,.1,1]],
 drop:[-8,.98,.98,3,[1,1,0,0]],
 outro:[-20,.25,.23,-1,[0,0,0,1]],
 flat:[-12,.75,.7,1,[1,1,1,1]],
};
function fixture(order){
 const perBar={barLUFS:[],activity:[],lowActivity:[],spectrum:[],phraseStrength:[]},sections=[],n=order.length*8;
 order.forEach((role,i)=>{const [lu,activity,low,repeatGroup,spectrum]=kinds[role];const b=i*8;
 sections.push({startBar:b,endBar:b+8,start:b*2,end:(b+8)*2,bars:8,lufs:lu,boundaryStrength:i===0?0:.45,repeatGroup,label:'unknown',roleConfidence:0});
 for(let j=0;j<8;j++){perBar.barLUFS.push(lu);perBar.activity.push(activity);perBar.lowActivity.push(low);perBar.spectrum.push(spectrum);perBar.phraseStrength.push(i>0&&j===0?.55:0)}
 });
 return {perBar,sections,grid:{downbeats:Array.from({length:n},(_,i)=>i*2),confidence:.94},durationSec:2*n};
}
const pop=['intro','verse','chorus','verse','chorus','bridge','chorus','outro'];
test('distingue intro, motifs contrastés récurrents, pont et outro avec confiance bornée',()=>{
 const a=fixture(pop),before=JSON.stringify(a),r=detectMusicStructure(a);
 assert.equal(JSON.stringify(a),before);
 assert.equal(r.version,STRUCTURE_VERSION);
 assert.deepEqual(r.sections.map(s=>s.label),pop);
 for(const s of r.sections){assert.ok(s.confidence>=.56&&s.confidence<=1);assert.ok(s.end>s.start);assert.ok(s.evidence.length>0)}
 assert.ok(r.confidence>=.56&&r.confidence<=1);
 assert.deepEqual(JSON.parse(JSON.stringify(r)),r);
 a.structure=r;
 assert.equal(structureSectionAt(a,8).label,'verse');assert.equal(structureSectionAt(a,15.999).label,'verse');assert.equal(structureSectionAt(a,64),null);
 assert.ok(structureBoundary(a,16)>.25);assert.equal(structureBoundary(a,17),0);
});
test('repère la réduction rythmique et le retour du grave d’un break vers un drop',()=>{
 const r=detectMusicStructure(fixture(['intro','drop','break','drop','outro']));
 assert.equal(r.sections[2].label,'break');assert.equal(r.sections[3].label,'drop');
 assert.ok(r.sections[2].confidence>=.62&&r.sections[3].confidence>=.62,JSON.stringify(r.sections));
});
test('ne suppose pas de couplet/refrain sur une boucle répétitive uniforme',()=>{
 const r=detectMusicStructure(fixture(Array(7).fill('flat')));
 assert.ok(r.sections.every(s=>s.label==='unknown'));assert.equal(r.confidence,0);
});
test('absence de grille, silence ou métadonnées historiques incomplètes: abstention',()=>{
 for(const input of [null,{}, {sections:[{}]}, {...fixture(pop),grid:{}}, {...fixture(pop),perBar:{barLUFS:[-12,-12,-12,-12]}}])
 assert.deepEqual(detectMusicStructure(input),{version:STRUCTURE_VERSION,confidence:0,sections:[]});
 const a=fixture(pop);a.perBar.barLUFS.fill(-120);assert.equal(detectMusicStructure(a).sections.length,0);
 assert.equal(structureSectionAt(a,8),null);assert.equal(structureBoundary(a,8),0);
});
test('rejette une version de structure inconnue, une frontière incertaine et les bars hors limites',()=>{
 const a=fixture(pop);a.structure={version:'old',sections:[{startBar:0,endBar:64,label:'chorus',confidence:1,boundaryStrength:1}]};
 assert.equal(structureBoundary(a,0),0);assert.equal(structureSectionAt(a,0),null);
 a.structure={version:STRUCTURE_VERSION,sections:[{startBar:0,endBar:64,label:'chorus',confidence:.2,boundaryStrength:1}]};
 assert.equal(structureBoundary(a,0),0);assert.equal(structureSectionAt(a,-1),null);
});

test('la confiance du quadrillage limite les classifications, y compris les motifs récurrents',()=>{
 const good=fixture(pop),bad=fixture(pop);bad.grid.confidence=.03;
 const hi=detectMusicStructure(good),lo=detectMusicStructure(bad);
 assert.ok(lo.confidence<hi.confidence*.6);assert.ok(lo.sections.every(s=>s.confidence<.65));
});
test('scinde une longue section DSP lorsque la frontière rythmique interne est indépendante',()=>{
 const a=fixture(['intro','drop','break','drop','outro']);
 const merged={...a.sections[1],endBar:32,end:64,bars:24,repeatGroup:-1};
 a.sections.splice(1,3,merged);
 const r=detectMusicStructure(a);
 assert.equal(r.sections.length,5);
 assert.equal(r.sections.find(s=>s.startBar===16).label,'break');
 assert.equal(r.sections.find(s=>s.startBar===24).label,'drop');
 assert.equal(a.sections.length,3);
});
