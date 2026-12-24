import {searchMetadata} from './ondes-api.js?v=2';
const library=document.querySelector('.library');
if(library){
 const panel=document.createElement('details');
 const summary=document.createElement('summary');summary.textContent='Recherche musicale (MusicBrainz)';
 const form=document.createElement('form');
 const input=document.createElement('input');input.type='search';input.required=true;input.minLength=2;input.maxLength=150;input.placeholder='Titre ou artiste';input.setAttribute('aria-label','Titre ou artiste');
 const button=document.createElement('button');button.type='submit';button.textContent='Rechercher';
 const status=document.createElement('p');status.setAttribute('role','status');
 const results=document.createElement('ul');
 form.append(input,button);panel.append(summary,form,status,results);library.prepend(panel);
 let controller,last=0;
 form.addEventListener('submit',async e=>{
 e.preventDefault();if(Date.now()-last<1100)return;last=Date.now();controller?.abort();const active=new AbortController();controller=active;button.disabled=true;results.replaceChildren();status.textContent='Recherche…';
 try{const rows=await searchMetadata(input.value,{signal:active.signal});if(controller!==active)return;
 for(const row of rows){const li=document.createElement('li');li.textContent=row.title+' — '+row.artist;results.append(li)}
 status.textContent=rows.length?rows.length+' résultat(s) — métadonnées uniquement.':'Aucun résultat.';
 }catch(err){if(controller===active)status.textContent='Recherche indisponible. Réessaie plus tard.'}
 finally{if(controller===active)button.disabled=false}
 });
}
