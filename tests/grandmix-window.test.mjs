import test from 'node:test';
import assert from 'node:assert/strict';
import { joinedGrandMixWindow } from '../grandmix.js';

// Grille à 120 BPM, avec des débuts de mesure toutes les deux secondes.
function track() {
  const beats = Array.from({ length: 401 }, (_, i) => i * 0.5);
  const downbeats = beats.filter((_, i) => i % 4 === 0);
  return {
    durationSec: 200,
    audible: { start: 0, end: 200 },
    grid: { beatBPM: 120, beats, downbeats, pulsesPerBar: 4, confidence: 1 },
    sections: []
  };
}

// B commence à zéro à 99 s sur A : aucun préambule B utilisable.
function plan() {
  return { exit: { time: 99 }, entry: { time: 0 }, barSec: 2, bDelay: 0,
    aRate: { rA: 1 }, align: true };
}

test('le repli peut commencer après la première fraction de mesure de B', () => {
  const result = joinedGrandMixWindow(track(), track(), plan(), {
    earliest: 20, limit: 106.8, handoff: 105.5, estimateSec: () => 0
  });
  assert.equal(result.ok, true);
  assert.equal(result.overlapOnly, true);
  assert.ok(result.w0 > 99 + 0.25 * 2);
  assert.ok(105.5 - result.w0 >= 0.7 * 2);
});

test('le repli refuse un début trop proche du relais', () => {
  const result = joinedGrandMixWindow(track(), track(), plan(), {
    earliest: 20, limit: 104.8, handoff: 100.8, estimateSec: () => 0
  });
  assert.equal(result.ok, false);
});

test('le repli refuse un ancrage non aligné', () => {
  const result = joinedGrandMixWindow(track(), track(), { ...plan(), align: false }, {
    earliest: 20, limit: 106.8, handoff: 105.5, estimateSec: () => 0
  });
  assert.equal(result.ok, false);
});

test('le repli refuse une préparation trop tardive', () => {
  const result = joinedGrandMixWindow(track(), track(), plan(), {
    earliest: 100, limit: 106.8, handoff: 105.5, estimateSec: () => 10
  });
  assert.equal(result.ok, false);
});

test('le mode mélodie seule ne prend pas le repli de chevauchement', () => {
  const result = joinedGrandMixWindow(track(), track(), plan(), {
    earliest: 20, limit: 106.8, handoff: 105.5, estimateSec: () => 0, melodyOnly: true
  });
  assert.equal(result.ok, false);
});
