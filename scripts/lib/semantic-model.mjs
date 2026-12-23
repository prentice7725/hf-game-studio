import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';

export const runtime=path.resolve(process.env.HFGS_HOME||path.join(os.homedir(),'.hf-game-studio'),'semantic','e5-v1');
export const revision='761b726dd34fb83930e26aab4e9ac3899aa1fa78';
export const engine='3.8.1';
export const model='Xenova/multilingual-e5-small';
export const modelDir=path.join(runtime,model);
export const hashes={
 'config.json':'cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1',
 'tokenizer_config.json':'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
 'tokenizer.json':'0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
 'onnx/model_quantized.onnx':'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'
};
export const digest=data=>createHash('sha256').update(data).digest('hex');
export const installed=()=>fs.existsSync(path.join(modelDir,'onnx/model_quantized.onnx'));
export function checkFiles(){
 for(const [f,expected] of Object.entries(hashes)){
  const file=path.join(modelDir,f);
  if(!fs.existsSync(file)||digest(fs.readFileSync(file))!==expected)throw Error('SEMANTIC_MODEL_MISSING_OR_CHANGED: '+f);
 }
}
export async function encoder(){
 checkFiles();
 const lib=path.join(runtime,'node_modules/@huggingface/transformers');
 if(JSON.parse(fs.readFileSync(path.join(lib,'package.json'),'utf8')).version!==engine)throw Error('SEMANTIC_RUNTIME_VERSION');
 const {pipeline,env}=createRequire(import.meta.url)(lib);
 env.allowRemoteModels=false;
 env.localModelPath=runtime+path.sep;
 env.useFSCache=false;
 const extract=await pipeline('feature-extraction',model,{dtype:'q8',device:'cpu',local_files_only:true});
 return async texts=>(await extract(texts,{pooling:'mean',normalize:true})).tolist();
}
