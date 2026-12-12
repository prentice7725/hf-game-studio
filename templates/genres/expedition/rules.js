const rules={
 title:'구름길 탐사대',subtitle:'EXPEDITION',turns:9,goal:30,
 intro:'기상 예보를 보고 표본을 모으세요. 보급이 떨어지면 탐사가 끝납니다.',
 init:()=>({food:10,samples:0}),
 draw:r=>r()<.38?{label:'비바람',cost:4}:{label:'맑음',cost:2},
 stats:s=>[['보급',s.food],['표본',s.samples]],
 stop:s=>s.food<=0,score:s=>s.samples,
 choices:(s,e)=>[{label:'해안 조사',hint:'표본 +2 · 보급 −1'},
  {label:'능선 탐사',hint:'표본 +6 · 보급 −'+e.cost,disabled:s.food<e.cost},
  {label:'야영',hint:'보급 +4 · 최대 12'}],
 step(s,e,i){
  s.food=Math.min(12,s.food+[-1,-e.cost,4][i]);
  s.samples+=[2,6,0][i];
 },
 select(s,e,policy){
  if(s.food<=2)return 2;
  return s.food>=e.cost&&(policy==='bold'||e.cost===2)?1:0;
 }
};
if(typeof module!=='undefined')module.exports=rules;
