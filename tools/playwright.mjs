import {createRequire} from 'node:module';
import path from 'node:path';

export async function loadPlaywright(){
 const require=createRequire(path.join(process.cwd(),'noop.js'));
 try{return require('playwright');}catch{}
 try{return await import('playwright');}catch{}
 throw Error('playwright를 찾을 수 없음: 대상 저장소에 npm i -D playwright');
}
