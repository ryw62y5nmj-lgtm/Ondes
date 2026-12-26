// Applique les réglages GrandMix à l'exécution, sans modifier le moteur.
// Les deux URL ci-dessous doivent rester identiques à celles importées par app.js et engine.js.
import {GM} from './grandmix.js?v=2612262300';
import {setMaxGap} from './musical-policy.js?v=2612261500';

GM.bars = [8, 6, 4];
GM.maxSec = 30;
GM.maxShift = 3;

const KEY = 'ondes-max-gap';
const apply = v => {
  const n = v === '0' ? 0 : Number(v);
  GM.maxGap = n > 0 ? n : Infinity;
  setMaxGap(n);
  const sel = document.getElementById('gmMaxGap');
  if (sel && sel.value !== String(v)) sel.value = String(v);
};

apply(localStorage.getItem(KEY) ?? '0.34');

addEventListener('DOMContentLoaded', () => {
  const sel = document.getElementById('gmMaxGap');
  if (!sel) return;
  sel.value = localStorage.getItem(KEY) ?? '0.34';
  sel.addEventListener('change', () => {
    localStorage.setItem(KEY, sel.value);
    apply(sel.value);
  });
});
