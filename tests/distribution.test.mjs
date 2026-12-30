import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {build} from '../scripts/distribute.mjs';
import {install,verify,seal} from '../scripts/install.mjs';
import {plan} from '../scripts/setup.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
test('배포본의 두 마켓과 네 호스트 설치·갱신·사용자 파일 보호',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hf dist '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const out=path.join(home,'bundle');
 const {portable:root,plugin,version,skills}=build(out);
 assert.throws(()=>build(out),/EEXIST/);
 assert.equal(skills,22);
 for(const manifest of ['.claude-plugin/plugin.json','.codex-plugin/plugin.json']){
  assert.equal(read(path.join(plugin,manifest)).version,version);
 }
 const codex=read(path.join(out,'.agents/plugins/marketplace.json'));
 const claude=read(path.join(out,'.claude-plugin/marketplace.json'));
 for(const relative of [codex.plugins[0].source.path,claude.plugins[0].source])
  assert.equal(path.resolve(out,relative),plugin);
 const entry=path.join(plugin,'skills/hf-game-studio/SKILL.md');
 for(const [,link] of fs.readFileSync(entry,'utf8').matchAll(/\]\(([^)#]+)\)/g))
  assert.ok(fs.existsSync(path.resolve(path.dirname(entry),link)),link);
 assert.equal(plan(plugin).some(([src])=>src.startsWith('skills/hf-game-studio/')),false);
 for(const dir of [plugin,root]){
  assert.ok(fs.existsSync(path.join(dir,'docs/lead/review-policy.md')));
  assert.ok(fs.existsSync(path.join(dir,'CHANGELOG.md')));
  assert.equal(fs.existsSync(path.join(dir,'.git')),false);
  const output=execFileSync(process.execPath,[path.join(dir,'scripts/genre.mjs'),'compare','combo'],{encoding:'utf8',cwd:home});
  assert.equal(JSON.parse(output).count,250);
 }
 for(const host of ['claude','codex','gemini','agy']){
  const options={root,home};
  assert.equal(install('status',host,options).status,'absent');
  const res=install('install',host,options);
  assert.ok(!fs.readdirSync(path.dirname(res.target)).some(n=>n.startsWith('.hf-stage-')));
  assert.equal(verify(res.target).version,version);
  assert.equal(install('update',host,options).status,'current');
 }
 const installed=install('status','claude',{root,home}).target;
 fs.writeFileSync(path.join(installed,'local.txt'),'custom');
 assert.throws(()=>install('update','claude',{root,home}),/변경.*local\.txt/);
 assert.equal(fs.readFileSync(path.join(installed,'local.txt'),'utf8'),'custom');
 fs.unlinkSync(path.join(root,'.hf-distribution.json'));
 fs.appendFileSync(path.join(root,'README.md'),'next');
 seal(root,'next');
 const env={HFGS_HOME:path.join(home,'custom-history')};
 const target=install('status','codex',{root,home,env}).target;
 const rename=fs.renameSync;
 try{
  fs.renameSync=(from,to)=>{
   if(from===target&&to.startsWith(env.HFGS_HOME))throw Error('cross-device rename');
   if(to===target&&path.basename(from)==='hf-game-studio')throw Error('publish interrupted');
   return rename(from,to);
  };
  assert.throws(()=>install('update','codex',{root,home,env}),/publish interrupted/);
 }finally{fs.renameSync=rename;}
 assert.equal(verify(target).version,version);
 const res=install('update','codex',{root,home,env});
 assert.equal(path.dirname(res.backup),path.join(env.HFGS_HOME,'backups','codex'));
 assert.equal(res.status,'updated');
 assert.ok(!fs.readdirSync(path.dirname(res.target)).some(n=>n.startsWith('.hf-stage-')));
 assert.equal(verify(res.backup).version,version);
 assert.equal(verify(res.target).version,'next');
 const linked=path.join(home,'other/.codex/skills');
 fs.mkdirSync(linked,{recursive:true});
 fs.symlinkSync(res.target,path.join(linked,'hf-game-studio'),'junction');
 assert.throws(()=>install('install','codex',{root,home:path.join(home,'other')}),/폴더/);
 fs.appendFileSync(path.join(root,'SKILL.md'),'damage');
 assert.throws(()=>install('update','agy',{root,home}),/손상/);
});
