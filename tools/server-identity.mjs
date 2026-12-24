// Preloaded in the server process tree only. Do not stamp a different checkout.
import {subscribe} from 'node:diagnostics_channel';
import fs from 'node:fs';
import path from 'node:path';

const {HFGS_SERVER_ID:id,HFGS_SERVER_ROOT:root}=process.env;
if(id&&root){
 const relative=path.relative(fs.realpathSync(root),fs.realpathSync('.'));
 if(!relative.split(path.sep).includes('..')&&!path.isAbsolute(relative)){
  subscribe('http.server.request.start',({request,response})=>{
   response.setHeader('x-hfgs-server',id);
   // Readiness probes are not evidence that Chromium visited this worktree.
   const marker=process.env.HFGS_DOCUMENT_PROOF;
   if(marker&&request.headers['sec-fetch-dest']==='document'&&
      request.headers.host===new URL(process.env.HFGS_BASE_URL).host){
    response.once('finish',()=>{
     if(response.statusCode>=200&&response.statusCode<300){
      try{fs.writeFileSync(marker,id,{flag:'wx'});}catch{} // Missing proof fails the parent check.
     }
    });
   }
  });
 }
}
