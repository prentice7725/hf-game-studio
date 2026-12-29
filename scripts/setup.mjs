#!/usr/bin/env node
// 게임 저장소에 hf-game-studio를 깐다. 이미 있는 파일은 덮어쓰지 않는다(--force면 검사 도구와 스킬만 갱신).
// 사용법: node scripts/setup.mjs <게임 저장소> [--host=claude|codex|agy|gemini|all] [--force] [--phaser | --phaser=폴더] [--godot | --game=phaser|babylon] [--ui]
//   --host=호스트             리드 스킬을 깔 호스트(없으면 HFGS_HOST, Claude Code는 자동 감지). all이면 모든 호스트 폴더에 깐다
//   --phaser[=폴더]           웹 프로토타입 템플릿(templates/phaser)을 <저장소>/<폴더>(기본 prototype)에 깐다. 있는 파일은 건너뛴다
//   --ui                      토큰 기반 웹 컴포넌트와 Showcase를 ui/에 설치한다
//   --godot                   Godot 4.7 템플릿(templates/godot)을 저장소 루트에 깐다. 있는 파일은 건너뛴다
//   tools/hfgs/*.mjs          수용 검사 도구(데이터 스키마, 애셋 규격, 대사 변환·검사, 스크린샷)
//   design/*.md               단일 원본 문서 뼈대(용어집, 세계관, GDD, 아트 바이블)
//   design/schemas/*.json     결과물 형식(JSON 스키마) 예시
//   design/asset-manifest.json 애셋 규격 예시
//   <호스트 스킬 폴더>/gs-*    리드용 검토 스킬(.claude/skills, .codex/skills, .agents/skills, .gemini/skills)
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {compileTokens} from '../tools/design-tokens.mjs';
import {randomUUID} from 'node:crypto';
import {homeDir,STUDIO_ROOT,TOOLS_DIR} from './task.mjs';
import {HOSTS,normalizeHost,resolveHost,hostWarning} from './lib/host.mjs';

// 'all'이면 모든 호스트, 아니면 그 호스트 하나.
export const hostList=host=>host==='all'?Object.keys(HOSTS):[normalizeHost(host)];

// [원본(hf-game-studio 기준), 대상(게임 저장소 기준), 갱신 대상인지]
export function plan(root=STUDIO_ROOT,{host='claude'}={}){
 const files=[];
 const dir=(src,dst,update)=>{
  for(const e of fs.readdirSync(path.join(root,src),{withFileTypes:true})){
   if(src==='skills'&&e.name==='hf-game-studio')continue; // Plugin entry point stays with the runtime.
   if(e.isDirectory())dir(`${src}/${e.name}`,`${dst}/${e.name}`,update);
   else files.push([`${src}/${e.name}`,`${dst}/${e.name}`,update]);
  }
 };
 dir('tools',TOOLS_DIR,true);
 dir('templates/design','design',false);
 for(const h of hostList(host))dir('skills',HOSTS[h].projectSkills,true);
 return files;
}

export function install(repo,{force=false,root=STUDIO_ROOT,log=console.log,host='claude',env=process.env}={}){
 if(!fs.existsSync(path.join(repo,'.git')))throw Error(`Git 저장소가 아님: ${repo} (task.mjs가 작업 전후를 git으로 비교하므로 Git 저장소가 필요)`);
 const done=[];
 const files=plan(root,{host});
 if(force){
  const backup=path.join(homeDir(env),'backups','setup',randomUUID());
  let count=0;
  for(const [src,dst,update] of files){
   const target=path.join(repo,dst);
   if(!update||!fs.existsSync(target))continue;
   if(!fs.lstatSync(target).isFile())throw Error('SETUP_UNSAFE_TARGET: '+dst);
   const bytes=fs.readFileSync(target);
   if(bytes.equals(fs.readFileSync(path.join(root,src))))continue;
   const copy=path.join(backup,dst);
   fs.mkdirSync(path.dirname(copy),{recursive:true,mode:0o700});
   fs.writeFileSync(copy,bytes,{flag:'wx',mode:0o600});
   count++;
  }
  if(count)log('갱신 전 백업 '+count+'개: '+backup);
 }
 for(const [src,dst,update] of files){
  const target=path.join(repo,dst),exists=fs.existsSync(target);
  if(exists&&!(force&&update)){log(`건너뜀(이미 있음): ${dst}`);continue;}
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.copyFileSync(path.join(root,src),target);
  log(`${exists?'갱신':'생성'}: ${dst}`);
  done.push(dst);
 }
 // v1(hyperfusion 경로)에서 깐 설정이 남아 있으면 알려 준다. 지우지는 않는다.
 if(fs.existsSync(path.join(repo,'hyperfusion.config.json')))log('참고: hyperfusion.config.json은 v2에서 쓰지 않음. hyperfusion을 따로 쓰지 않으면 지워도 됨');
 return done;
}

// setup이 끝에 알려 주는 다음 단계. 리드는 게임 저장소에서 읽으므로 task.mjs는 스킬의 절대 경로로 적는다(마일스톤 5 실측:
// "node scripts/task.mjs"는 게임 저장소에는 없는 경로라 헷갈렸다). --force(갱신)면 설계 문서는 이미 있으니 커밋부터 안내한다.
export function nextSteps(repo,{force=false,root=STUDIO_ROOT}={}){
 const slash=p=>p.replace(/\\/g,'/');
 const start=`node ${slash(path.join(root,'scripts','task.mjs'))} start <작업 파일> --repo ${slash(repo)}`;
 return force?`다음 단계: 갱신한 도구와 스킬을 준비 변경으로 커밋하고(사용자에게 물을 것), ${start}로 작업을 시작할 것`
  :`다음 단계: design/ 문서를 채우고, 작업 파일을 써서 ${start}로 시작할 것`;
}

// 템플릿 폴더를 통째로 깐다. 절대 덮어쓰지 않는다(있는 파일은 건너뜀).
function installTemplate(name,repo,dir,{root=STUDIO_ROOT,log=console.log,contents={},include}={}){
 const done=[],src=path.join(root,'templates',name);
 const walk=rel=>{
  for(const e of fs.readdirSync(path.join(src,rel),{withFileTypes:true})){
   const r=rel?`${rel}/${e.name}`:e.name,shown=dir?`${dir}/${r}`:r;
   if(e.isDirectory()){walk(r);continue;}
   if(include&&!include.includes(r))continue;
   const target=path.join(repo,dir,r);
   if(fs.existsSync(target)){log(`건너뜀(이미 있음): ${shown}`);continue;}
   fs.mkdirSync(path.dirname(target),{recursive:true});
   if(Object.hasOwn(contents,r))fs.writeFileSync(target,contents[r]);
   else fs.copyFileSync(path.join(src,r),target);
   log(`생성: ${shown}`);
   done.push(shown);
  }
 };
 walk('');
 return done;
}

// 기존 프로젝트 토큰으로 첫 설치의 CSS만 생성한다. 사용자 수정본은 유지한다.
export function installUI(repo,{root=STUDIO_ROOT,log=console.log,libraryOnly=false}={}){
 const source=path.join(repo,'design','visual','tokens.json');
 const contents=!fs.existsSync(path.join(repo,'ui','tokens.css'))&&fs.existsSync(source)
  ?compileTokens(JSON.parse(fs.readFileSync(source,'utf8'))):{};
 const include=libraryOnly?['components.js','components.css','tokens.css']:undefined;
 return installTemplate('ui',repo,'ui',{root,log,contents,include});
}

// 웹 프로토타입 템플릿. 무겁고(npm install) 프로젝트마다 하나라 기본 설치에 넣지 않고 --phaser로만 깐다.
export const PHASER_DIR='prototype';
export function installPhaser(repo,{dir=PHASER_DIR,root=STUDIO_ROOT,log=console.log}={}){
 if(!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(dir))throw Error(`프로토타입 폴더 이름은 영문·숫자·_-로: ${dir}`);
 return installTemplate('phaser',repo,dir,{root,log});
}

// A production install never overlays an unrelated app or a different engine.
function checkGame(repo,engine){
 if(!['phaser','babylon'].includes(engine))throw Error('--game=phaser 또는 --game=babylon 필요');
 const dir=path.join(repo,'game');
 if(!fs.existsSync(dir))return;
 if(fs.lstatSync(dir).isDirectory()&&!fs.readdirSync(dir).length)return;
 const file=path.join(dir,'package.json');
 if(!fs.lstatSync(dir).isDirectory()||!fs.existsSync(file)||JSON.parse(fs.readFileSync(file,'utf8')).hfEngine!==engine)
  throw Error('game/에 다른 프로젝트가 있음. 기존 파일을 보존합니다.');
}

export function installGame(repo,engine,opts={}){
 checkGame(repo,engine);
 return [...installTemplate('web/shared',repo,'game',opts),...installTemplate('web/'+engine,repo,'game',opts)];
}

// Godot 본편 템플릿. 저장소 루트에 깐다(project.godot가 루트여야 data/·assets/가 res:// 안에 들어온다).
// Godot이 가져오면 안 되는 폴더(프로토타입, 검사 도구, node_modules)에는 .gdignore를 둔다.
export const GDIGNORE_DIRS=['prototype','tools','node_modules','docs'];
// .gitignore는 저장소마다 이미 있어 템플릿 설치가 건너뛴다. 템플릿의 줄(.godot/, gdUnit4의 reports/ 등) 중 없는 것만 끝에 더한다.
export function mergeGitignore(repo,{root=STUDIO_ROOT,log=console.log}={}){
 const target=path.join(repo,'.gitignore');
 if(!fs.existsSync(target))return false;
 const have=fs.readFileSync(target,'utf8'),lines=new Set(have.split(/\r?\n/).map(l=>l.trim()));
 const add=fs.readFileSync(path.join(root,'templates','godot','.gitignore'),'utf8').split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!lines.has(l));
 if(!add.length)return false;
 fs.writeFileSync(target,have.replace(/\s*$/,'\n')+`# Godot (hf-game-studio)\n${add.join('\n')}\n`);
 log(`.gitignore에 더함: ${add.join(' ')}`);
 return true;
}
export function installGodot(repo,{root=STUDIO_ROOT,log=console.log}={}){
 const done=installTemplate('godot',repo,'',{root,log});
 if(mergeGitignore(repo,{root,log}))done.push('.gitignore');
 for(const d of GDIGNORE_DIRS){
  const dir=path.join(repo,d),mark=path.join(dir,'.gdignore');
  if(fs.existsSync(dir)&&!fs.existsSync(mark)){fs.writeFileSync(mark,'');log(`생성: ${d}/.gdignore`);done.push(`${d}/.gdignore`);}
 }
 return done;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 // --phaser는 기본 폴더(prototype), --phaser=폴더 는 그 폴더. 저장소 경로와 섞이지 않게 값은 =로만 받는다.
 const args=process.argv.slice(2),force=args.includes('--force');
 const phaserFlag=args.find(a=>a==='--phaser'||a.startsWith('--phaser='));
 const phaser=phaserFlag?(phaserFlag.includes('=')?phaserFlag.slice('--phaser='.length):PHASER_DIR):null;
 const godot=args.includes('--godot');
 const games=args.filter(a=>a.startsWith('--game='));
 const engine=games[0]?.slice(7);
 const hostFlag=args.find(a=>a.startsWith('--host='));
 const unknown=args.find(a=>a.startsWith('--')&&a!=='--force'&&a!=='--ui'&&a!=='--godot'&&a!==games[0]&&a!==phaserFlag&&a!==hostFlag);
 if(unknown){console.error(`알 수 없는 인자: ${unknown}`);process.exit(2);}
 const repo=args.find(a=>!a.startsWith('--'));
 if(!repo||(phaser!==null&&!phaser)){console.error('사용법: setup.mjs <게임 저장소> [--host=claude|codex|agy|gemini|all] [--force] [--phaser | --phaser=폴더] [--godot | --game=phaser|babylon] [--ui]');process.exit(2);}
 try{
  if(games.length){
   if(games.length!==1||godot||phaser?.toLowerCase()==='game')throw Error('--game 옵션 또는 설치 경로가 충돌합니다');
   checkGame(repo,engine);
  }
  let host=hostFlag?.slice('--host='.length);
  if(host!=='all'){
   const resolved=resolveHost({flag:host});
   if(hostWarning(resolved))console.error('경고: '+hostWarning(resolved)+' (스킬은 .claude/skills에 깜)');
   host=resolved.host;
  }
  console.log(`리드 스킬 위치: ${hostList(host).map(h=>`${HOSTS[h].projectSkills} (${HOSTS[h].label})`).join(', ')}`);
  install(path.resolve(repo),{force,host});
  if(args.includes('--ui')){
   installUI(path.resolve(repo));
   console.log('UI Showcase: '+path.resolve(repo,'ui','index.html'));
  }
  if(phaser){
   installPhaser(path.resolve(repo),{dir:phaser});
   console.log(`\n프로토타입: cd ${phaser} && npm install. 스크린샷 검사에는 저장소 루트에서 npm i -D playwright && npx playwright install chromium`);
  }
  if(engine){
   installGame(path.resolve(repo),engine);
   console.log('웹 본편: cd game && npm install && npm run check');
  }
  if(godot){
   installGodot(path.resolve(repo));
   console.log('\nGodot: 게임 저장소에서 node tools/hfgs/godot-addons.mjs . 로 애드온(godot-ai 포함, uv 필요)을 받고, GODOT_BIN을 Godot 4.7 실행 파일로 두고 node tools/hfgs/godot-check.mjs all. 준비 단계 변경은 첫 작업 전에 커밋할 것');
  }
  console.log('\n'+nextSteps(path.resolve(repo),{force}));
 }catch(e){console.error('오류: '+e.message);process.exit(1);}
}
