// Build a portable skill and a local marketplace from tracked runtime files.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {seal,verify} from './install.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const runtime=['agents','docs','examples','roles','schemas','scripts','skills','templates','tools',
 'game-kinds.json','CHANGELOG.md','GLOSSARY.md','LICENSE','NOTICE.md','package.json','README.md','README.en.md','README.ja.md','SKILL.md'];
function write(base,key,data){
 const file=path.join(base,key);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});
}
export function build(out){
 const target=path.resolve(out);
 const files=execFileSync('git',['ls-files','-z','--',...runtime],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 if(!files.includes('scripts/install.mjs'))throw Error('배포 소스가 Git 인덱스에 없음');
 fs.mkdirSync(target);
 const portable=path.join(target,'portable','hf-game-studio');
 const plugin=path.join(target,'plugins','hf-game-studio');
 for(const key of files){
  const src=path.join(root,key);
  if(!fs.lstatSync(src).isFile()||fs.realpathSync(src)!==src)throw Error('일반 파일만 배포: '+key);
  for(const dir of [portable,plugin]){
   if(dir===plugin&&key.startsWith('agents/'))continue;
   fs.mkdirSync(path.dirname(path.join(dir,key)),{recursive:true});
   fs.copyFileSync(src,path.join(dir,key),fs.constants.COPYFILE_EXCL);
  }
 }
 const {name,version,description}=JSON.parse(fs.readFileSync(path.join(portable,'package.json')));
 const lead=fs.readFileSync(path.join(portable,'SKILL.md'),'utf8')
  .replace('`HFGS`는 이 디렉터리','`HFGS`는 이 파일 기준 두 단계 위의 플러그인 루트(../..)')
  .replaceAll('](docs/','](../../docs/').replaceAll('](skills/','](../../skills/');
 write(plugin,'skills/'+name+'/SKILL.md',lead);
 write(plugin,'skills/'+name+'/agents/openai.yaml',fs.readFileSync(path.join(portable,'agents/openai.yaml'),'utf8'));
 const info={name,version,description};
 write(plugin,'.codex-plugin/plugin.json',{...info,skills:'./skills/',interface:{displayName:'HF Game Studio'}});
 write(plugin,'.claude-plugin/plugin.json',{...info,author:{name:'prentice7725'}});
 fs.copyFileSync(path.join(portable,'agents/icon.svg'),path.join(plugin,'.claude-plugin/icon.svg'));
 const catalog='hf-studio',location='./plugins/'+name;
 write(target,'.agents/plugins/marketplace.json',{name:catalog,interface:{displayName:'HF Studio'},
  plugins:[{name,source:{source:'local',path:location},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'}]});
 write(target,'.claude-plugin/marketplace.json',{name:catalog,owner:{name:'prentice7725'},metadata:{description},plugins:[{...info,source:location}]});
 seal(portable,version);
 verify(portable);
 return {version,marketplace:target,plugin,portable,skills:fs.readdirSync(path.join(plugin,'skills')).length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  if(process.argv.length!==3)throw Error('distribute.mjs OUTPUT_DIRECTORY');
  console.log(JSON.stringify(build(process.argv[2]),null,2));
 }catch(e){console.error(e.message);process.exitCode=2;}
}
