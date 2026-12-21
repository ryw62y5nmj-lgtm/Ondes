import {readFile, writeFile} from 'node:fs/promises';
import {fitRanker} from '../transition-ranker.js';
const [input, output] = process.argv.slice(2);
if (!input) {
  console.error('Usage : node scripts/train-transition-ranker.mjs avis.json [modele.json]');
  process.exitCode = 2;
} else {
  try {
    const model = fitRanker(JSON.parse(await readFile(input, 'utf8')));
    const json = JSON.stringify(model, null, 2) + '\n';
    if (output) await writeFile(output, json, {flag:'wx'});
    else process.stdout.write(json);
    if (!model.ready) process.exitCode = 1;
  } catch (e) {
    console.error('Entraînement impossible :', e.message);
    process.exitCode = 2;
  }
}
