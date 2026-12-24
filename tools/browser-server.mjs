import fs from 'node:fs';
import net from 'node:net';
import {fileURLToPath} from 'node:url';

export async function freePort(){
 const server=net.createServer();
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 const {port}=server.address();
 await new Promise(resolve=>server.close(resolve));
 return port;
}

export function serverEnv(root,id,env=process.env){
 const hook=new URL('./server-identity.mjs',import.meta.url);
 return {...env,HFGS_SERVER_ID:id,HFGS_SERVER_ROOT:fs.realpathSync(root),
  NODE_OPTIONS:[env.NODE_OPTIONS,'--import='+hook.href].filter(Boolean).join(' ')};
}

export function verifyResponse(status,identity,id){
 if(!id||identity!==id)throw Error('SERVER_IDENTITY_MISMATCH: another server or missing x-hfgs-server');
 if(status<200||status>=300)throw Error('SERVER_HTTP_'+status);
}

export function proof(id){
 if(process.env.HFGS_CHECK_PROOF)fs.writeFileSync(process.env.HFGS_CHECK_PROOF,id,{flag:'wx'});
}

// The URL in the task is a template. Preserve route, search and fragment.
export async function prepareServer(command,url){
 const target=new URL(url);
 if(!['localhost','127.0.0.1','[::1]'].includes(target.hostname)||!['http:','https:'].includes(target.protocol))
  throw Error('LOCAL_SERVER_URL_REQUIRED');
 if(command.includes('{HFGS_PORT}')){
  target.hostname='127.0.0.1';
  target.port=String(await freePort());
  command=command.replaceAll('{HFGS_PORT}',target.port);
 }
 return {command,url:target.href,env:{...process.env,PORT:target.port||(target.protocol==='https:'?'443':'80'),HFGS_BASE_URL:target.origin}};
}

// Spread into the project's Playwright config. All workers use the same invocation URL.
export function studioPlaywright(command,{use={},timeout=60000}={}){
 const {HFGS_BASE_URL:baseURL,HFGS_RUN_ID:id,HFGS_WORKERS:workers,HFGS_CHECK_ROOT:root}=process.env;
 if(!baseURL||!id||!root||!command.includes('{HFGS_PORT}'))throw Error('HFGS_PLAYWRIGHT_CONFIG_REQUIRED');
 return {workers:Number(workers),use:{...use,baseURL},
  globalSetup:fileURLToPath(new URL('./playwright-setup.mjs',import.meta.url)),
  webServer:{url:baseURL,command:command.replaceAll('{HFGS_PORT}',new URL(baseURL).port),
   reuseExistingServer:false,timeout,env:serverEnv(root,id)}};
}
