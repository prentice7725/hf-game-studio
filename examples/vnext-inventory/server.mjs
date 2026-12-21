import http from 'node:http';
import fs from 'node:fs/promises';
const files={'/':'index.html','/bag.mjs':'bag.mjs'};
http.createServer(async(req,res)=>{
 const file=files[req.url];
 if(!file){res.writeHead(404);res.end();return;}
 try{
  const body=await fs.readFile(new URL(file,import.meta.url));
  res.writeHead(200,{'Content-Type':file.endsWith('.mjs')?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});res.end(body);
 }catch{res.writeHead(500);res.end();}
}).listen(Number(process.env.HFGS_DEMO_PORT||4177),'127.0.0.1');
