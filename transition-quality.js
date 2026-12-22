export const QUALITY_WEIGHTS = Object.freeze({
  sync: 0.30,
  harmony: 0.20,
  vocal: 0.20,
  energy: 0.15,
  signal: 0.15
});

const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const finite = x => Number.isFinite(x);

export function prescreenTransitionCandidates(plans, limit = 2) {
  if (!Array.isArray(plans)) throw new TypeError('plans must be an array');
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');

  const ranked = plans.map((plan, index) => ({plan, index}))
    .filter(x => !x.plan.fallback)
    .sort((a, b) => (b.plan.scores?.total ?? 0) - (a.plan.scores?.total ?? 0) || a.index - b.index);
  const selected = [], techniques = new Set();
  for (const item of ranked) {
    if (selected.length >= limit) break;
    if (techniques.has(item.plan.technique)) continue;
    selected.push(item);
    techniques.add(item.plan.technique);
  }
  for (const item of ranked) {
    if (selected.length >= limit) break;
    if (!selected.includes(item)) selected.push(item);
  }
  return selected.map(x => x.plan);
}

export function scoreVerifiedTransition(plan, weights = QUALITY_WEIGHTS) {
  const entries = Object.entries(weights);
  if (!entries.length || entries.some(([, weight]) => !finite(weight) || weight < 0) ||
      entries.reduce((sum, [, weight]) => sum + weight, 0) <= 0) {
    throw new TypeError('weights must contain finite non-negative values with a positive total');
  }

  const v = plan?.verifier || {}, components = {};
  const add = (key, value) => {
    if (finite(value)) components[key] = clamp(value);
  };

  const align = v.align || {};
  if (plan?.align) {
    const offsets = [align.afterMs, align.firstHalfMs, align.secondHalfMs].filter(finite);
    add('sync', align.measured && offsets.length
      ? 1 - Math.max(...offsets.map(Math.abs)) / 10
      : 0);
  } else {
    add('sync', plan?.tempo?.mode === 'echo' ? 0.55 : 0.35);
  }

  if (plan?.harmony?.known === false) add('harmony', 0.5);
  else add('harmony', plan?.harmony?.score);

  add('vocal', v.vocalClarity);

  const loudness = v.loudness || {}, hole = v.energyHole || {};
  if (finite(loudness.maxDevAfterLU) && finite(hole.sec)) {
    const limitLU = plan.stemsUsed ? 3 : 2;
    add('energy', 0.65 * (1 - loudness.maxDevAfterLU / limitLU) +
      0.35 * (1 - hole.sec / 2));
  }

  const peak = v.truePeakDb, reduction = v.limiterMaxReductionDb;
  if (finite(peak) && finite(reduction)) {
    add('signal', 0.7 * (1 - Math.max(0, peak + 1)) +
      0.3 * (1 - Math.max(0, -reduction) / 8));
  }

  const coverage = entries.reduce((sum, [key, weight]) =>
    sum + (finite(components[key]) ? weight : 0), 0);
  const score = coverage
    ? entries.reduce((sum, [key, weight]) => sum + weight * (components[key] ?? 0), 0) / coverage
    : 0;
  const confidence = coverage / entries.reduce((sum, [, weight]) => sum + weight, 0);
  // Shrink incomplete evidence toward zero rather than rewarding missing measurements.
  const adjustedScore = score * (0.75 + 0.25 * confidence);
  return {score: +score.toFixed(4), adjustedScore: +adjustedScore.toFixed(4), coverage: +coverage.toFixed(4), components};
}

export function rankVerifiedTransitions(candidates) {
  const passed = candidates.filter(x => x.plan?.verifier?.passed === true);
  const eligible = passed.some(x => !x.plan.fallback)
    ? passed.filter(x => !x.plan.fallback)
    : passed.filter(x => x.plan.fallback).slice(0, 1);
  return eligible.sort((a, b) =>
    (b.quality.adjustedScore ?? b.quality.score) - (a.quality.adjustedScore ?? a.quality.score) ||
    (b.plan.scores?.total ?? 0) - (a.plan.scores?.total ?? 0) ||
    a.index - b.index);
}

// Comparer le même passage avec les mêmes seuils. Une mesure vocale
// disponible uniquement après séparation ne donne pas de bonus automatique.
export function preferRender(original, candidate) {
  if (candidate?.verifier?.passed !== true) return false;
  if (original?.verifier?.passed !== true) return true;
  const components = p => scoreVerifiedTransition({...p, stemsUsed:false}).components;
  const before = components(original), after = components(candidate);
  let delta = 0;
  for (const [key, weight] of Object.entries(QUALITY_WEIGHTS)) {
    if (!finite(before[key]) || key === 'vocal' && !finite(after[key])) continue;
    if (!finite(after[key])) return false;
    delta += weight * (after[key] - before[key]);
  }
  return delta >= -1e-8;
}
