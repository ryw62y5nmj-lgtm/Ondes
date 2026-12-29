import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playToneReply} from '../ultra-toneplay.js';
import {pitchProbe} from '../ultra-harmony.js';

const sr = 8000, beat = .5;
function stem(f, amp = .1) {
  const ch = Float32Array.from({length:sr * 8}, (_, i) => amp * Math.sin(i * 2 * Math.PI * f / sr));
  return {L:ch, R:Float32Array.from(ch, v => v * .72)};
}
function fixture() {
  const b = {out:Array.from({length:17}, (_, i) => beat * i), scene:'montee',
    section:'verse', replies:[{start:1.75, end:3}]};
  const voice = stem(190);
  for (const ch of [voice.L, voice.R]) ch.fill(0, sr * 1.75);
  const cue = {type:'filter-up', scene:'montee', start:2, end:3};
  return {b, cue, voice, other:stem(220), nativeOther:stem(261.6256), offset:0, sr};
}
test('V5 toneplay answers a released voice with the actual accompaniment pitch and retains both edges', () => {
  const args = fixture(), before = args.other.L.slice();
  const cue = playToneReply(args);
  assert.equal(cue.type, 'toneplay'); assert.equal(cue.semitones, 3);
  assert.equal(cue.start, 2); assert.ok(cue.end <= 2.5);
  const lo = Math.round(sr * cue.start), hi = Math.round(sr * cue.end);
  assert.deepEqual(args.other.L.subarray(0, lo + 1), before.subarray(0, lo + 1));
  assert.deepEqual(args.other.L.subarray(hi - 1), before.subarray(hi - 1));
  const probe = pitchProbe(sr);
  assert.ok(Math.abs(probe(args.other,lo,hi,false) - probe(args.nativeOther,lo,hi,false)) < .1);
  assert.ok(Math.abs(args.other.R[lo + 121] - .72 * args.other.L[lo + 121]) < 1e-6);
});
test('V5 toneplay abstains over vocals, silent inputs, protected sections, incompatible bass or unavailable notes', () => {
  for (const adjust of [
    a => { a.voice = stem(180) },
    a => { a.voice = stem(0) },
    a => { a.b.section='chorus' },
    a => { a.b.landings=[{}, {section:'drop'}] },
    a => { a.cue.type='scratch' },
    a => { a.other = stem(0) },
    a => { a.nativeOther = stem(0) },
    a => { a.nativeOther = stem(220) },
    a => { a.bass={stem:stem(69.296),offset:0} }, // C# against C
    a => { a.b.replies=[] },
    a => { a.b.rhythmOnly=true },
  ]) {
    const args=fixture(); adjust(args);
    const before=args.other.L.slice();
    assert.equal(playToneReply(args),null); assert.deepEqual(args.other.L,before);
  }
});
