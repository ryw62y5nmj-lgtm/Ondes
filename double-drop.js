// Repères prudents pour une relance commune. Les indices sont exprimés dans
// les mesures sources. tempoFactor est le multiplicateur d'octave de B (k).
const clamp = x => Math.max(0, Math.min(1, x));
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

function gridInfo(a) {
  const g = a?.grid, db = g?.downbeats;
  if (!Array.isArray(db) || db.length < 6 || !Number.isInteger(g.pulsesPerBar) || g.pulsesPerBar < 2) return null;
  if (Number.isFinite(g.confidence) && g.confidence < .45) return null;
  if (db.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= db[i - 1]))) return null;
  return {db, ppb:g.pulsesPerBar};
}

function riseAt(a, bar) {
  const section = a?.sections?.find(s => s.startBar === bar);
  if (!section || bar <= 1 || /intro\?|outro\?/i.test(section.label || '')) return null;
  const levels = a?.perBar?.barLUFS;
  if (!Array.isArray(levels) || bar + 2 > levels.length) return null;
  const pre = levels.slice(Math.max(0, bar - 4), bar), post = levels.slice(bar, bar + 3);
  if (pre.length < 2 || post.length < 2 || [...pre, ...post].some(x => !Number.isFinite(x))) return null;
  // La médiane après la frontière écarte une seule frappe forte isolée.
  const rise = median(post) - mean(pre);
  if (rise < 3 || Math.min(...post.slice(0, 2)) - mean(pre) < 1.5) return null;
  const boundary = Number.isFinite(section.boundaryStrength) ? clamp(section.boundaryStrength / .35) : .5;
  return {rise, boundary};
}

export function dropBarSet(a){
  return new Set((a?.sections||[]).map(s=>s.startBar).filter(b=>Number.isInteger(b)&&riseAt(a,b)));
}

function steadyWindow(db, start, end) {
  if (end >= db.length) return false;
  const spans = [];
  for (let i = start; i < end; i++) spans.push(db[i + 1] - db[i]);
  if (!spans.length) return false;
  const typical = median(spans);
  return spans.every(v => Math.abs(v / typical - 1) <= .22);
}

export function detectDoubleDrop(a, b, {exitBar, entryBar, bars, tempoFactor = 1} = {}) {
  if (![exitBar, entryBar, bars].every(Number.isInteger) || exitBar < 0 || entryBar < 0 || bars < 4 || !Number.isFinite(tempoFactor) || tempoFactor <= 0) return null;
  const ga = gridInfo(a), gb = gridInfo(b);
  if (!ga || !gb || ga.ppb !== gb.ppb || exitBar >= ga.db.length || entryBar >= gb.db.length) return null;
  if (!steadyWindow(ga.db, exitBar, exitBar + bars) || !steadyWindow(gb.db, entryBar, Math.ceil(entryBar + bars / tempoFactor))) return null;
  let best = null;
  for (let d = 2; d <= bars - 2; d++) {
    const barA = exitBar + d, posB = entryBar + d / tempoFactor, barB = Math.round(posB);
    if (Math.abs(posB - barB) > .05 || barA >= ga.db.length || barB >= gb.db.length) continue;
    const ra = riseAt(a, barA), rb = riseAt(b, barB);
    if (!ra || !rb) continue;
    // Comparer les temps écoulés depuis les deux points d'entrée après
    // adaptation du tempo. Une dérive importante rend le repère peu fiable.
    const dtA = ga.db[barA] - ga.db[exitBar], dtB = gb.db[barB] - gb.db[entryBar];
    const localA = (ga.db[barA] - ga.db[barA - 1]);
    const localB = (gb.db[barB] - gb.db[barB - 1]);
    const drift = Math.abs(dtA / localA - dtB / localB * tempoFactor);
    if (!Number.isFinite(drift) || drift > .18) continue;
    const score = .45 * clamp(Math.min(ra.rise, rb.rise) / 8) + .25 * clamp((ra.rise + rb.rise) / 16) + .20 * Math.min(ra.boundary, rb.boundary) + .10 * (1 - drift / .18);
    if (!best || score > best.score) best = {barA, barB, score};
  }
  return best;
}
