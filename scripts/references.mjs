// Web research belongs to gs-research. This CLI only indexes local evidence.
import fs from 'node:fs';
import {search} from './lib/semantic-search.mjs';
import {graph,ingest,libraryPath,lookup} from './lib/reference-graph.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
function main([command,...args]){
 const options={},files=[];
 for(let i=0;i<args.length;i++){
  const k=args[i];
  if(!k.startsWith('--')){files.push(k);continue;}
  if(!['--library','--game','--genre','--mechanic'].includes(k)||options[k]||!args[i+1]||args[i+1].startsWith('--'))throw Error('INVALID_OPTION '+k);
  options[k]=args[++i];
 }
 const dir=options['--library']??libraryPath();
 delete options['--library'];
 if(command==='import'&&files.length===2&&!Object.keys(options).length){
  return ingest(read(files[0]),read(files[1]),dir);
 }
 if(command==='search'&&files.length===1&&!Object.keys(options).length)return search(graph(dir),files[0],{library:dir});
 if(command==='graph'&&!files.length&&!Object.keys(options).length)return graph(dir);
 if(command==='query'&&!files.length){
  return lookup(graph(dir),{game:options['--game'],genre:options['--genre'],mechanic:options['--mechanic']});
 }
 throw Error('references.mjs import NOTE.json BINDINGS.json | graph | search TEXT | query [--game TITLE] [--genre ID] [--mechanic ID]  [--library DIR]');
}
try{console.log(JSON.stringify(await main(process.argv.slice(2)),null,2));}
catch(e){console.error(e.message);process.exitCode=2;}
