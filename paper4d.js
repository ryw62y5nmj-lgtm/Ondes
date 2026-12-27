/* Apparence expérimentale, sans dépendance audio. Une préférence locale par administrateur. */
export function createPaper4d({root,panel,toggle,read,write,themeColor}){
  let owner=null,enabled=false;
  const classicColor=themeColor?.content||'#f8f6ec';
  const render=()=>{
    panel.hidden=!owner;
    toggle.disabled=!owner;
    toggle.checked=!!owner&&enabled;
    root.classList.toggle('paper4d',toggle.checked);
    if(themeColor){
      const color=toggle.checked?'#f4ead7':classicColor;
      if(themeColor.content!==color)themeColor.content=color;
    }
  };
  toggle.addEventListener('change',()=>{
    if(!owner){render();return}
    enabled=toggle.checked===true;
    try{write('paper4d-'+owner,enabled?'1':'0')}catch{}
    render();
  });
  const sync=({uid,active,isAdmin,asClient}={})=>{
    const next=active===true&&isAdmin===true&&!asClient&&typeof uid==='string'&&uid?uid:null;
    if(next!==owner){
      owner=next;
      enabled=false;
      if(owner)try{enabled=read('paper4d-'+owner)==='1'}catch{}
    }
    render();
  };
  render();
  return {sync};
}
