import {isIP} from 'node:net';

const placeholder=kind=>`[REDACTED:${kind}]`;
// Share word boundaries across JSON keys, assignments, continuations and diff lines.
// The final component may start after a separator or at a camel/Pascal case boundary.
const fieldName=/(?:password|passwd|pwd|secret|client[_-]?secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|authorization|private[_-]?key)/i;
const credential=String.raw`(?:[\w.-]*[_-]|[\w.-]+(?=(?-i:[A-Z])))?`+fieldName.source;
const SECRET_FIELD=new RegExp('^'+credential+'$','i');
export const isSecretField=key=>SECRET_FIELD.test(key);
// 경로·식별자 필드는 가리면 뜻이 사라지므로, 여기에 비밀값이 섞이면 가리지 않고 실패시킨다.
const CONTROL_FIELD=new Set(['task_id','repo_root','id','file','files','paths']);

// 이미지 해상도 표기 파일명(icon@16.png, logo@2x.png, hero@1.5x.webp)은 이메일이 아니다. 도메인 자리가 "해상도 표기.이미지 확장자"이고,
// png 같은 확장자는 최상위 도메인이 아니라서 이 모양의 주소는 존재할 수 없다. 이메일로 오인하면 파일 경로가 통째로 지워져
// 일꾼이 어느 파일인지 모르게 되고, scope.paths·files_changed에서는 "rename it before dispatch"로 디스패치가 막힌다.
// 좁게 잡는다: alice@example.com.txt처럼 실제 이메일이 든 파일명은 그대로 마스킹한다.
const DENSITY_IMAGE_DOMAIN=/^\d+(?:\.\d+)?x?\.(?:png|apng|jpe?g|gif|webp|avif|bmp|ico|icns|tiff?|heic|heif|svg|jxl)$/i;
const isImageDensityName=match=>DENSITY_IMAGE_DOMAIN.test(match.slice(match.lastIndexOf('@')+1));

// Transport-only filtering. Local provenance artifacts stay unchanged; audit never stores originals.
export function redactText(text,counts={}) {
 return maskText(text,counts,placeholder);
}

// Use a marker distinct from any existing sample labels. Count surviving
// replacements once when a whole call also hides one of its arguments.
export function measuredRedaction(raw){
 let label='REDACTED';
 while(raw.includes('['+label+':'))label+='_';
 const masked=maskText(raw,{},kind=>'['+label+':'+kind+']');
 const marker=new RegExp('\\['+label+':([a-z-]+)\\]','g');
 const count=masked.match(marker)?.length??0;
 if(!count)return {text:masked,count,ratio:0,masked_characters:0};
 const size=Array.from(raw).length;
 const visible=Array.from(masked.replace(marker,'')).length;
 const masked_characters=Math.max(0,size-visible);
 return {text:masked.replace(marker,(_,kind)=>placeholder(kind)),count,masked_characters,ratio:masked_characters/size};
}

function maskText(text,counts,placeholder){
 // Preserve original separators, including CRLF, even for multiline PEM blocks.
 const replacement=(match,masked)=>masked+(match.match(/[\r\n\u2028\u2029]/g)??[]).join('');
 if(text.length>8*1024*1024)throw Object.assign(Error('Redaction text size limit exceeded'),{code:'REDACTION_UNSAFE'});
 const replace=(kind,pattern,filter=()=>true)=>{
  text=text.replace(pattern,match=>{
   if(!filter(match))return match;
   counts[kind]=(counts[kind]??0)+1;
   return replacement(match,placeholder(kind));
  });
 };
 replace('private-key',/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )?PRIVATE KEY-----|$)/g);
 replace('api-key',/\b(?:sk-(?:ant-api\d+-|proj-)?[A-Za-z0-9_-]{16,}|[rs]k_(?:live|test)_[A-Za-z0-9_-]{12,}|xai-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16})\b/g);
 replace('token',/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g);
 text=text.replace(/(\b[a-z][a-z0-9+.-]{0,31}:\/\/)([^\s/@]+:[^\s/@]+)@/gi,(m,p)=>{
  counts.secret=(counts.secret??0)+1;return replacement(m,p+placeholder('secret')+'@');
 });
 text=text.replace(/(\bBearer[ \t]+)([A-Za-z0-9._~+\/-]+=*)/gi,(m,p)=>{
  counts.token=(counts.token??0)+1;return replacement(m,p+placeholder('token'));
 });
 // Never let whitespace, quotes or unbalanced calls consume another physical line.
 text=redactLines(text,counts,placeholder);
 replace('email',/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,253}[A-Za-z0-9])?\.[A-Za-z]{2,63}/g,match=>!isImageDensityName(match));
 // IPv6, including compressed and IPv4-mapped forms. Validate candidates to avoid model/version matches.
 replace('ip',/(?<![\w:])(?:[A-Fa-f0-9]{0,4}:){2,7}(?:(?:\d{1,3}\.){3}\d{1,3}|[A-Fa-f0-9]{1,4})?(?:%[\w.-]+)?(?![\w:])/g,v=>isIP(v.split('%')[0])===6);
 replace('ip',/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,v=>isIP(v)===4);
 return text;
}

const credentialName=new RegExp("\\b"+credential+"\\b","i");
const literal=/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/;
const reverseComparison=new RegExp(literal.source+"(?=\\s*[!=]==?\\s*"+credentialName.source+")","gi");
// The ordinary assignment scanner stays line-local. Only an empty binding
// or a YAML block indicator can request masking on subsequent lines.
const continuation=new RegExp(credentialName.source+"[\"']?\\s*(?::\\s*[\\w.]+\\s*(?==))?(?:(?::=|=|:)\\s*\\(?|\\(|:\\s*([|>][+-]?)(?:\\s+#.*)?)\\s*$","i");
const firstString=/^([ \t]*)(["'\x60])((?:\\.|(?!\2).)*)(\2|$)/;
function redactLines(text,counts,placeholder){
 // In a unified diff a context line belongs to both revisions.
 const patch=/^(?:diff --git |@@ )/m.test(text)||(/^[+-]/m.test(text)&&!/^([^+ \r\n-])/m.test(text));
 let before=null,after=null;
 return text.replace(/([^\r\n\u2028\u2029]*)(\r\n|[\r\n\u2028\u2029]|$)/g,(raw,line,eol)=>{
  if(patch&&/^(?:diff --git |@@ |--- |[+]{3} )/.test(line)){
   before=after=null;
   return credentialName.test(line)?redactLine(line,counts,placeholder)+eol:raw;
  }
  const prefix=(patch&&line.startsWith(' '))||/^[+-](?![+-])/.test(line)?line[0]:'';
  const body=line.slice(prefix.length),indent=body.match(/^[ \t]*/)[0];
  const old=prefix!=='+',current=prefix!=='-';
  const pending=[old&&before,current&&after].filter(Boolean);
  const block=pending.some(p=>p.yaml&&indent.length>p.indent);
  const named=credentialName.test(body);
  const request=named&&continuation.exec(body);
  const next=request?{yaml:!!request[1],indent:indent.length}:null;
  const advance=p=>p?.yaml&&(!body.trim()||indent.length>p.indent)?p:next;
  if(old)before=advance(before);
  if(current)after=advance(after);
  const hide=()=>{
   counts.secret=(counts.secret??0)+1;
   return placeholder('secret');
  };
  if(block&&body.trim())return prefix+indent+hide()+eol;
  let clean=body;
  if(pending.some(p=>!p.yaml)){
   clean=body.replace(firstString,(_,space,quote,value,end)=>space+quote+hide()+end);
  }
  if(named)clean=redactLine(clean,counts,placeholder);
  return prefix+clean+eol;
 });
}

function redactLine(text,counts,placeholder){
 // Quoted JSON/shell/diff assignments, including spaces inside quoted passwords.
 text=text.replace(/(\\"([\w.-]+)\\"\s*:\s*\\")[\s\S]*?(\\")/gi,(m,p,key,end)=>{
  if(!isSecretField(key))return m;
  counts.secret=(counts.secret??0)+1;return p+placeholder('secret')+end;
 });
 // Only keep unquoted, unambiguous reads. A credential can itself look
 // like a call (hunter2x(abc)), so parentheses alone are not sufficient.
 const readCall=/^(?:await[ \t]+)?(?:[a-z_$][\w$]*\.)*(?:get|read|fetch|load|lookup|find|resolve)[a-z_$]*\((?:[a-z_$][\w$.]*(?:\(\))?)?\)$/i;
 const reference=/^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*$/i;
 const mask=(p,quote='')=>{
  counts.secret=(counts.secret??0)+1;
  return p+quote+placeholder('secret')+quote;
 };
 // Defaults may appear outside a named binding, including in schema chains.
 text=text.replace(/((?:\?\?|\bos\.environ\.get\(\s*["'][\w.-]+["']\s*,|\.default[ \t]*\(|\benv[ \t]*\(|\|\|)\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/gi,
  (m,p,value)=>mask(p,value[0]));
 text=text.replace(reverseComparison,m=>mask('',m[0]));
 const binding=new RegExp("([\"']?" + credentialName.source + "[\"']?\\s*(?::\\s*[\\w.]+\\s*(?==))?(:=?|[!=]==?|=(?!>))\\s*)",'gi');
 let cursor=0,output='',hit;
 while((hit=binding.exec(text))){
  const [prefix,,op]=hit,start=binding.lastIndex;
  if(text[start]==='('&&!text.slice(start+1).trim())continue;
  if(op===':'&&/^[|>][+-]?(?:\s+#.*)?\s*$/.test(text.slice(start)))continue;
  let end=start,depth=0,quote='';
  // Consume balanced calls as a unit so spaces, commas and nested quoted
  // arguments cannot leave part of a secret behind.
  if(text.startsWith('await ',start))end+=6;
  for(;end<text.length;end++){
   const c=text[end];
   if(quote){
    if(c==='\\')end++;
    else if(c===quote)quote='';
    continue;
   }
   if(c==='"'||c==="'"||c==='`'){quote=c;continue;}
   if(c==='(')depth++;
   else if(c===')'){
    if(!depth)break;
    depth--;
   }else if(!depth&&/[ \t]/.test(c)){
    // A space before '(' is never a safe call. Mask the ambiguous suffix too.
    let next=end+1;
    while(text[next]===' '||text[next]==='\t')next++;
    if(text[next]!=='(')break;
    end=next-1;
   }else if(!depth&&(/[\s,;}]/.test(c)||text.startsWith("||",end)||text.startsWith("&&",end)))break;
  }
  const value=text.slice(start,end);
  if(!value)continue;
  binding.lastIndex=end;
  if(value==='Token'&&/token:\s*$/.test(prefix)&&/\bfunc\s+\w+\s*\([^)]*$/.test(text.slice(Math.max(0,hit.index-256),hit.index)))continue;
  if(readCall.test(value)||/^[!=]=/.test(op)&&reference.test(value))continue;
  const delimiter=/^["'`]/.test(value)?value[0]:'';
  output+=text.slice(cursor,hit.index)+mask(prefix,delimiter);
  cursor=end;
 }
 return output+text.slice(cursor);
}

// Review prompts contain JSON-encoded source and patches. Redact the decoded
// strings so escapes and structural quotes never become part of a code token.
export function redactPrompt(prompt,counts={}){
 if(prompt.length>8*1024*1024||!/^\s*(?:\{|\[)/.test(prompt))return redactText(prompt,counts);
 let value;
 try{value=JSON.parse(prompt);}catch{return redactText(prompt,counts);}
 return JSON.stringify(value,(key,v)=>{
  if(redactText(key)!==key)throw Object.assign(Error('Sensitive data in a transport field name'),{code:'REDACTION_UNSAFE'});
  if(isSecretField(key)&&v!=null&&v!==''){
   counts.secret=(counts.secret??0)+1;
   return placeholder('secret');
  }
  return typeof v==='string'?redactText(v,counts):v;
 });
}

export function redactValue(value,counts={},protectedValue=false,depth=0) {
 if(depth>80)throw Object.assign(Error('Redaction input nesting limit exceeded'),{code:'REDACTION_UNSAFE'});
 if(typeof value==='string'){
  // Embedded JSON strings are common in previous results and diff snippets.
  let masked;
  try {
   const parsed=JSON.parse(value);
   if(parsed&&typeof parsed==='object')masked=JSON.stringify(redactValue(parsed,counts,protectedValue,depth+1));
  }catch(e){if(e.code==='REDACTION_UNSAFE')throw e;}
  masked??=redactText(value,counts);
  if(protectedValue&&masked!==value)throw Object.assign(Error('Sensitive data in a required transport identifier or path; rename it before dispatch'),{code:'REDACTION_UNSAFE'});
  return masked;
 }
 if(Array.isArray(value))return value.map(v=>redactValue(v,counts,protectedValue,depth+1));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>{
  const key=redactText(k,counts);
  if(key!==k)throw Object.assign(Error('Sensitive data in a transport field name'),{code:'REDACTION_UNSAFE'});
  if(isSecretField(k)&&v!==null&&v!==undefined&&v!==''){
   counts.secret=(counts.secret??0)+1;return [k,placeholder('secret')];
  }
  return [k,redactValue(v,counts,protectedValue||CONTROL_FIELD.has(k),depth+1)];
 }));
 return value;
}
