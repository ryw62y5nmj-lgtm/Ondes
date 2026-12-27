/* Apparence expérimentale, sans dépendance audio. Une préférence locale par administrateur. */
export function createPaper4d({root,panel,toggle,read,write,themeColor,nightButton}){
  let owner=null,enabled=false,night=false;
  const classicColor=themeColor?.content||'#f8f6ec';
  const render=()=>{
    panel.hidden=!owner;
    toggle.disabled=!owner;
    toggle.checked=!!owner&&enabled;
    root.classList.toggle('paper4d',toggle.checked);
    const dark=toggle.checked&&night;
    root.classList.toggle('paper4d-night',dark);
    if(nightButton){
      nightButton.hidden=!toggle.checked;
      nightButton.disabled=!toggle.checked;
      nightButton.setAttribute('aria-pressed',String(dark));
    }
    if(themeColor){
      const color=dark?'#202629':toggle.checked?'#f4ead7':classicColor;
      if(themeColor.content!==color)themeColor.content=color;
    }
  };
  toggle.addEventListener('change',()=>{
    if(!owner){render();return}
    enabled=toggle.checked===true;
    try{write('paper4d-'+owner,enabled?'1':'0')}catch{}
    render();
  });
  nightButton?.addEventListener('click',()=>{
    if(!owner||!enabled)return;
    night=!night;
    try{write('paper4d-night-'+owner,night?'1':'0')}catch{}
    render();
  });
  const sync=({uid,active,isAdmin,asClient}={})=>{
    const next=active===true&&isAdmin===true&&!asClient&&typeof uid==='string'&&uid?uid:null;
    if(next!==owner){
      owner=next;
      enabled=false;night=false;
      if(owner)try{enabled=read('paper4d-'+owner)==='1';night=read('paper4d-night-'+owner)==='1'}catch{}
    }
    render();
  };
  render();
  return {sync};
}
