// A short answer using the donor instrument already available in the worker.
// Probe only measured cells with an actual vocal rest and a preceding call.
import {pitchProbe} from './ultra-harmony.js?v=2612312401';

function audibleVoice(voice, start, end) {
  let sum = 0;
  let count = 0;
  for (let i = Math.max(0, start); i < Math.min(end, voice.L.length); i += 4) {
    sum += voice.L[i] ** 2 + voice.R[i] ** 2;
    count += 2;
  }
  return count > 0 && sum > count * .006 ** 2;
}

function pitchDistance(a, b) {
  const difference = a - b;
  return difference - 12 * Math.round(difference / 12);
}

function sustainedPitch(probe, stem, start, end) {
  const mid = Math.floor((start + end) / 2);
  const a = probe(stem, start, mid, false);
  const b = probe(stem, mid, end, false);
  if (a === null || b === null || Math.abs(a - b) > .35) return null;
  return (a + b) / 2;
}

// Read both stereo channels from the same source positions, ramping into and
// out of the donor's unedited audio. The note ends before the next downbeat.
function replayNote(other, source, start, length, rate, sr) {
  const edge = Math.max(2, Math.min(Math.floor(length / 3), Math.round(sr * .015)));
  for (const channel of [other.L, other.R]) {
    const dry = channel.slice(source, source + Math.ceil(length * rate) + 1);
    for (let i = 0; i < length; i++) {
      const cursor = i * rate;
      const left = Math.floor(cursor);
      const note = dry[left] + (dry[left + 1] - dry[left]) * (cursor - left);
      const ramp = Math.min(1, i / (edge - 1), (length - 1 - i) / (edge - 1));
      const wet = ramp * ramp * (3 - 2 * ramp);
      channel[start + i] += (note - channel[start + i]) * wet;
    }
  }
}

const eligibleScenes = new Set(['montee', 'respiration']);
const textures = new Set(['filter-up', 'filter-down', 'echo']);
const protectedSections = new Set(['intro', 'outro', 'chorus', 'drop']);

export function playToneReply({b, cue, voice, nativeOther, other, bass, offset, sr}) {
  if (!textures.has(cue?.type) || !eligibleScenes.has(b.scene) ||
      protectedSections.has(b.section) || b.rhythmOnly || !b.replies?.length ||
      !voice || !nativeOther || !other) return null;
  const sample = t => Math.round((t - b.out[0]) * sr);
  let probe;
  // At most one beat in this texture's original time slot. Keep a margin
  // inside the detected rest so that the melodic envelope is already open.
  for (let beat = 2; beat < 15; beat++) {
    if (protectedSections.has(b.landings?.[Math.floor(beat / 4)]?.section)) continue;
    const start = b.out[beat];
    const beatSec = b.out[beat + 1] - start;
    const end = start + Math.min(.38, beatSec * .72);
    if (start < cue.start || end > cue.end || end - start < .15) continue;
    if (!b.replies.some(r => start >= r.start + .1 && end <= r.end - .07)) continue;
    const begin = sample(start), finish = sample(end), source = sample(b.out[beat - 2]);
    const noteEnd = sample(b.out[beat - 1]);
    if (source < 0 || finish > Math.min(other.L.length, other.R.length)) continue;
    if (!audibleVoice(voice, offset + source, offset + begin)) continue;
    // Independently veto even a short pickup missed by a caller's old map.
    const hop = Math.max(1, Math.round(sr * .012));
    let clear = true;
    for (let i = begin; clear && i < finish; i += hop) {
      clear = !audibleVoice(voice, offset + i, offset + Math.min(i + hop, finish));
    }
    if (!clear) continue;
    probe ??= pitchProbe(sr);
    // Inspect the material the replay will actually read. At faster tempos
    // use one focused probe, at slower tempos require consistency in both halves.
    const donorNote = noteEnd - source >= sr * .46
      ? sustainedPitch(probe, other, source, noteEnd)
      : probe(other, source, noteEnd, false);
    const target = probe(nativeOther, offset + begin, offset + finish, false);
    if (donorNote === null || target === null) continue;
    const shift = pitchDistance(target, donorNote);
    const semitones = Math.round(shift);
    if (Math.abs(shift - semitones) > .28 || semitones === 0 || Math.abs(semitones) > 5) continue;
    const bassNote = bass && probe(bass.stem, bass.offset + begin, bass.offset + sample(b.out[beat + 1]), true);
    if (Number.isFinite(bassNote)) {
      const interval = Math.abs(pitchDistance(target, bassNote));
      if (Math.abs(interval - 1) < .4 || interval > 5.6) continue;
    }
    const rate = 2 ** (shift / 12);
    const length = Math.min(finish - begin, Math.floor((noteEnd - source - 2) / rate));
    if (length < sr * .14) continue;
    replayNote(other, source, begin, length, rate, sr);
    return {...cue, type:'toneplay', anchor:beat, first:beat, last:beat + 1,
      start, end:start + length / sr, duration:length / sr, beat:beatSec, semitones};
  }
  return null;
}
