// Classic script so the showcase also works from file:// without a dev server.
(() => {
 const states={default:'기본',hover:'호버',selected:'선택',disabled:'비활성',error:'오류',success:'성공',running:'실행 중'};
 const icons={
  quantity:'M4 12h16M12 4v16',choice:'M4 12l5 5L20 6',inventory:'M3 7h18v14H3zM7 7V3h10v4M9 12h6',
  button:'M6 4l13 8-13 8z',panel:'M3 4h18v16H3zM3 9h18M9 9v11',
  tooltip:'M3 4h18v13h-8l-5 4v-4H3zM8 10h8',
  result:'M4 12l5 5L20 6',gauge:'M4 18v-5m5 5V9m5 9V6m5 12V3',
  dial:'M4 18a10 10 0 1 1 16 0M12 13l5-6',
  socket:'M12 2l9 5v10l-9 5-9-5V7zM8 12h8M12 8v8',
  connector:'M3 17h3C14 17 10 7 18 7h3M18 4l3 3-3 3',
  graph:'M2 13h4l3-9 5 16 3-10 2 3h3'
 };
 const clamp=n=>Math.max(0,Math.min(100,Number(n)||0));
 const icon=key=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[key]}"/></svg>`;
 let serial=0;
 function create(kind,options={}){
  if(!Object.hasOwn(icons,kind))throw Error('Unknown component: '+kind);
  const {state='default',label=kind,detail='',value=50}=options;
  if(!Object.hasOwn(states,state))throw Error('Unknown state: '+state);
  const root=document.createElement('div');
  root.className='hf-ui hf-'+kind;
  root.dataset.state=state;
  const put=(selector,text)=>{root.querySelector(selector).textContent=text;};
  const emit=(name,detail)=>root.dispatchEvent(new CustomEvent('hf-'+name,{detail,bubbles:true}));
  const id='hf-tip-'+(++serial);
  if(kind==='quantity'){
   const {min=0,max=99}=options;
   if(![min,max,value].every(Number.isSafeInteger)||min>max)throw Error('Invalid quantity');
   root.innerHTML='<span></span><div><button type="button">−</button><output></output><button type="button">+</button></div>';
   put('span',label);
   const [down,up]=root.querySelectorAll('button');
   down.setAttribute('aria-label',label+' 감소');
   up.setAttribute('aria-label',label+' 증가');
   let current;
   function update(n){
    current=Math.min(max,Math.max(min,n));
    put('output',current);
    down.disabled=current===min;
    up.disabled=current===max;
   }
   update(options.value??min);
   for(const button of [down,up])button.onclick=()=>{
    update(current+(button===down?-1:1));
    emit('change',current);
   };
  }else if(kind==='choice'||kind==='inventory'){
   const {items,selected=-1}=options;
   if(!Array.isArray(items)||!items.length||items.some(s=>typeof s!=='string'||!s.trim())||
     !Number.isInteger(selected)||selected< -1||selected>=items.length)throw Error('Invalid item selection');
   root.setAttribute('role','group');
   root.setAttribute('aria-label',label);
   const buttons=items.map((text,i)=>{
    const b=document.createElement('button');
    b.type='button';
    if(kind==='inventory')b.innerHTML=icon(kind);
    b.append(text);
    b.setAttribute('aria-pressed',String(i===selected));
    b.onclick=()=>{
     buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===b)));
     emit('change',i);
    };
    b.onkeydown=e=>{
     const delta={ArrowLeft:-1,ArrowRight:1}[e.key];
     if(delta){e.preventDefault();buttons[(i+delta+items.length)%items.length].focus();}
    };
    root.append(b);
    return b;
   });
  }else if(kind==='dial'){
   root.innerHTML=`<div class="hf-wheel">
    <svg viewBox="0 0 120 120" aria-hidden="true">
     <g transform="rotate(135 60 60)"><circle cx="60" cy="60" r="54" pathLength="100" stroke-dasharray=".55 1.45" stroke-width="6"/>
     <circle cx="60" cy="60" r="46" pathLength="100" stroke-dasharray="75 25" stroke-width="5"/>
     <circle class="hf-arc" cx="60" cy="60" r="46" pathLength="100" stroke-width="5"/></g>
    </svg><strong></strong><input type="range" min="0" max="100"></div><span></span>`;
   const input=root.querySelector('input');
   input.setAttribute('aria-label',label);
   put('span',label);
   const update=n=>{
    input.value=clamp(n);
    put('strong',input.value+'%');
    root.querySelector('.hf-arc').setAttribute('stroke-dasharray',Number(input.value)*.75+' 100');
   };
   update(value);
   input.oninput=()=>{update(input.value);emit('change',Number(input.value));};
  }else if(kind==='graph'){
   const data=options.data;
   if(!Array.isArray(data)||data.length<2||!data.every(Number.isFinite))throw Error('graph needs at least two finite samples');
   const points=data.map((n,i)=>[i*248/(data.length-1)+6,86-clamp(n)*.8]);
   const line=points.map(p=>p.join(',')).join(' ');
   root.innerHTML=`<svg viewBox="0 0 260 96" role="img">
    <path class="hf-area" d="M6 90 L${line} L254 90Z"/>
    <polyline points="${line}"/><circle cx="254" cy="${points.at(-1)[1]}" r="4"/></svg>`;
   root.querySelector('svg').setAttribute('aria-label',label+' '+data.map(clamp).join(', '));
  }else if(kind==='gauge'){
   root.innerHTML='<div><span></span><strong></strong></div><meter min="0" max="100"></meter>';
   const meter=root.querySelector('meter');
   meter.value=clamp(value);
   meter.setAttribute('aria-label',label);
   put('span',label);put('strong',meter.value+'%');
  }else if(kind==='result'){
   const symbol=state==='error'?'M6 6l12 12M6 18L18 6':state==='running'?'M12 3v9l6 3M12 2a10 10 0 1 0 .01 0':icons.result;
   root.innerHTML=icon(kind).replace(icons.result,symbol)+'<div><strong></strong><small></small></div>';
   put('strong',label);put('small',detail);
  }else if(kind==='panel'){
   root.innerHTML='<details><summary></summary><div></div></details>';
   put('summary',label);put('details div',detail);
   root.querySelector('details').open=options.open??true;
  }else if(kind==='tooltip'){
   root.innerHTML=`<button type="button" aria-describedby="${id}">${icon(kind)}<span></span></button><div role="tooltip" id="${id}" hidden></div>`;
   put('span',label);put('div',detail);
   const tip=root.querySelector('[role=tooltip]');
   const show=()=>{if(state!=='disabled'&&state!=='running')tip.hidden=false;};
   const hide=()=>{tip.hidden=true;};
   const button=root.querySelector('button');
   button.onfocus=button.onclick=root.onpointerenter=show;
   button.onblur=root.onpointerleave=hide;
   button.onkeydown=e=>{if(e.key==='Escape')hide();};
   if(state==='hover')show();
  }else{
   const toggle=kind!=='button';
   const wire='<svg viewBox="0 0 200 60" aria-hidden="true"><path d="M16 44H54C110 44 90 16 146 16H184"/><circle cx="12" cy="44" r="7"/><circle cx="188" cy="16" r="7"/></svg>';
   root.innerHTML='<button type="button">'+(kind==='connector'?wire:icon(kind))+'<span></span></button>';
   const button=root.querySelector('button');
   const set=on=>{
    if(toggle)button.setAttribute('aria-pressed',String(on));
    put('span',on&&options.activeLabel?options.activeLabel:label);
   };
   set(state==='selected');
   button.onclick=()=>{
    const on=button.getAttribute('aria-pressed')!=='true';
    if(toggle)set(on);
    emit('activate',toggle?on:null);
   };
  }
  if(state==='disabled'||state==='running'){
   if(kind==='panel')root.inert=true;
   root.querySelectorAll('button,input').forEach(el=>{el.disabled=true;});
  }
  if(state==='running')root.setAttribute('aria-busy','true');
  return root;
 }
 window.HFUI=Object.freeze({create,states:Object.freeze(states),kinds:Object.freeze(Object.keys(icons))});
})();
