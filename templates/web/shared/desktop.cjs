const {app,BrowserWindow,protocol,session}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript',
 '.css':'text/css','.json':'application/json','.glb':'model/gltf-binary','.gltf':'model/gltf+json',
 '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml',
 '.woff2':'font/woff2','.wasm':'application/wasm','.mp3':'audio/mpeg','.ogg':'audio/ogg','.wav':'audio/wav'};
const {assets,hfEngine}=require('./package.json');
const hidden=process.argv.includes('--hfgs-check');
const origin='hfgame://local/';
const packaged=app.isPackaged;
if(packaged){
 protocol.registerSchemesAsPrivileged([{scheme:'hfgame',privileges:{
  standard:true,secure:true,supportFetchAPI:true,corsEnabled:true
 }}]);
}
function offline(){
 const allowed=new Set(assets);
 if(hidden)app.hfgsAudit={loaded:[],blocked:[],failed:[]};
 protocol.handle('hfgame',async request=>{
  const url=new URL(request.url);
  let name;
  try{name=decodeURIComponent(url.pathname.slice(1));}catch{return new Response(null,{status:400});}
  if(url.host!=='local'||!allowed.has(name)){
   app.hfgsAudit?.failed.push(name);
   return new Response(null,{status:404});
  }
  try{
   const data=await fs.readFile(path.join(__dirname,'dist',name));
   app.hfgsAudit?.loaded.push(name);
   return new Response(data,{headers:{'Content-Type':types[path.extname(name).toLowerCase()]||'application/octet-stream'}});
  }catch{app.hfgsAudit?.failed.push(name);return new Response(null,{status:404});}
 });
 const s=session.defaultSession;
 s.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 s.webRequest.onBeforeRequest((details,callback)=>{
  const local=details.url.startsWith(origin)||/^(data|blob):/.test(details.url);
  if(!local)app.hfgsAudit?.blocked.push(details.url);
  callback({cancel:!local});
 });
}
async function open(){
 const win=new BrowserWindow({width:1280,height:800,show:!hidden,useContentSize:true,
  webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:!hidden}
 });
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 const model=hfEngine==='babylon'&&process.argv.includes('--model');
 if(packaged)await win.loadURL(origin+'index.html'+(model?'?model':''));
 else await win.loadFile(path.join(__dirname,'dist','index.html'),{search:model?'model':''});
}
function fail(error){console.error(error);app.exit(1);}
app.whenReady().then(async()=>{
 if(packaged)offline();
 await open();
 app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)open().catch(fail);});
}).catch(fail);
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
