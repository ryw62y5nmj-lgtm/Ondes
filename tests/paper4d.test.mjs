import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPaper4d} from '../paper4d.js';
const get=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

function fixture(entries=[]){
  const prefs=new Map(entries),classes=new Set(),panel={},toggle={addEventListener(_,fn){this.change=fn}};
  const themeColor={content:'#f8f6ec'};
  const nightButton={addEventListener(_,fn){this.click=fn},setAttribute(key,v){this[key]=v}};
  const root={classList:{toggle:(key,on)=>on?classes.add(key):classes.delete(key)}};
  const ctrl=createPaper4d({root,panel,toggle,read:k=>prefs.get(k),write:(k,v)=>prefs.set(k,v),themeColor,nightButton});
  const sync=(uid,active=true,isAdmin=true,asClient=false)=>ctrl.sync({uid,active,isAdmin,asClient});
  const enable=on=>{toggle.checked=on;toggle.change()};
  return {prefs,classes,panel,toggle,sync,enable,themeColor,nightButton};
}
test('Papier 4D est inactif par défaut et réversible sans compte client',()=>{
  const h=fixture();assert.equal(h.panel.hidden,true);assert.equal(h.toggle.disabled,true);
  h.sync('admin');assert.equal(h.panel.hidden,false);assert.equal(h.toggle.checked,false);
  h.enable(true);assert.ok(h.classes.has('paper4d'));assert.equal(h.prefs.get('paper4d-admin'),'1');assert.equal(h.themeColor.content,'#f4ead7');
  h.enable(false);assert.ok(!h.classes.has('paper4d'));assert.equal(h.prefs.get('paper4d-admin'),'0');assert.equal(h.themeColor.content,'#f8f6ec');
});
test('La préférence est isolée : aperçu client, déconnexion, rôle retiré, autre compte',()=>{
  const h=fixture([['paper4d-admin','1'],['paper4d-client','1']]);
  h.sync('admin');assert.ok(h.classes.has('paper4d'));
  for(const [uid,active,adm,preview] of [['admin',true,true,true],['admin',false,true,false],['admin',true,false,false],['client',true,false,false],[null,false,false,false]]){
    h.sync(uid,active,adm,preview);assert.equal(h.panel.hidden,true);assert.ok(!h.classes.has('paper4d'));
    h.enable(true);assert.ok(!h.classes.has('paper4d'));assert.equal(h.themeColor.content,'#f8f6ec');
  }
  h.sync('another-admin');assert.ok(!h.classes.has('paper4d'));h.sync('admin');assert.ok(h.classes.has('paper4d'));
});
test('Matières isolées, géométrie inchangée hors entête ancré',()=>{
  const css=get('paper4d.css'),html=get('index.html');
  assert.match(html,/id="paper4dPanel" class="cloud-panel admin-only" hidden/);
  assert.match(html,/id="paper4dEnabled" type="checkbox" disabled/);
  assert.ok(html.indexOf('paper4d.css?')>html.indexOf('ondes-cartoon-bounce'));
  const [material,header]=css.split('/* EN-TÊTE ANCRÉ');
  assert.ok(!/(?:^|[;{])\s*(?:height|width|margin|padding|border-radius|display|position|transform|animation|font-size|grid-template-columns)\s*:/m.test(material),'aucune déclaration de géométrie sur les cartes');
  assert.match(header,/\.topbar\s*\{\s*position:sticky;\s*top:0;\s*z-index:40;/);
  assert.match(header,/padding-top:max\(8px,env\(safe-area-inset-top,0px\)\)/);
  assert.doesNotMatch(header,/\b(?:transform|filter|contain)\s*:/);
  assert.match(css,/\.ondes-v2 \.mixpanel,/);
  assert.match(css,/\.ondes-v2 \.ondes-settings > details/);
  assert.match(css,/\.ondes-v2 select,/);
  assert.doesNotMatch(css,/#mixGraph|#waveB\b|#wave\b/);
  const clean=css.replace(/data:image\/webp;base64,[A-Za-z0-9+/=]+/g,'texture').replace(/\/\*[\s\S]*?\*\//g,'');
  for(const rule of clean.matchAll(/([^{}]+)\{/g)){
    const selector=rule[1].trim();if(selector.startsWith('@media'))continue;
    for(const part of selector.split(','))assert.match(part.trim(),/^html\[data-theme="papier"\]\.paper4d/);
  }
  assert.ok(css.length<180_000,'texture légère pour iPhone');
  assert.match(css,/data:image\/webp;base64,/);
});

test('Nuit animée, réversible et mémorisée uniquement pour le compte admin 4D',()=>{
  const h=fixture();assert.equal(h.nightButton.hidden,true);
  h.sync('admin');assert.equal(h.nightButton.hidden,true);
  h.enable(true);assert.equal(h.nightButton.hidden,false);
  h.nightButton.click();assert.ok(h.classes.has('paper4d-night'));assert.equal(h.nightButton['aria-pressed'],'true');assert.equal(h.themeColor.content,'#202629');
  assert.equal(h.prefs.get('paper4d-night-admin'),'1');
  h.enable(false);assert.ok(!h.classes.has('paper4d-night'));assert.equal(h.nightButton.hidden,true);
  h.enable(true);assert.ok(h.classes.has('paper4d-night'));
  h.sync('admin',true,true,true);assert.ok(!h.classes.has('paper4d-night'));assert.equal(h.themeColor.content,'#f8f6ec');
  h.nightButton.click();assert.ok(!h.classes.has('paper4d-night'));
  h.sync('other');h.enable(true);assert.ok(!h.classes.has('paper4d-night'));
  h.sync('admin');assert.ok(h.classes.has('paper4d-night'));
  h.nightButton.click();assert.ok(!h.classes.has('paper4d-night'));assert.equal(h.themeColor.content,'#f4ead7');
});
test('Nuit utilise la même texture, un bouton accessible et une palette isolée',()=>{
  const css=get('paper-night.css'),html=get('index.html');
  assert.match(html,/id="paper4dNight"[^>]+aria-label="Mode nuit" aria-pressed="false" hidden disabled/);
  assert.match(css,/prefers-reduced-motion:reduce/);
  assert.match(css,/paper4d\.paper4d-night/);
  assert.match(css,/color-scheme:dark/);
  assert.match(css,/ondes-papier-logo-night.svg/);
  assert.doesNotMatch(css,/data:image|#mixGraph|#waveB\b|#wave\b/);
});

test('Raccourcis AutoMix/GrandMix et playlist partagent les palettes jour/nuit',()=>{
  const css=get('paper-night.css'), html=get('index.html');
  assert.match(html,/paper-night\.css\?v=2612272350/);
  const shared=':is(#quickAutoMix,#quickGrandMix)[aria-pressed="true"]';
  assert.ok(css.includes(shared+'{'));
  assert.ok(css.includes(shared+'>span{'));
  for(const name of ['paper-mode-on','paper-mode-on-ink','paper-mode-on-pill','paper-mode-on-pill-ink','paper-queue-row','paper-queue-active','paper-queue-next','paper-queue-button','paper-queue-option-ink']){
    assert.equal((css.match(new RegExp('--'+name+':','g'))||[]).length,2,name);
  }
  assert.match(css,/#queue li\.track\{\s*background-color:var\(--paper-queue-row\)/);
  assert.match(css,/#queue li\.track\.active\{background-color:var\(--paper-queue-active\)/);
  assert.match(css,/#queue li\.track\.next:not\(\.active\)\{background-color:var\(--paper-queue-next\)/);
  assert.match(css,/#queue :is\(\.bpm-toggle,\.remove,\.track-option\)\{\s*background-color:var\(--paper-queue-button\)/);
});

test('Le commutateur est à droite, avec pictogrammes séparés et compte accessible depuis Réglages',()=>{
  const html=get('index.html'),css=get('paper-night.css');
  const header=html.match(/<header class="topbar">([\s\S]*?)<\/header>/)[1];
  assert.doesNotMatch(header,/v2Account|>\s*Compte\s*</);
  assert.match(header,/paper-night-sun[\s\S]*paper-night-track[\s\S]*paper-night-thumb[\s\S]*paper-night-moon/);
  assert.match(header,/id="paper4dNight"[\s\S]*<\/button>\s*$/);
  assert.match(html,/id="accountPanel"[^>]*>\s*<summary>Compte Ondes<\/summary>/);
  assert.match(css,/margin-inline-start:auto/);
  assert.match(css,/\.paper-night-toggle\[aria-pressed="true"\] \.paper-night-thumb\{\s*transform:translateX\(28px\)/);
  assert.match(css,/inset 2px 3px 6px/);
  assert.match(css,/prefers-reduced-motion:reduce/);
});
