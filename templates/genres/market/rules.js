const rules={
 title:'새벽 꽃시장',subtitle:'MARKET',turns:10,goal:55,
 intro:'꽃을 매입해 좋은 날에 판매하세요. 매일 마감 때 남은 꽃 한 송이가 시듭니다.',
 init:()=>({cash:20,stock:3}),
 draw(r){
  const price=2+Math.floor(r()*6);
  return {label:'오늘 시세 · '+price+'코인',price};
 },
 stats:s=>[['보유 코인',s.cash],['꽃 재고',s.stock]],
 stop:()=>false,score:s=>s.cash,
 choices:(s,e)=>[{label:'도매 매입',hint:'5송이 · −10코인',disabled:s.cash<10},
  {label:'전량 판매',hint:'+'+s.stock*e.price+'코인',disabled:!s.stock},
  {label:'가게 정리',hint:'+2코인'}],
 step(s,e,i){
  if(i===0){s.stock+=5;s.cash-=10;}
  if(i===1){s.cash+=s.stock*e.price;s.stock=0;}
  if(i===2)s.cash+=2;
  s.stock=Math.max(0,s.stock-1);
 },
 select(s,e,p){
  if(s.stock&&(e.price>=(p==='bold'?6:4)||s.cash<10))return 1;
  return s.cash>=10&&s.stock<7?0:2;
 }
};
if(typeof module!=='undefined')module.exports=rules;
