// CommonJS for Node and a classic script for local file previews.
function createGame(rules,seed){
 if(!Number.isSafeInteger(seed))throw Error('Invalid seed');
 let x=seed>>>0;
 function random(){
  x=(x+0x6d2b79f5)>>>0;
  let n=Math.imul(x^(x>>>15),1|x);
  n^=n+Math.imul(n^(n>>>7),61|n);
  return ((n^(n>>>14))>>>0)/4294967296;
 }
 let turn=0;
 const state=rules.init(random);
 let event=rules.draw(random);
 const finished=()=>turn>=rules.turns||rules.stop(state);
 function view(){
  return {turn,seed,done:finished(),score:rules.score(state),stats:rules.stats(state),event:event.label,
   choices:finished()?[]:rules.choices(state,event)};
 }
 function play(index){
  const choice=view().choices[index];
  if(!Number.isInteger(index)||!choice||choice.disabled)throw Error('Unavailable action');
  rules.step(state,event,index);
  turn++;
  if(!finished())event=rules.draw(random);
  return view();
 }
 function auto(strategy){
  if(!['steady','bold'].includes(strategy))throw Error('Unknown strategy');
  while(!finished())play(rules.select(state,event,strategy));
  const {score}=view();
  return {score,win:Number(score>=rules.goal),turns:turn};
 }
 return {view,play,auto};
}
if(typeof module!=='undefined')module.exports=createGame;
