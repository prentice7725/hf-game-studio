// Explicit, read-only upstream sync. No token in command arguments, receipts,
// child process environments or the game repository.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {inspect,markdown,normalize,observe,registry,saveSnapshot} from './lib/source-registry.mjs';

async function driveRead(s,token,fetchImpl,exporting=false){
 const suffix=exporting?'/export?mimeType=text%2Fmarkdown':'?fields=id%2Cversion%2CmimeType%2Ctrashed&supportsAllDrives=true';
 const url='https://www.googleapis.com/drive/v3/files/'+s.file_id+suffix;
 let response;
 try{
  response=await fetchImpl(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});
 }catch{throw Error('SOT_DRIVE_UNREACHABLE');}
 if(response.status!==200)throw Error('SOT_DRIVE_HTTP_'+response.status);
 if(exporting){
  const data=await response.arrayBuffer();
  if(data.byteLength>10*1024*1024)throw Error('SOT_EXPORT_TOO_LARGE');
  return normalize(new TextDecoder('utf8',{fatal:true}).decode(data));
 }
 const m=await response.json();
 if(m.id!==s.file_id||m.trashed!==false||m.mimeType!=='application/vnd.google-apps.document'||
    typeof m.version!=='string'||!/^\d{1,20}$/.test(m.version))throw Error('SOT_INVALID_DRIVE_DOCUMENT');
 return m.version;
}

export async function sources(args,{repo=process.cwd(),fetchImpl=fetch,readToken=()=>process.stdin.isTTY?'':fs.readFileSync(0,'utf8').trim()}={}){
 const [command,...rest]=args;
 const remote=rest.at(-1)==='--drive';
 if(remote)rest.pop();
 if(!['status','check','sync'].includes(command)||rest.length>1||remote&&(command==='status'||!rest.length))
  throw Error('Usage: sources.mjs status|check|sync [ID] [--drive]');
 const list=registry(repo).filter(s=>!rest.length||s.id===rest[0]);
 if(!list.length||remote&&list[0].provider!=='drive')throw Error('SOT_UNKNOWN_REFERENCE');
 const token=remote?readToken():null;
 if(remote&&(!token||/\s/.test(token)))throw Error('SOT_TOKEN_STDIN_REQUIRED');
 const results=[];
 for(const s of list){
  try{
   let snapshot;
   if(s.provider==='drive'&&remote){
    const version=await driveRead(s,token,fetchImpl);
    observe(repo,s,version);
    if(command==='sync'){
     const document=await driveRead(s,token,fetchImpl,true);
     const after=await driveRead(s,token,fetchImpl);
     observe(repo,s,after);
     if(version!==after)throw Error('SOT_VERSION_CHANGED_DURING_EXPORT');
     snapshot=saveSnapshot(repo,s,version,document);
    }
   }else if(command==='sync'&&s.provider==='markdown'){
    const {version,document}=markdown(repo,s);
    snapshot=saveSnapshot(repo,s,version,document);
   }else if(command==='sync'&&s.provider==='drive'&&rest.length)throw Error('SOT_DRIVE_OPT_IN_REQUIRED');
   results.push({...snapshot??inspect(repo,s),remote_checked:remote});
  }catch(e){
   results.push({id:s.id,required:s.required,state:'ERROR',reason:/^SOT_[A-Z0-9_]+$/.test(e.message)?e.message:'SOT_READ_FAILED'});
  }
 }
 return {ok:results.every(r=>r.state!=='ERROR'&&(!r.required||r.state==='CURRENT')),results};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const result=await sources(process.argv.slice(2));
  console.log(JSON.stringify(result,null,2));
  if(!result.ok&&process.argv[2]!=='status')process.exitCode=1;
 }catch(e){console.error(e.message.startsWith('SOT_')||e.message.startsWith('Usage:')?e.message:'SOT_REGISTRY_UNREADABLE');process.exitCode=2;}
}
