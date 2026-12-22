import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prescreenTransitionCandidates,
  rankVerifiedTransitions,
  scoreVerifiedTransition
} from '../transition-quality.js';

function candidate({technique, total, alignMs = 8, harmony = 0.7, loudness = 1.8, peak = -1, reduction = -2, fallback = false}) {
  const plan = {
    technique,
    fallback,
    align: true,
    scores: {total},
    harmony: {known: true, score: harmony},
    verifier: {
      passed: true,
      align: {measured: true, afterMs: alignMs, firstHalfMs: alignMs, secondHalfMs: alignMs},
      loudness: {maxDevAfterLU: loudness},
      energyHole: {sec: 0.2},
      truePeakDb: peak,
      limiterMaxReductionDb: reduction
    }
  };
  return {plan, quality: scoreVerifiedTransition(plan), index: 0};
}

test('présélectionne des techniques distinctes selon le score musical bon marché', () => {
  const plans = [
    {technique: 'filtre', scores: {total: 0.6}},
    {technique: 'épure', scores: {total: 0.9}},
    {technique: 'filtre', scores: {total: 0.95}},
    {technique: 'EQ', scores: {total: 0.8}},
    {technique: 'repli', scores: {total: 1}, fallback: true}
  ];
  assert.deepEqual(prescreenTransitionCandidates(plans, 3).map(p => p.technique), ['filtre', 'épure', 'EQ']);
  assert.throws(() => prescreenTransitionCandidates(plans, 0), RangeError);
});

test('note les mesures disponibles, sans prétendre mesurer les voix absentes', () => {
  const q = scoreVerifiedTransition(candidate({technique: 'clean-blend', total: 0.7}).plan);
  assert.equal(q.coverage, 0.8);
  assert.equal(q.components.vocal, undefined);
  assert.ok(q.components.sync < 1);
  const withVocal = candidate({technique: 'vocal-over', total: 0.7}).plan;
  withVocal.verifier.vocalClarity = 0.9;
  assert.equal(scoreVerifiedTransition(withVocal).coverage, 1);
  assert.throws(() => scoreVerifiedTransition(withVocal, {sync: -1}), TypeError);
});

test('sélectionne le meilleur rendu vérifié et ne laisse pas un repli le supplanter', () => {
  const first = candidate({technique: 'filter-sweep', total: 0.95, alignMs: 8});
  const second = candidate({technique: 'clean-blend', total: 0.7, alignMs: 2, harmony: 0.9, loudness: 0.4, peak: -2, reduction: -0.5});
  const fallback = candidate({technique: 'crossfade', total: 1, alignMs: 0, fallback: true});
  assert.equal(rankVerifiedTransitions([first, second])[0], second);
  assert.equal(rankVerifiedTransitions([first, fallback])[0], first);
  assert.equal(rankVerifiedTransitions([fallback])[0], fallback);
  second.plan.verifier.passed = false;
  assert.equal(rankVerifiedTransitions([first, second])[0], first);
});

test('penalizes incomplete evidence without inventing vocal measurements', () => {
  const incomplete = candidate({technique: 'clean-blend', total: 0.7});
  const complete = candidate({technique: 'filter-sweep', total: 0.7});
  complete.plan.verifier.vocalClarity = incomplete.quality.score;
  complete.quality = scoreVerifiedTransition(complete.plan);
  assert.ok(incomplete.quality.adjustedScore < incomplete.quality.score);
  assert.equal(complete.quality.adjustedScore, complete.quality.score);
  assert.equal(rankVerifiedTransitions([incomplete, complete])[0], complete);
});
