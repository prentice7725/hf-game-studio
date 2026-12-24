import {verifyResponse,proof} from './browser-server.mjs';

export default async function setup(config){
 const {HFGS_RUN_ID:id,HFGS_BASE_URL:url,HFGS_WORKERS:workers}=process.env;
 if(config.workers>Number(workers)||config.projects.some(p=>p.use.baseURL!==url))
  throw Error('PLAYWRIGHT_CONFIG_MISMATCH');
 const res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(5000)});
 await res.body?.cancel();
 verifyResponse(res.status,res.headers.get('x-hfgs-server'),id);
 proof(id);
}
