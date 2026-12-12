const el=id=>document.getElementById(id);
const item=(tag,text)=>{
 const node=document.createElement(tag);
 node.textContent=text;
 return node;
};
let game;
document.title=document.querySelector('h1').textContent=rules.title;
el('genre').textContent=rules.subtitle;
el('intro').textContent=rules.intro;
el('goal').textContent='목표 '+rules.goal;
function draw(view,focus=false){
 const {turn,score,event,choices,stats,done}=view;
 el('round').textContent='시드 '+view.seed+'　·　'+Math.min(turn+1,rules.turns)+' / '+rules.turns+' 턴';
 el('score').textContent='현재 점수 '+score;
 const meter=document.querySelector('progress');
 meter.max=rules.goal;
 meter.value=score;
 el('stats').replaceChildren(...stats.map(([key,value])=>{
  const box=document.createElement('div');
  box.append(item('small',key),item('strong',value));
  return box;
 }));
 el('event').textContent=done?(score>=rules.goal?'목표 달성':'도전 종료'):event;
 el('actions').replaceChildren(...choices.map(({label,hint,disabled},index)=>{
  const button=item('button',label);
  button.append(item('small',hint));
  button.disabled=!!disabled;
  button.onclick=()=>{
   const next=game.play(index);
   el('history').prepend(item('li',event+' · '+label+'　'+score+' → '+next.score));
   draw(next,true);
  };
  return button;
 }));
 if(focus)(document.querySelector('#actions button:enabled')??el('restart')).focus({preventScroll:true});
}
function restart(){
 if(!el('seed').reportValidity())return;
 game=createGame(rules,el('seed').valueAsNumber);
 el('history').replaceChildren();
 draw(game.view());
}
el('restart').onclick=restart;
restart();
