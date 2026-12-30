import {sha} from './source-registry.mjs';

// RFC-style quoted cells and multiline text. Never import URLs or private comments.
export function decisionRows(body){
 const rows=[];
 let row=[],cell='',quoted=false,closed=false;
 function invalid(){throw Error('INVALID_DECISION_CSV');}
 for(let i=0;i<=body.length;i++){
  const ch=body[i]??'\n';
  if(quoted){
   if(ch!=='"')cell+=ch;
   else if(body[i+1]==='"'){cell+='"';i++;}
   else{quoted=false;closed=true;}
  }else if(ch===','||ch==='\n'){
   row.push(cell);cell='';closed=false;
   if(ch==='\n'){
    if(row.length!==1||row[0]!=='')rows.push(row);
    row=[];
   }
  }else if(closed)invalid();
  else if(ch==='"'){
   if(cell)invalid();
   quoted=true;
  }else cell+=ch;
 }
 if(quoted)invalid();
 const header=rows.shift(),keys=['점검번호','문서','과제','Google 제안 판정','결정 기준'];
 if(!header||new Set(header).size!==header.length||!keys.every(key=>header.includes(key)))invalid();
 const result=new Map();
 for(const record of rows){
  if(record.length!==header.length)invalid();
  const fields=keys.map(key=>record[header.indexOf(key)]);
  const [csv_id,document,topic,disposition,title]=fields;
  if(!csv_id.trim()||!title.trim()||result.has(csv_id))invalid();
  result.set(csv_id,{csv_id,document,topic,disposition,title,csv_sha256:sha(JSON.stringify(fields))});
 }
 if(!result.size)invalid();
 return result;
}
