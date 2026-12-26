/* V2: presentation-only mirrors of the current player state. */
(()=>{
  const $=id=>document.getElementById(id);
  const pairs=[['inName','v2NextTitle'],['inTempo','v2NextTempo'],['count','v2QueueCount']];
  for(const [sourceId,targetId] of pairs){
    const source=$(sourceId),target=$(targetId);
    if(!source||!target)continue;
    const sync=()=>{const value=source.textContent.trim();if(target.textContent!==value)target.textContent=value};
    new MutationObserver(sync).observe(source,{childList:true,characterData:true,subtree:true});
    sync();
  }
  $('v2Account')?.addEventListener('click',()=>{
    const account=$('accountPanel');
    if(account){account.open=true;account.querySelector('summary')?.focus();}
  });
})();
