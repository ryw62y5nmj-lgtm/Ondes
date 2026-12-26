import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('Papier Croquis est le seul thème et le nouveau logo est utilisé',()=>{
  const html=read('index.html');
  assert.match(html,/<html lang="fr" data-theme="papier">/);
  assert.equal((html.match(/src="assets\/ondes-papier-logo\.png"/g)||[]).length,2);
  assert.doesNotMatch(html,/data-theme-value|theme-picker|theme-swatches|theme\.js|ondes-theme|dataset\.theme/);
  assert.doesNotMatch(read('theme.css'),/data-theme|theme-swatches|theme-picker/);
  assert.ok(html.indexOf('theme.css?')<html.indexOf('v2.css?'));
  assert.ok(html.indexOf('ondes-tune.js?')<html.indexOf('app.js?'));
});

test('Le thème système de l’application installée utilise le fond papier',()=>{
  const manifest=JSON.parse(read('manifest.json'));
  assert.equal(manifest.theme_color,'#f8f6ec');
  assert.equal(manifest.background_color,'#f8f6ec');
  assert.match(read('index.html'),/name="theme-color" content="#f8f6ec"/);
});

test('La file d’attente V2 reflète uniquement le titre effectivement choisi par le moteur',()=>{
  const ids=new Map();
  for(const [id,value] of Object.entries({inName:'Titre suivant',inTempo:'98 BPM',count:'4 titres',v2NextTitle:'',v2NextTempo:'',v2QueueCount:''}))ids.set(id,{textContent:value});
  const summary={focus(){this.focused=true}};
  const account={open:false,querySelector:()=>summary};
  ids.set('accountPanel',account);const button={addEventListener(_type,fn){this.click=fn}};ids.set('v2Account',button);
  const callbacks=new Map();
  vm.runInNewContext(read('v2-ui.js'),{document:{getElementById:id=>ids.get(id)},MutationObserver:class{constructor(fn){this.fn=fn}observe(node){callbacks.set(node,this.fn)}}});
  assert.equal(ids.get('v2NextTitle').textContent,'Titre suivant');
  assert.equal(ids.get('v2NextTempo').textContent,'98 BPM');
  ids.get('inName').textContent='Fin de file';callbacks.get(ids.get('inName'))();
  assert.equal(ids.get('v2NextTitle').textContent,'Fin de file');
  assert.equal(ids.get('v2QueueCount').textContent,'4 titres');
  button.click();assert.equal(account.open,true);assert.equal(summary.focused,true);
});

test('Contrastes papier pour les textes et boutons (WCAG AA)',()=>{
  const lumi=hex=>{const c=hex.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
  for(const [fg,bg] of [['29312d','fdfbf2'],['4e5950','fdfbf2'],['27647e','c9e6ef'],['9f4834','fbd8c6'],['19382e','bde7d7'],['513b0d','f5dd86'],['962b25','fffdf6']]){
    const a=lumi(fg),b=lumi(bg);assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,[fg,bg].join('/'));
  }
});

test('Identite Papier Croquis : dimensions PNG, icones PWA et balises HTML coherentes',()=>{
  const html=read('index.html'),manifest=JSON.parse(read('manifest.json'));
  const dimensions=(name,w,h)=>{
    const data=readFileSync(new URL('../assets/'+name,import.meta.url));
    assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(data.subarray(12,16).toString(),'IHDR');
    assert.equal(data.readUInt32BE(16),w);assert.equal(data.readUInt32BE(20),h);
  };
  dimensions('ondes-papier-logo.png',920,330);
  for(const size of [32,180,192,512])dimensions('ondes-papier-'+size+'.png',size,size);
  assert.match(html,/rel="apple-touch-icon" href="assets\/ondes-papier-180\.png" sizes="180x180"/);
  assert.match(html,/rel="icon" type="image\/png" href="assets\/ondes-papier-32\.png" sizes="32x32"/);
  assert.match(html,/href="manifest\.json\?v=2612262200"/);
  assert.equal((html.match(/width="920" height="330"/g)||[]).length,2);
  assert.deepEqual(manifest.icons.map(i=>[i.src,i.sizes,i.purpose]),[192,512].map(n=>['assets/ondes-papier-'+n+'.png',n+'x'+n,'any maskable']));
  const source=read('assets/ondes-papier-logo.svg');
  assert.doesNotMatch(source,/<text\b|<image\b/);
});
