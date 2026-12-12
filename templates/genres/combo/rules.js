const suits=['해','달','별'];
const rules={
 title:'별자리 공방',subtitle:'CARD COMBO',turns:12,goal:54,
 intro:'문양 카드 한 장을 고르세요. 같은 문양을 잇거나 다른 세 문양을 완성하면 보너스를 받습니다.',
 init:()=>({score:0,chain:[]}),
 draw(r){
  const hand=Array.from({length:3},()=>({suit:suits[Math.floor(r()*3)],value:1+Math.floor(r()*3)}));
  return {label:'세 장 중 한 장 선택',hand};
 },
 stats:s=>[['직전 문양',s.chain.join(' · ')||'없음'],['누적 점수',s.score]],
 stop:()=>false,score:s=>s.score,
 bonus(s,c){
  if(c.suit===s.chain.at(-1))return 2;
  return new Set([...s.chain,c.suit]).size===3?5:0;
 },
 choices(s,e){return e.hand.map(c=>({label:c.suit+' '+c.value,hint:'보너스 +'+this.bonus(s,c)}));},
 step(s,e,i){
  const c=e.hand[i];
  s.score+=c.value+this.bonus(s,c);
  s.chain=[...s.chain,c.suit].slice(-2);
 },
 select(s,e,p){
  const values=e.hand.map(c=>c.value+(p==='bold'?this.bonus(s,c):0));
  return values.indexOf(Math.max(...values));
 }
};
if(typeof module!=='undefined')module.exports=rules;
