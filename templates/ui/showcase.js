(() => {
 const {create,states}=window.HFUI;
 const pick=id=>document.getElementById(id);
 const samples={
  dial:{label:'출력',value:65},
  gauge:{label:'에너지',value:75},
  quantity:{label:'제작 수량',min:1,max:10,value:3},
  choice:{label:'속도',items:['1배','2배','4배'],selected:0},
  inventory:{label:'가방',items:['약초 ×3','광석 ×5','목재 ×2']},
  graph:{label:'최근 측정값',data:[22,31,25,40,38,54,46,32,43,35,47,72,65,86,68,72,50,59,52,70,62,83]},
  button:{label:'실행하기'},
  socket:{label:'슬롯 추가',activeLabel:'장착됨'},
  connector:{label:'연결하기',activeLabel:'연결됨'},
  panel:{label:'저장 공간',detail:'사용 중  24 GB / 64 GB'},
  tooltip:{label:'도움말',detail:'Esc 키로 닫을 수 있습니다.'},
  result:{label:'작업 완료',detail:'경험치 +120'}
 };
 const gallery=pick('gallery'),compare=pick('compare'),group=pick('states');
 let state='default',matrix=false,timer;
 function announce(text){
  const output=pick('event');
  output.textContent=text;
  clearTimeout(timer);
  timer=setTimeout(()=>output.textContent='',2200);
 }
 function draw(){
  for(const button of group.children)button.setAttribute('aria-pressed',String(!matrix&&state===button.dataset.state));
  compare.setAttribute('aria-pressed',String(matrix));
  gallery.replaceChildren();
  for(const mode of matrix?Object.keys(states):[state]){
   const section=document.createElement('section');
   if(matrix){
    const title=document.createElement('h2');
    title.textContent=states[mode];section.append(title);
   }
   const grid=document.createElement('div');
   grid.className='grid';
   for(const [kind,options] of Object.entries(samples)){
    const article=document.createElement('article');
    article.dataset.kind=kind;
    const label=kind==='result'?'ResultCard':kind[0].toUpperCase()+kind.slice(1);
    const name=document.createElement('h3');
    name.textContent=label;
    const badge=document.createElement('span');
    badge.textContent=states[mode];
    name.append(badge);
    const stage=document.createElement('div');
    stage.className='stage';
    const config={...options,state:mode};
    if(kind==='result'&&mode==='error')Object.assign(config,{label:'작업 실패',detail:'다시 시도하세요'});
    if(kind==='result'&&mode==='running')Object.assign(config,{label:'처리 중',detail:'잠시 기다려 주세요'});
    const widget=create(kind,config);
    widget.addEventListener('hf-activate',e=>{
     if(e.detail!==null)badge.textContent=e.detail?states.selected:states.default;
     announce(label+' · '+(e.detail===null?'실행됨':e.detail?'선택됨':'해제됨'));
    });
    widget.addEventListener('hf-change',e=>announce(label+' · '+(options.items?.[e.detail]??e.detail)+(kind==='dial'?'%':'')));
    stage.append(widget);
    article.append(name,stage);
    grid.append(article);
   }
   section.append(grid);
   gallery.append(section);
  }
 }
 for(const [key,text] of Object.entries(states)){
  const button=document.createElement('button');
  button.textContent=text;
  button.dataset.state=key;
  button.onclick=()=>{matrix=false;state=key;draw();};
  group.append(button);
 }
 compare.onclick=()=>{matrix=!matrix;draw();};
 pick('reset').onclick=()=>{state='default';matrix=false;draw();announce('기본 상태로 초기화했습니다.');};
 const css=getComputedStyle(document.documentElement);
 for(const name of ['surface','text','accent','mana','danger']){
  const color=css.getPropertyValue('--colors-'+name).trim();
  if(!color)continue;
  const swatch=document.createElement('span');
  swatch.style.backgroundColor=color;
  swatch.title=name+' '+color;
  pick('swatches').append(swatch);
 }
 draw();
})();
