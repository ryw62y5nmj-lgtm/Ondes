(()=>{
  const root=document.documentElement;
  const buttons=[...document.querySelectorAll('[data-theme-value]')];
  function apply(button,save){
    const value=button.dataset.themeValue;
    root.dataset.theme=value;
    if(save)try{localStorage.setItem('ondes-theme',value)}catch{}
    document.querySelector('meta[name="theme-color"]').content=getComputedStyle(root).getPropertyValue('--bg').trim();
    for(const b of buttons){
      b.tabIndex=b===button?0:-1;
      b.setAttribute('aria-checked',String(b===button));
    }
  }
  apply(buttons.find(b=>b.dataset.themeValue===root.dataset.theme)||buttons.find(b=>b.dataset.themeValue==='papier'),false);
  buttons.forEach((button,i)=>{
    button.addEventListener('click',()=>apply(button,true));
    button.addEventListener('keydown',e=>{
      const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[e.key];
      if(!delta)return;
      e.preventDefault();
      const next=buttons[(i+delta+buttons.length)%buttons.length];
      apply(next,true);
      next.focus();
    });
  });
})();
