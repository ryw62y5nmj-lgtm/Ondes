import test from 'node:test';
import assert from 'node:assert/strict';
import {detectDoubleDrop} from '../double-drop.js';

function track(drop, {duration = 2, count = 48} = {}) {
  return {
    grid:{downbeats:Array.from({length:count}, (_, i) => i * duration), pulsesPerBar:4, confidence:.9},
    sections:[{startBar:0}, {startBar:drop, boundaryStrength:.35, label:'unknown'}],
    perBar:{barLUFS:Array.from({length:count}, (_, i) => i < drop ? -21 : -13)}
  };
}
test('repère une relance commune soutenue', () => {
  const found = detectDoubleDrop(track(12), track(8, {duration:1.9}), {exitBar:4, entryBar:0, bars:12});
  assert.equal(found.barA, 12); assert.equal(found.barB, 8); assert.ok(found.score > .8);
});
test('gère les rapports de mesures demi et double tempo', () => {
  assert.deepEqual(Object.keys(detectDoubleDrop(track(12), track(4), {exitBar:4, entryBar:0, bars:12, tempoFactor:2})), ['barA','barB','score']);
  assert.equal(detectDoubleDrop(track(8), track(16), {exitBar:4, entryBar:8, bars:8, tempoFactor:.5}).barB, 16);
});
test('refuse une montée absente ou une frappe isolée', () => {
  const b = track(8); b.perBar.barLUFS.fill(-21); b.perBar.barLUFS[8] = -9;
  assert.equal(detectDoubleDrop(track(12), b, {exitBar:4, entryBar:0, bars:12}), null);
});
test('refuse les sections non alignées et hors recouvrement', () => {
  assert.equal(detectDoubleDrop(track(12), track(9), {exitBar:4, entryBar:0, bars:12}), null);
  assert.equal(detectDoubleDrop(track(12), track(8), {exitBar:4, entryBar:0, bars:6}), null);
});
test('refuse une grille incertaine, incompatible ou irrégulière', () => {
  const b = track(8), opt = {exitBar:4, entryBar:0, bars:12};
  b.grid.confidence = .2; assert.equal(detectDoubleDrop(track(12), b, opt), null);
  b.grid.confidence = .9; b.grid.pulsesPerBar = 3; assert.equal(detectDoubleDrop(track(12), b, opt), null);
  b.grid.pulsesPerBar = 4; b.grid.downbeats[3] += .8; assert.equal(detectDoubleDrop(track(12), b, opt), null);
});
test('rejette données manquantes et bord identifié comme outro', () => {
  const b = track(8); b.sections[1].label = 'outro?';
  assert.equal(detectDoubleDrop(track(12), b, {exitBar:4, entryBar:0, bars:12}), null);
  assert.equal(detectDoubleDrop({}, {}, {}), null);
  assert.equal(detectDoubleDrop(track(12), track(8), {exitBar:4, entryBar:0, bars:12, tempoFactor:0}), null);
});
