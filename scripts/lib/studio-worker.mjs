// 기존 CLI 어댑터의 동기 호출을 병렬로 실행한다.
import {parentPort,workerData} from 'node:worker_threads';
import {ADAPTERS} from './adapters/index.mjs';
import {invoke} from './cli.mjs';

if(parentPort&&workerData?.studio){
 try{
  const {provider,request}=workerData;
  parentPort.postMessage({value:invoke(ADAPTERS[provider],request)});
 }catch(e){parentPort.postMessage({error:e.message});}
}
