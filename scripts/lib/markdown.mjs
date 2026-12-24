// 마크다운 제목과 그 섹션의 줄 범위(1부터, 끝 포함). 코드 블록 안의 #은 제목으로 보지 않는다.
// 섹션은 다음에 오는 같은 단계 이상의 제목 직전까지다(하위 섹션 포함).
export function sections(text){
 const lines=text.split(/\r?\n/),found=[];
 let fence=null;
 lines.forEach((l,i)=>{
  const f=/^\s*(```|~~~)/.exec(l);
  if(f){fence=fence===null?f[1]:(fence===f[1]?null:fence);return;}
  if(fence!==null)return;
  const h=/^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
  if(h)found.push({title:h[2].trim(),level:h[1].length,start:i+1});
 });
 const last=lines.length-(lines.at(-1)===''?1:0);
 return found.map((h,i)=>{
  const next=found.slice(i+1).find(x=>x.level<=h.level);
  return {...h,end:next?next.start-1:last};
 });
}
