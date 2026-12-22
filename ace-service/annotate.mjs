/* Local offline measured metadata for an ACE-Step dataset. */
import {readFile} from 'node:fs/promises';
import {analyseTrack,SR} from '../analysis.js';
import {keyName} from '../ace-transition.js';
const raw=await readFile(process.argv[2]);
if(raw.length%8)throw Error('Invalid stereo PCM');
const n=raw.length/8,L=new Float32Array(n),R=new Float32Array(n);
for(let i=0;i<n;i++){L[i]=raw.readFloatLE(i*8);R[i]=raw.readFloatLE(i*8+4)}
const a=analyseTrack({L,R,sampleRate:SR});
const beatReliable=a.grid.tempoStatus==='stable'&&a.grid.confidence>=.76&&a.grid.observedPulseRate>=.45;
console.log(JSON.stringify({bpm:beatReliable?Math.round(a.grid.beatBPM):null,
  keyscale:a.key.conf>=.4?keyName(a.key):null,timesignature:beatReliable&&a.grid.pulsesPerBar&&a.grid.meter.confidence>=.55?'4':null,
  confidence:{tempo:a.grid.confidence,key:a.key.conf},lufs:a.loudness.integratedLUFS}));
