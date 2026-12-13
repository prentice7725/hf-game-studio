// ASSET_PIPELINE_ROOT points to the engine checkout. This test never invokes a provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {McpClient,prepareBrief} from '../scripts/assets.mjs';

const root=path.resolve(process.env.ASSET_PIPELINE_ROOT||'../asset-pipeline');
const python=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
test('F1 실제 Python stdio 서버에서 native 64와 미지정 resolution을 검증한다',{
 skip:!process.env.ASSET_PIPELINE_ROOT&&!fs.existsSync(python)?'ASSET_PIPELINE_ROOT 필요':false,timeout:90000
},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hf F1 '));
 const config=path.join(dir,'config.yaml');
 fs.writeFileSync(config,JSON.stringify({core_root:root,source_roots:[path.join(root,'examples')],output_root:path.join(dir,'out')}));
 const client=new McpClient({command:python,args:['-B','-m','integrations.mcp.server','--config',config],
  env:{PYTHONPATH:[root,path.join(root,'src')].join(path.delimiter),PYTHONUTF8:'1'}});
 t.after(()=>{client.close();fs.rmSync(dir,{recursive:true,force:true});});
 await client.start();
 const pipeline={output_class:'PIXEL_STATIC',workflow_id:'krea2_pixel64'};
 const {brief}=await client.call('asset_build_brief',{request_text:'test',requested_output_type:pipeline.output_class,
  workflow_id:pipeline.workflow_id,project_id:'hf-test'});
 const spec={file:'a.png',width:128,height:128,alpha:true,max_kb:512};
 for(const native of [true,false]){
  const prepared=prepareBrief(brief,{asset_pipeline:native?pipeline:{output_class:'PIXEL_STATIC'}},spec);
  assert.deepEqual(prepared.constraints.resolution,native?[64,64]:null);
  assert.equal(prepared.constraints.transparency,true);
  assert.equal(prepared.constraints.max_file_kb,512);
  assert.ok(!prepared.workflow_preferences.allow_experimental);
  const route=await client.call('asset_route',{brief:prepared});
  assert.equal(route.status,'ROUTED',JSON.stringify(route));
  assert.equal(route.selected_workflow,'krea2_pixel64');
 }
});
