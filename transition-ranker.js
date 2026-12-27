/* Classement local de techniques de transition à partir d'avis explicites.
   Aucun signal audio ni identifiant de titre n'est conservé dans le modèle. */
export const RANKER_VERSION = 1;
const TECHS = new Set(['bass-down','blend-eq','filter-sweep','echo-out','cut','brake','loop',
  'long-blend','percussion-bridge','filter-blend','highpass-release',
  'crossfade','reverb-out','vocal-over','stem-drop','foreshadow','gm-melody','gm-drums','gm-bass']);
const MODES = new Set(['direct','ramp','echo']);
const HARMS = new Set(['proche','moyen','eloigne','inconnu']);
const SHA = /^[a-f0-9]{64}$/i;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const sigmoid = x => 1 / (1 + Math.exp(-clamp(x, -35, 35)));
function contextParts(ctx) {
  if (typeof ctx !== 'string') return null;
  const [mode, harm, extra] = ctx.split('|');
  return extra === undefined && MODES.has(mode) && HARMS.has(harm) ? [mode, harm] : null;
}
function pairParts(pair) {
  if (typeof pair !== 'string') return null;
  const p = pair.toLowerCase().split(':');
  return p.length === 2 && p.every(x => SHA.test(x)) && p[0] !== p[1] ? p : null;
}
function features(ctx, tech) {
  const c = contextParts(ctx);
  if (!c || !TECHS.has(tech)) return null;
  return ['tech:' + tech, 'mode:' + c[0], 'harm:' + c[1],
    'tech-mode:' + tech + ':' + c[0], 'tech-harm:' + tech + ':' + c[1],
    'tech-ctx:' + tech + ':' + ctx];
}
function rowsOf(examples) {
  if (!Array.isArray(examples)) return [];
  const unique = new Map();
  // Une voix par paire de titres, contexte et technique. Le dernier avis remplace le précédent.
  for (const e of examples.slice(-5000)) {
    const pair = pairParts(e?.pair), f = features(e?.ctx, e?.tech);
    if (!pair || !f || e.kind !== 'avis' || (e.v !== 1 && e.v !== -1)) continue;
    const key = pair.join(':') + '|' + e.ctx + '|' + e.tech;
    unique.set(key, {pair, ctx:e.ctx, tech:e.tech, y:e.v === 1 ? 1 : 0, f});
  }
  return [...unique.values()];
}
function hash(s) {
  let h = 2166136261;
  for (let i=0; i<s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
// Partition par titre. Les paires traversant les deux lots sont exclues.
// Le choix du sel dépend seulement des empreintes, jamais des notes.
function splitByTracks(rows) {
  let best = null;
  for (let salt=0; salt<16; salt++) {
    const test = [], train = [];
    const inTest = sha => hash(salt + ':' + sha) / 4294967296 < 0.4;
    for (const row of rows) {
      const [a,b] = row.pair.map(inTest);
      if (a !== b) continue;
      (a ? test : train).push(row);
    }
    if (test.length < 4 || train.length < 8) continue;
    if (!best || test.length + train.length > best.test.length + best.train.length)
      best = {test, train, discarded:rows.length-test.length-train.length};
  }
  return best;
}
function fit(rows) {
  const weights = Object.create(null);
  let intercept = 0;
  // Descente de gradient déterministe, pénalisation L2 sur les coefficients.
  for (let step=0; step<300; step++) {
    const grad = Object.create(null);
    let gi = 0;
    for (const row of rows) {
      let z = intercept;
      for (const f of row.f) z += weights[f] || 0;
      const err = sigmoid(z) - row.y;
      gi += err;
      for (const f of row.f) grad[f] = (grad[f] || 0) + err;
    }
    intercept -= 0.18 * gi / rows.length;
    for (const f of Object.keys(grad)) {
      weights[f] = (weights[f] || 0) - 0.18 * (grad[f] / rows.length + 0.08 * (weights[f] || 0));
    }
  }
  return {intercept, weights};
}
function probability(model, f) {
  let z = model.intercept;
  for (const k of f) z += model.weights[k] || 0;
  return sigmoid(z);
}
const brier = (rows, predict) => rows.reduce((s,r) => s + (predict(r)-r.y)**2, 0) / rows.length;
function classes(rows) { return rows.reduce((n,r) => n+r.y, 0); }
export function fitRanker(examples) {
  const rows = rowsOf(examples);
  const base = {version:RANKER_VERSION, ready:false, reason:'Avis explicites insuffisants.', count:rows.length};
  const positive = classes(rows);
  if (rows.length < 16 || positive < 3 || rows.length-positive < 3) return base;
  const split = splitByTracks(rows);
  if (!split) return {...base, reason:'Titres indépendants insuffisants pour la validation.'};
  const {train,test,discarded} = split;
  if (classes(train) < 2 || train.length-classes(train) < 2)
    return {...base, reason:'Les deux types d’avis sont insuffisants dans l’entraînement.'};
  const candidate = fit(train), prior = classes(train)/train.length;
  const metrics = {train:train.length, validation:test.length, discarded,
    brier:brier(test, r => probability(candidate, r.f)), baseline:brier(test, () => prior)};
  // Ne pas employer un modèle qui ne dépasse pas une prédiction constante sur des titres indépendants.
  if (metrics.brier > metrics.baseline - 0.002)
    return {...base, metrics, reason:'Validation insuffisante face à la référence constante.'};
  const full = fit(rows), support = {};
  for (const r of rows) {
    support[r.tech] ??= {count:0, contexts:{}};
    support[r.tech].count++;
    support[r.tech].contexts[r.ctx] = (support[r.tech].contexts[r.ctx] || 0) + 1;
  }
  return {...base, ...full, ready:true, reason:'Modèle validé sur des titres disjoints.', metrics, support};
}
// Le score est un ajustement conservateur du classement, jamais une autorisation de mix.
export function scoreRanker(model, ctx, tech) {
  const f = features(ctx, tech), s = model?.support?.[tech];
  if (!f || model?.version !== RANKER_VERSION || !model.ready || !s ||
      !Number.isFinite(model.intercept) || !model.weights || s.count < 2) return 0;
  const p = probability(model, f);
  if (!Number.isFinite(p)) return 0;
  const confidence = Math.min(1, s.count / 12) * (s.contexts?.[ctx] ? 1 : 0.5);
  return clamp((2*p-1) * confidence, -1, 1);
}

// Influence bornée avant validation statistique, une voix par paire.
export function personalVoteBias(examples,ctx,tech){
  const rows=rowsOf(examples).filter(r=>r.tech===tech);
  let sum=0,n=0;for(const r of rows){const w=r.ctx===ctx?1:.2;sum+=w*(2*r.y-1);n+=w}
  return sum/(4+n);
}
