import test from 'node:test';
import assert from 'node:assert/strict';
import {fitRanker, scoreRanker, RANKER_VERSION} from '../transition-ranker.js';
const sha = n => n.toString(16).padStart(64,'0');
const pair = n => sha(n*2+1)+':'+sha(n*2+2);
const data = (n=24) => Array.from({length:n}, (_,i) => [
  {kind:'avis', ctx:'direct|proche', tech:'bass-down', v:1, pair:pair(i)},
  {kind:'avis', ctx:'direct|proche', tech:'blend-eq', v:-1, pair:pair(i)}
]).flat();
test('aucun apprentissage sur mesures, signaux automatiques ou titres inconnus', () => {
  const d = data().map(x => ({...x,kind:'auto'}));
  assert.equal(fitRanker(d).ready,false);
  assert.equal(fitRanker(data().map(x => ({...x,pair:'?:?'}))).ready,false);
  assert.equal(scoreRanker(null,'direct|proche','bass-down'),0);
});
test('classement validé sur titres disjoints et déterministe', () => {
  const m=fitRanker(data());
  assert.equal(m.version,RANKER_VERSION);
  assert.equal(m.ready,true, JSON.stringify(m));
  assert.ok(m.metrics.brier < m.metrics.baseline);
  assert.ok(scoreRanker(m,'direct|proche','bass-down') > 0);
  assert.ok(scoreRanker(m,'direct|proche','blend-eq') < 0);
  assert.equal(scoreRanker(m,'direct|proche','cut'),0);
  assert.equal(scoreRanker(m,'incorrect','bass-down'),0);
  assert.deepEqual(JSON.parse(JSON.stringify(m)),JSON.parse(JSON.stringify(fitRanker(data()))));
  assert.equal(scoreRanker(JSON.parse(JSON.stringify(m)),'direct|proche','bass-down'),scoreRanker(m,'direct|proche','bass-down'));
});
test('un même titre partagé relie les paires et interdit une validation contaminée', () => {
  const d=data().map((x,i) => ({...x,pair:sha(1)+':'+sha(Math.floor(i/2)+2)}));
  const m=fitRanker(d);
  assert.equal(m.ready,false);
  assert.match(m.reason,/indépendants/);
});
test('les répétitions ne gonflent pas l’effectif et les valeurs invalides sont ignorées', () => {
  const d=data(2);
  assert.equal(fitRanker([...d,...d,...d]).count,4);
  assert.equal(fitRanker([{...d[0],v:0},{...d[0],tech:'inconnu'},{...d[0],ctx:'direct|x'}]).count,0);
});
test('un modèle absent, incompatible ou trop peu soutenu ne modifie pas le classement', () => {
  const m=fitRanker(data());
  assert.equal(scoreRanker({...m,version:99},'direct|proche','bass-down'),0);
  assert.equal(scoreRanker({...m,ready:false},'direct|proche','bass-down'),0);
  assert.equal(scoreRanker({...m,intercept:NaN},'direct|proche','bass-down'),0);
});
test('une chaîne de titres peut être séparée sans fuite entre entraînement et validation', () => {
  const d=Array.from({length:160},(_,i)=>[
    {kind:'avis',ctx:'direct|proche',tech:'bass-down',v:1,pair:sha(i+1)+':'+sha(i+2)},
    {kind:'avis',ctx:'direct|proche',tech:'blend-eq',v:-1,pair:sha(i+1)+':'+sha(i+2)}
  ]).flat();
  const m=fitRanker(d);
  assert.equal(m.ready,true,JSON.stringify(m));
  assert.ok(m.metrics.discarded>0);
});
test('les préférences GrandMix sont apprises séparément par rôle',()=>{
  const d=Array.from({length:50},(_,i)=>[
    {kind:'avis',ctx:'direct|proche',tech:'gm-melody',v:1,pair:pair(i)},
    {kind:'avis',ctx:'direct|proche',tech:'gm-drums',v:-1,pair:pair(i)}
  ]).flat();
  const m=fitRanker(d);assert.equal(m.ready,true);
  assert.ok(scoreRanker(m,'direct|proche','gm-melody')>0);
  assert.ok(scoreRanker(m,'direct|proche','gm-drums')<0);
  assert.equal(scoreRanker(m,'direct|proche','gm-bass'),0);
});
