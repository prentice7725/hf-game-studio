import {sealReview} from '../scripts/lib/review-receipt.mjs';
// 작업 컨트롤러 테스트. 예시 작업 파일이 모두 plan을 통과하고, 위험한 입력은 거절되고,
// start(red-first)와 verify(검사·범위·기준 파일 불변)가 실제 git 저장소에서 기대대로 동작하는지 본다.
import {run as runPersistent,runAsync as runPersistentAsync} from '../scripts/persistent.mjs';
import {selectBatch} from '../scripts/lib/parallel.mjs';
import {requireMode} from '../scripts/lib/persistent-host.mjs';
import {reserveStudioCall} from '../scripts/lib/execution.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {plan,start,check,verify,finish,recordEvidence,hold,acTable,pipelineDirectives,loadKinds,roleDirectives,slashPath,reviewCommand,sections,dirtyPaths,hashFiles,inScope,stateFile,LARGE_DOC_BYTES,STUDIO_ROOT} from '../scripts/task.mjs';
import {displayCheck} from '../scripts/lib/checks.mjs';
import {review,reviewInputFromTask} from '../scripts/consult.mjs';
const shown=p=>p.acceptance_commands.map(displayCheck);

const example=name=>JSON.parse(fs.readFileSync(path.join(STUDIO_ROOT,'examples','tasks',name)));
const VERIFIES=['schema','dialogue','assets','screenshot','godot','dotnet'];

// 설계 문서만 있는 폴더(plan용). git은 없다.
function repoWithDocs(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-'));
 fs.mkdirSync(path.join(dir,'design'));
 fs.writeFileSync(path.join(dir,'design','glossary.md'),'# 용어집\n');
 fs.copyFileSync(path.join(STUDIO_ROOT,'templates','design','gdd.md'),path.join(dir,'design','gdd.md'));
 fs.mkdirSync(path.join(dir,'design','refs'));
 fs.writeFileSync(path.join(dir,'design','refs','merc.png'),'');
 return dir;
}
// 커밋이 있는 git 저장소에 설계 템플릿과 검사 도구를 깐 것(start·verify용). 상태는 임시 HFGS_HOME에 둔다.
function gameRepo(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-game-'));
 const git=(...a)=>execFileSync('git',['-C',dir,...a],{stdio:'pipe'});
 git('init','-q');git('config','user.email','t@example.invalid');git('config','user.name','t');
 fs.cpSync(path.join(STUDIO_ROOT,'templates','design'),path.join(dir,'design'),{recursive:true});
 fs.cpSync(path.join(STUDIO_ROOT,'tools'),path.join(dir,'tools','hfgs'),{recursive:true});
 git('add','.');git('commit','-q','-m','init');
 const env={...process.env,CLAUDE_CODE_SESSION_ID:'',HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-5',HFGS_HOME:fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-'))};
 t?.after(()=>{fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(env.HFGS_HOME,{recursive:true,force:true});});
 return {dir,git,env};
}
const ASH='{"version":1,"mercenaries":[{"id":"ash","name":"애쉬","hire_cost":100,"stats":{"might":5,"wits":5,"grit":5}}]}';

test('모든 kind는 owner·verify·역할 파일이 올바르다',()=>{
 for(const [name,k] of Object.entries(loadKinds().kinds)){
  assert.ok(['lead','asset-pipeline'].includes(k.owner),`${name}: owner`);
  assert.ok(k.verify===undefined||VERIFIES.includes(k.verify),`${name}: verify ${k.verify}`);
  assert.ok(k.writer===undefined||k.writer==='argon',`${name}: writer`);
  if(k.role)assert.ok(roleDirectives(k.role).length>0,`${name}: 역할 지시문 없음`);
  assert.ok(!('task_kind' in k)&&!('allowed_actions' in k)&&!('constraints' in k),`${name}: hyperfusion 필드가 남아 있음`);
 }
});

test('예시 작업 파일은 모두 plan을 통과한다',()=>{
 const repo=repoWithDocs();
 for(const f of fs.readdirSync(path.join(STUDIO_ROOT,'examples','tasks')))assert.doesNotThrow(()=>plan(example(f),{repo}),f);
});

test('balance-data: 스키마 검사, @auto 매핑, 읽기 지시, 역할 규칙',()=>{
 const repo=repoWithDocs(),warnings=[];
 const p=plan(example('merc-data.json'),{repo,warn:m=>warnings.push(m)});
 assert.equal(p.owner,'lead');
 assert.equal(p.writer,undefined);
 assert.deepEqual(shown(p),['node tools/hfgs/validate-data.mjs design/schemas/mercenaries.schema.json data/mercenaries.json']);
 assert.deepEqual(p.acceptance_map,{AC1:shown(p)});
 assert.deepEqual(p.criteria_files,['design/schemas/mercenaries.schema.json']);
 assert.ok(p.rules.some(c=>c.startsWith('Role systems-designer:')));
 assert.ok(p.reading.includes('Read in full: design/glossary.md.'));
 assert.ok(p.reading.some(c=>/^Read only these sections of design\/gdd\.md: "규칙" lines \d+-\d+, "수치와 공식" lines \d+-\d+\./.test(c)));
 assert.ok(warnings.some(w=>w.includes('design/world.md')),'없는 문서는 경고');
});

test('balance-data: 계약 데이터 작업은 contracts 스키마 검사 하나이고 화면 작업이 읽는 grain-cart를 만든다',()=>{
 const g=example('contract-data.json'),p=plan(g,{repo:repoWithDocs()});
 assert.equal(p.owner,'lead');
 assert.deepEqual(p.scope,['data/contracts.json']);
 assert.deepEqual(shown(p),['node tools/hfgs/validate-data.mjs design/schemas/contracts.schema.json data/contracts.json']);
 assert.deepEqual(p.criteria_files,['design/schemas/contracts.schema.json']);
 assert.match(g.objective,/grain-cart.*difficulty 3.*check might.*intro_dialogue contract-grain-cart/);
 // 화면 작업(contract-board-ui)이 이 파일을 읽는다. 대사 작업이 만드는 대사 ID와도 맞아야 한다.
 assert.match(fs.readFileSync(path.join(STUDIO_ROOT,'templates','phaser','src','data','load.ts'),'utf8'),/contracts\.json/);
 assert.match(example('contract-intro-dialogue.json').objective,/contract-grain-cart/);
 // 마일스톤 표에서 1번(용병 데이터) 다음에 온다.
 const rows=fs.readFileSync(path.join(STUDIO_ROOT,'examples','milestone-1.md'),'utf8').split(/\r?\n/).filter(l=>/^\| \d+ \|/.test(l));
 assert.match(rows[0],/merc-data\.json/);assert.match(rows[1],/contract-data\.json/);
 assert.equal(rows.length,fs.readdirSync(path.join(STUDIO_ROOT,'examples','tasks')).filter(f=>f.startsWith('contract-')||f.startsWith('merc-')||f.startsWith('sword-')).length-1,'M2 작업(contract-rules-godot) 빼고 모두 표에 있다');
});

test('web-prototype: 계약 게시판 작업은 템플릿이 이미 하는 일(목록·확률)이 아니라 GDD 계약 해결(받기 → 판정 → 장부 → 금화 표시)을 시킨다',()=>{
 const g=example('contract-board-ui.json'),p=plan(g,{repo:repoWithDocs()});
 assert.equal(p.owner,'lead');
 assert.ok(p.scope.includes('prototype/src/rules/guild.ts')&&p.scope.includes('prototype/src/rules/guild.test.ts'));
 assert.equal(g.screenshot.expect_text,'금화');
 assert.match(g.objective,/resolveContract/);assert.match(g.objective,/guild\.ts/);
 assert.equal(p.acceptance_commands.length,2,'Vitest + 스크린샷');
 assert.match(p.acceptance_map.AC1[0],/screenshot\.mjs .*--expect-text "금화"/);
 // red-first가 처음부터 통과하면 안 된다: 템플릿에는 장부도 금화 표시도 없어야 한다(그 구현은 작업이 할 일이다).
 const phaser=path.join(STUDIO_ROOT,'templates','phaser','src');
 assert.ok(!fs.existsSync(path.join(phaser,'rules','guild.ts')),'템플릿에 guild.ts를 미리 넣지 않는다');
 for(const f of ['ui/hud.ts','main.ts','scenes/ContractBoardScene.ts'])assert.ok(!fs.readFileSync(path.join(phaser,f),'utf8').includes('금화'),`${f}에 금화 표시가 미리 있으면 red-first가 통과한다`);
});

test('narrative: Argon 작가 brief와 dialogue-to-dtl --check 하나',()=>{
 const p=plan(example('contract-intro-dialogue.json'),{repo:repoWithDocs()});
 assert.equal(p.owner,'lead');
 assert.equal(p.writer,'argon');
 assert.deepEqual(shown(p),['node tools/hfgs/dialogue-to-dtl.mjs data/dialogue/contract-grain-cart.json --schema design/schemas/dialogue.schema.json --check']);
 assert.deepEqual(p.acceptance_map,{AC1:shown(p),AC2:shown(p)});
 assert.deepEqual(p.criteria_files,['design/schemas/dialogue.schema.json','design/glossary.md']);
 assert.equal(p.write_brief.format,'json');
 assert.match(p.write_brief.structure,/design\/schemas\/dialogue\.schema\.json/);
 assert.match(p.write_brief.style,/^Role writer:/);
 assert.deepEqual(p.write_brief.context_docs,['design/glossary.md','design/gdd.md']);
 // 수용 기준이 brief에 들어가야 작가가 "accept and refuse choices" 같은 요구를 본다(마일스톤 1 실측).
 assert.deepEqual(p.write_brief.success_criteria,p.success_criteria);
 assert.ok(p.write_brief.success_criteria.some(c=>/accept and refuse/.test(c)));
});

test('narrative: 용어집은 검사 기준이라 범위 안에 못 두고, glossary를 적으면 --glossary로 넘긴다',()=>{
 const repo=repoWithDocs(),g=example('contract-intro-dialogue.json');
 assert.throws(()=>plan({...g,scope:{paths:[...g.scope.paths,'design/glossary.md']}},{repo}),/design\/glossary\.md\)이 scope\.paths에 있음/);
 assert.throws(()=>plan({...g,glossary:'design/cast.md',scope:{paths:[...g.scope.paths,'design/cast.md']}},{repo}),/design\/cast\.md\)이 scope\.paths에 있음/);
 assert.throws(()=>plan({...g,expect:{'/id':'x'}},{repo}),/expect는 schema 검사 작업/);
 const p=plan({...g,glossary:'design/cast.md'},{repo});
 assert.match(shown(p)[0],/ --glossary design\/cast\.md --check$/);
 assert.ok(p.criteria_files.includes('design/cast.md'));
});

test('narrative: writer "none"은 작가 brief를 빼고, dtl_dir는 .dtl 비교(--compare)를 더한다',()=>{
 const repo=repoWithDocs(),g=example('contract-intro-dialogue.json');
 const p=plan({...g,writer:'none',dtl_dir:'dialogue'},{repo});
 assert.equal(p.writer,undefined);
 assert.equal(p.write_brief,undefined);
 assert.match(shown(p)[0],/ --check --out-dir dialogue --compare$/);
 assert.throws(()=>plan({...g,writer:'codex'},{repo}),/writer는 "none"만/);
 assert.throws(()=>plan({...g,dtl_dir:''},{repo}),/dtl_dir는/);
});

test('inScope: 범위 안 파일 곁의 Godot .uid·.import는 같이 범위로 본다',()=>{
 const allowed=['scripts/main.gd','assets/ash.png'];
 assert.ok(inScope('scripts/main.gd.uid',allowed)&&inScope('assets/ash.png.import',allowed)&&inScope('scripts/main.gd',allowed));
 assert.ok(!inScope('scripts/other.gd.uid',allowed)&&!inScope('project.godot',allowed));
});

test('art-image: asset_pipeline 필수, 매니페스트 검사는 파일별 --only, 리드에게 주는 MCP 절차',()=>{
 const warnings=[],p=plan(example('merc-portrait-pipeline.json'),{repo:repoWithDocs(),warn:m=>warnings.push(m)});
 assert.equal(p.owner,'asset-pipeline');
 assert.deepEqual(shown(p),['node tools/hfgs/check-assets.mjs design/asset-manifest.json --only assets/portraits/merc-ash.png']);
 for(const d of pipelineDirectives({project_id:'merc-guild',output_class:'NONPIXEL_IMAGE'},{classes:['NONPIXEL_IMAGE']}))assert.ok(p.rules.includes(d));
 assert.ok(p.rules.some(c=>c.includes('project_id "merc-guild", requested_output_type "NONPIXEL_IMAGE"')));
 assert.ok(p.rules.some(c=>c.includes('stop and ask the user')),'일꾼 표현(needs_decision)이 아니라 리드에게 말한다');
 assert.ok(!warnings.some(w=>/Luna|executor/.test(w)),'일꾼 배치 경고는 없다');
 const {asset_pipeline,...without}=example('merc-portrait-pipeline.json');
 assert.throws(()=>plan(without,{repo:repoWithDocs()}),/art-image 작업은 asset_pipeline이 필요함.*그림을 그릴 수 없어/);
});

test('asset_pipeline 폴링: STARTING과 RUNNING을 모두 기다린다',()=>{
 const poll=pipelineDirectives({project_id:'a',output_class:'NONPIXEL_IMAGE'},{classes:['NONPIXEL_IMAGE']}).find(d=>d.includes('asset_inspect_run until'));
 assert.match(poll,/no longer STARTING or RUNNING/);
});

test('sfx: asset_pipeline 필수, WAV 매니페스트 검사, 길이 전달',()=>{
 const p=plan(example('sword-swing-sfx.json'),{repo:repoWithDocs()});
 assert.equal(p.owner,'asset-pipeline');
 assert.deepEqual(shown(p),['node tools/hfgs/check-assets.mjs design/asset-manifest.json --only assets/sfx/sword-swing.wav']);
 assert.ok(p.rules.some(c=>c.startsWith('Role sound-designer:')));
 assert.ok(p.rules.some(c=>c.includes('requested_output_type "SFX", duration_seconds 1.5')));
 assert.ok(p.rules.some(c=>c.includes('Only AUDIO_WAV')));
 assert.doesNotMatch(p.rules.join(' '),/copy the produced/);
 const {asset_pipeline,...without}=example('sword-swing-sfx.json');
 assert.throws(()=>plan(without,{repo:repoWithDocs()}),/sfx 작업은 asset_pipeline이 필요함.*소리를 합성/);
 const sp=example('sword-swing-sfx.json');
 assert.throws(()=>plan({...sp,asset_pipeline:{...sp.asset_pipeline,workflow_id:'codex_imagegen',reference_image:'design/refs/merc.png'}},{repo:repoWithDocs()}),/이미지 작업에만/);
});

test('asset_pipeline: 종류별 output_class만 허용하고 PIXEL_STATIC은 경고',()=>{
 const g=example('merc-portrait-pipeline.json'),s=example('sword-swing-sfx.json'),repo=repoWithDocs();
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:'a',output_class:'SFX'}},{repo}),/NONPIXEL_IMAGE, PIXEL_STATIC 중 하나: SFX/);
 assert.throws(()=>plan({...s,asset_pipeline:{project_id:'a',output_class:'NONPIXEL_IMAGE'}},{repo}),/SFX 중 하나/);
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:'a',output_class:'NONPIXEL_IMAGE',duration_seconds:1}},{repo}),/SFX에만/);
 for(const d of [0,-1,'2',null])assert.throws(()=>plan({...s,asset_pipeline:{...s.asset_pipeline,duration_seconds:d}},{repo}),/0보다 큰/);
 const warnings=[];
 const pixel=plan({...g,asset_pipeline:{project_id:'a',output_class:'PIXEL_STATIC'}},{repo,warn:m=>warnings.push(m)});
 assert.match(pixel.rules.join(' '),/resolution null.*krea2_pixel64.*\[64,64\].*No --from/);
 assert.ok(warnings.some(w=>w.includes('Pixel Gate')&&w.includes('--from 금지')));
});

test('asset_pipeline: 쓸 수 없는 작업, 잘못된 project_id, 모르는 필드는 거절',()=>{
 const g=example('merc-portrait-pipeline.json'),ok={output_class:'NONPIXEL_IMAGE'},repo=repoWithDocs();
 assert.throws(()=>plan({...example('merc-data.json'),asset_pipeline:{project_id:'a',...ok}},{repo}),/art-image·art-edit·sfx 작업에만/);
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:'../x',...ok}},{repo}),/project_id/);
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:'a'}},{repo}),/output_class/);
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:'a',...ok,workflow_id:'grok_imagine'}},{repo}),/지원하지 않는 asset_pipeline.workflow_id/);
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:'a',...ok,provider:'codex'}},{repo}),/알 수 없는 필드: provider/);
 assert.throws(()=>plan({...g,asset_pipeline:'merc-guild'},{repo}),/형식/);
});

test('art-edit: 참조 이미지와 workflow_id가 필수이고, 참조는 검사 기준 파일이다',()=>{
 const repo=repoWithDocs(),g=example('merc-portrait-variant.json'),ap=g.asset_pipeline;
 const p=plan(g,{repo});
 const rules=p.rules.join(' ');
 assert.match(rules,/workflow_id "codex_imagegen"/);
 assert.match(rules,/--allow-experimental only when the user explicitly approves the named workflow/);
 assert.doesNotMatch(rules,/allow_experimental[" ]*[:=] *true|copy the produced/);
 for(const expected of ['assets.mjs generate','assets.mjs status','Never resubmit','UNKNOWN','TRANSPARENT_DELIVERY','--from FILE --conversion','--approved --sha256 HASH','game_ready=false'])assert.ok(rules.includes(expected),expected);
 assert.ok(p.rules.some(c=>c.includes(`reference_image "${path.join(repo,'design','refs','merc.png')}"`)));
 assert.ok(p.criteria_files.includes('design/refs/merc.png'));
 assert.throws(()=>plan({...g,asset_pipeline:{project_id:ap.project_id,output_class:ap.output_class}},{repo}),/art-edit 작업은 asset_pipeline\.reference_image/);
 assert.throws(()=>plan({...g,asset_pipeline:{...ap,workflow_id:undefined}},{repo}),/workflow_id가 필요/);
 assert.throws(()=>plan({...g,asset_pipeline:{...ap,reference_image:'design/refs/none.png'}},{repo}),/reference_image가 없음/);
 assert.throws(()=>plan({...g,asset_pipeline:{...ap,reference_image:path.join(repo,'design','refs','merc.png')}},{repo}),/상대 경로/);
 assert.throws(()=>plan({...g,scope:{paths:[...g.scope.paths,ap.reference_image]}},{repo}),/범위 밖에 둘 것/);
 assert.throws(()=>plan({...g,asset_pipeline:{...ap,workflow_id:'Codex ImageGen'}},{repo}),/워크플로 ID/);
});

test('web-prototype: 서버는 검사 도구가 직접 띄우고, 공백·# 있는 인자는 따옴표로 감싸고, Vitest는 따로 돈다',()=>{
 const p=plan(example('contract-board-ui.json'),{repo:repoWithDocs()});
 assert.equal(p.owner,'lead');
 assert.deepEqual(shown(p),['npm --prefix prototype test','node tools/hfgs/screenshot.mjs --serve "npm --prefix prototype run dev:check -- --port {HFGS_PORT}" --url "http://localhost:5173?seed=hfgs" --selector "#hud" --expect-text "금화" --name M1-T7-contract-board']);
 assert.deepEqual(p.acceptance_map,{AC1:[shown(p)[1]],AC3:[shown(p)[0]]});
 const g=example('contract-board-ui.json');
 delete g.screenshot.serve;
 assert.throws(()=>plan(g,{repo:repoWithDocs()}),/serve가 없음/);
 g.screenshot.url='https://example.com/game';
 assert.doesNotThrow(()=>plan(g,{repo:repoWithDocs()}),'원격 주소는 serve 없이 허용');
});

test('expect는 --expect 인자로 들어가고, 이미 있는 파일을 형식 검사만으로 고치면 red-first 경고',()=>{
 const repo=repoWithDocs(),warnings=[];
 const p=plan({...example('merc-data.json'),expect:{'/mercenaries/[id=ash]/hire_cost':120,'/mercenaries/[id=ash]/name':'애쉬'}},{repo});
 assert.equal(shown(p)[0],'node tools/hfgs/validate-data.mjs design/schemas/mercenaries.schema.json data/mercenaries.json --expect "/mercenaries/[id=ash]/hire_cost=120" --expect "/mercenaries/[id=ash]/name=\\"애쉬\\""');
 assert.throws(()=>plan({...example('merc-data.json'),expect:{'hire_cost':1}},{repo}),/\/로 시작/);
 fs.mkdirSync(path.join(repo,'data'));
 fs.writeFileSync(path.join(repo,'data','mercenaries.json'),'{}');
 plan(example('merc-data.json'),{repo,warn:m=>warnings.push(m)});
 assert.ok(warnings.some(w=>w.includes('ACCEPTANCE_ALREADY_GREEN')));
 warnings.length=0;
 plan({...example('merc-data.json'),expect:{'/version':2}},{repo,warn:m=>warnings.push(m)});
 assert.ok(!warnings.some(w=>w.includes('ACCEPTANCE_ALREADY_GREEN')),'expect가 있으면 경고하지 않음');
});

test('필수 입력·AC 형식·검사 기준 범위를 확인한다',()=>{
 const g=example('merc-data.json'),repo=repoWithDocs();
 assert.throws(()=>plan({...g,schema:undefined},{repo}),/schema가 필요/);
 assert.throws(()=>plan({...g,kind:'audio'},{repo}),/알 수 없는 kind/);
 assert.throws(()=>plan({...g,success_criteria:['데이터를 만든다']},{repo}),/AC1/);
 assert.throws(()=>plan({...g,acceptance_map:{AC9:['@auto']}},{repo}),/success_criteria에 없음/);
 assert.throws(()=>plan({...g,scope:{paths:[...g.scope.paths,g.schema]}},{repo}),/scope\.paths에 있음/);
 assert.ok(!plan({...g,role:null},{repo}).rules.some(c=>c.startsWith('Role ')),'role:null이면 역할 규칙을 넣지 않는다');
});

test('slashPath·reviewCommand·sections',()=>{
 assert.equal(slashPath('C:\\workspace\\merc-guild'),'C:/workspace/merc-guild');
 assert.equal(slashPath('/home/u/g'),'/home/u/g');
 // 리뷰 명령은 작업 ID만 넘긴다. 기준·검사를 인자로 풀지 않으므로 붙여 넣는 셸이 바꿀 것이 없다.
 assert.equal(reviewCommand('M1-T2',{studio:'C:\\Users\\u\\.claude\\skills\\hf-game-studio'}),'node C:/Users/u/.claude/skills/hf-game-studio/scripts/consult.mjs review --task M1-T2');
 assert.equal(reviewCommand('t',{studio:'C:\\work space\\hfgs'}),'node "C:/work space/hfgs/scripts/consult.mjs" review --task t');
 const t='# A\n\n## B\ntext\n```\n# not\n```\n### C\n## D\nx\n';
 assert.deepEqual(sections(t).map(x=>[x.title,x.start,x.end]),[['A',1,10],['B',3,8],['C',8,8],['D',9,10]]);
});

test('context_sections: 실제 줄 범위, 없는 섹션·문서·형식 거절, 큰 문서 경고',()=>{
 const repo=repoWithDocs(),g=example('merc-data.json'),gdd=fs.readFileSync(path.join(repo,'design','gdd.md'),'utf8');
 const want=sections(gdd).find(x=>x.title==='수치와 공식');
 const p=plan({...g,context_docs:[],context_sections:{'design/gdd.md':['수치와 공식']}},{repo});
 assert.ok(p.reading.some(c=>c.includes(`"수치와 공식" lines ${want.start}-${want.end}`)));
 assert.ok(!p.reading.some(c=>c.startsWith('Read in full')));
 assert.throws(()=>plan({...g,context_sections:{'design/gdd.md':['없는 섹션']}},{repo}),/"없는 섹션" 섹션이 없음.*수치와 공식/);
 assert.throws(()=>plan({...g,context_sections:{'design/none.md':['A']}},{repo}),/문서가 없음/);
 assert.throws(()=>plan({...g,context_sections:{'design/gdd.md':'규칙'}},{repo}),/형식/);
 const warnings=[];
 fs.writeFileSync(path.join(repo,'design','world.md'),'# 세계관\n'+'가'.repeat(LARGE_DOC_BYTES));
 const big=plan({...g,context_sections:undefined},{repo,warn:m=>warnings.push(m)});
 assert.ok(big.reading.some(c=>c.startsWith('design/world.md is large')&&c.includes('Never read the whole file')));
 assert.ok(warnings.some(w=>w.includes('design/world.md')&&w.includes('context_sections')));
});

// ── start / verify: 실제 git 저장소 ──

test('start: 새 파일을 만드는 작업은 red-first를 통과하고 작업 전 상태를 기록한다',t=>{
 const {dir,env}=gameRepo(t);
 const {state,file}=start(example('merc-data.json'),{repo:dir,env});
 assert.equal(file,stateFile('M1-T1-merc-data',env));
 assert.deepEqual(state.baseline.red,['node tools/hfgs/validate-data.mjs design/schemas/mercenaries.schema.json data/mercenaries.json']);
 assert.deepEqual(state.dirty_before,{});
 assert.ok(/^[0-9a-f]{64}$/.test(state.criteria_before['design/schemas/mercenaries.schema.json']));
 assert.throws(()=>start(example('merc-data.json'),{repo:dir,env}),/이미 시작한 작업/);
 assert.doesNotThrow(()=>start(example('merc-data.json'),{repo:dir,env,restart:true}));
});

test('start: 이미 통과하는 검사는 ACCEPTANCE_ALREADY_GREEN, expect나 baseline_green이면 진행',t=>{
 const {dir,git,env}=gameRepo(t);
 fs.mkdirSync(path.join(dir,'data'));fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 git('add','.');git('commit','-q','-m','ash');
 assert.throws(()=>start(example('merc-data.json'),{repo:dir,env}),/ACCEPTANCE_ALREADY_GREEN/);
 const expect={...example('merc-data.json'),expect:{'/mercenaries/[id=ash]/hire_cost':120}};
 assert.equal(start(expect,{repo:dir,env}).state.baseline.red.length,1,'바뀔 값을 적으면 수정 전에는 실패');
 const warnings=[];
 const s=start({...example('merc-data.json'),task_id:'refactor',baseline_green:'형식만 바꾸는 리팩터'},{repo:dir,env,warn:m=>warnings.push(m)});
 assert.equal(s.state.baseline.green_reason,'형식만 바꾸는 리팩터');
 assert.ok(warnings.some(w=>w.includes('처음부터 통과')));
});

test('start: 돌릴 수 없는 검사(exit 2·실행 파일 없음)는 red로 치지 않고 ACCEPTANCE_BROKEN으로 거절한다',t=>{
 const {dir,env}=gameRepo(t);
 const typo=['node','tools/hfgs/validate-data.mjs','design/schemas/오타.schema.json','data/mercenaries.json'];
 const task={...example('merc-data.json'),acceptance_commands:[typo,['no-such-tool-hfgs','--x']]};
 assert.throws(()=>start(task,{repo:dir,env}),e=>/ACCEPTANCE_BROKEN/.test(e.message)&&/\[exit 2\]/.test(e.message)&&/오타\.schema\.json/.test(e.message)&&/no-such-tool-hfgs/.test(e.message));
 assert.equal(fs.existsSync(stateFile('M1-T1-merc-data',env)),false,'거절하면 작업 기록을 남기지 않는다');
 // 작업이 만들 데이터 파일이 없는 것(exit 1)은 그대로 red다.
 assert.equal(start(example('merc-data.json'),{repo:dir,env}).state.baseline.red.length,1);
});

test('verify: 검사 통과 + 범위 안 변경이면 통과하고 리뷰 명령을 준다',t=>{
 const {dir,env}=gameRepo(t),task=example('merc-data.json');
 assert.throws(()=>verify(task,{repo:dir,env}),/시작 기록이 없음/);
 const {state}=start(task,{repo:dir,env});
 fs.mkdirSync(path.join(dir,'data'));fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 const warnings=[],r=verify(task,{repo:dir,env,warn:m=>warnings.push(m)});
 assert.equal(r.ok,true,JSON.stringify(r.errors)+JSON.stringify(r.failed));
 assert.ok(!warnings.some(w=>w.includes('ACCEPTANCE_ALREADY_GREEN')),'verify에서는 red-first 경고를 내지 않는다');
 assert.deepEqual(r.changed,['data/mercenaries.json']);
 assert.deepEqual(r.ac.map(a=>a.status),['pass','manual']);
 assert.match(r.review_command,/consult\.mjs review --task M1-T1-merc-data$/);
 // 리뷰가 읽을 것: verify 때의 plan(수용 기준·인자 배열 검사)과 기준 커밋.
 const saved=JSON.parse(fs.readFileSync(stateFile(task.task_id,env),'utf8'));
 assert.equal(saved.verify.ok,true);
 assert.equal(saved.verify.base,state.head);
 assert.deepEqual(saved.plan.acceptance_commands,r.plan.acceptance_commands);
 assert.ok(Array.isArray(saved.plan.acceptance_commands[0]));
 assert.throws(()=>start(task,{repo:dir,env}),/이미 끝난 작업/);
});

test('verify: 검사 실패, 범위 밖 변경, 검사 기준 파일 변경을 각각 잡는다',t=>{
 const {dir,env}=gameRepo(t),task=example('merc-data.json');
 start(task,{repo:dir,env});
 fs.mkdirSync(path.join(dir,'data'));
 fs.writeFileSync(path.join(dir,'data','mercenaries.json'),'{"version":1,"mercenaries":[]}');
 let r=verify(task,{repo:dir,env});
 assert.equal(r.ok,false);
 assert.equal(r.failed.length,1);
 assert.deepEqual(r.ac.map(a=>a.status),['fail','manual']);
 fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 fs.writeFileSync(path.join(dir,'src.js'),'x');
 r=verify(task,{repo:dir,env});
 assert.equal(r.failed.length,0);
 assert.match(r.errors.join('\n'),/범위 밖 변경: src\.js/);
 assert.throws(()=>verify({...task,allow_out_of_scope:['src.js']},{repo:dir,env}),/PLAN_CHANGED/);
 fs.rmSync(path.join(dir,'src.js'));
 fs.appendFileSync(path.join(dir,'design','schemas','mercenaries.schema.json'),'\n');
 r=verify(task,{repo:dir,env});
 assert.match(r.errors.join('\n'),/검사 기준 파일이 바뀜: design\/schemas\/mercenaries\.schema\.json/);
});

test('verify: 작업 전부터 바뀌어 있던 파일은 더 바뀌었을 때만 이 작업의 변경으로 본다',t=>{
 const {dir,env}=gameRepo(t),task=example('merc-data.json'),warnings=[];
 fs.writeFileSync(path.join(dir,'notes.md'),'before');
 start(task,{repo:dir,env,warn:m=>warnings.push(m)});
 assert.ok(warnings.some(w=>w.includes('범위 밖의 커밋 안 된 변경 1개')&&w.includes('notes.md')),'리뷰 diff에 섞이니 먼저 커밋하라고 알린다');
 fs.mkdirSync(path.join(dir,'data'));fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 assert.equal(verify(task,{repo:dir,env}).ok,true,'그대로면 범위 밖이 아니다');
 fs.writeFileSync(path.join(dir,'notes.md'),'after');
 assert.match(verify(task,{repo:dir,env}).errors.join('\n'),/범위 밖 변경: notes\.md/);
});

test('check·acTable·dirtyPaths·hashFiles',t=>{
 const {dir,git,env}=gameRepo(t),task=example('merc-data.json');
 assert.equal(check(task,{repo:dir}).ok,false);
 fs.mkdirSync(path.join(dir,'data'));fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 assert.equal(check(task,{repo:dir}).ok,true);
 fs.writeFileSync(path.join(dir,'한글 이름.txt'),'x');
 git('mv','design/world.md','design/세계관.md');
 const dirty=dirtyPaths(dir);
 assert.ok(dirty.includes('한글 이름.txt')&&dirty.includes('design/세계관.md')&&dirty.includes('design/world.md'),JSON.stringify(dirty));
 assert.deepEqual(hashFiles(dir,['none.txt']),{'none.txt':null});
 const p=plan(task,{repo:dir});
 assert.deepEqual(acTable(p,[{command:shown(p)[0],exit_code:0}]).map(a=>a.status),['pass','manual']);
 assert.deepEqual(acTable({...p,acceptance_map:undefined},[]).map(a=>a.status),['manual','manual']);
});

test('acceptance_commands: 문자열이나 인자 배열, acceptance_map은 표시 문자열이나 같은 배열로 가리킨다',()=>{
 const repo=repoWithDocs();
 const oneLiner=['node','-e','const fs=require("fs");process.exit(fs.existsSync("dialogue/a.dch")?0:1)'];
 const base={...example('merc-data.json'),acceptance_commands:['npm test',oneLiner]};
 const p=plan({...base,acceptance_map:{AC1:[oneLiner,'@auto']}},{repo});
 assert.deepEqual(p.acceptance_commands[1],oneLiner,'배열은 그대로 둔다');
 assert.deepEqual(p.acceptance_map.AC1,[displayCheck(oneLiner),shown(p)[2]]);
 assert.deepEqual(plan({...base,acceptance_map:{AC1:[displayCheck(oneLiner)]}},{repo}).acceptance_map.AC1,[displayCheck(oneLiner)]);
 // 표시가 같은 검사는 한 번만 돈다.
 assert.equal(plan({...base,acceptance_commands:[p.acceptance_commands[2]]},{repo}).acceptance_commands.length,1);
 for(const bad of [[[]],[['']],[[1]],['  '],'npm test'])assert.throws(()=>plan({...base,acceptance_commands:bad},{repo}),/acceptance_commands/,JSON.stringify(bad));
});

test('godot-code: godot-check all이 자동 검사, Godot 템플릿의 contract_rules.gd가 범위',()=>{
 const repo=repoWithDocs(),p=plan(example('contract-rules-godot.json'),{repo});
 assert.equal(p.owner,'lead');
 assert.deepEqual(shown(p),['node tools/hfgs/godot-check.mjs all']);
 assert.deepEqual(p.acceptance_map,{AC1:shown(p)});
 assert.ok(p.rules.some(r=>r.includes('identical to the web prototype')));
 const sub=plan({...example('contract-rules-godot.json'),godot_project:'godot'},{repo});
 assert.deepEqual(shown(sub),['node tools/hfgs/godot-check.mjs all --project godot']);
 assert.equal(loadKinds().kinds['godot-scene'].verify,'godot');
});

test('godot-scene: schema·expect가 있으면 데이터 검사를 자동으로 만들고, test/ 아래 시나리오 JSON은 데이터로 보지 않는다',()=>{
 const repo=repoWithDocs();
 const task={task_id:'board',kind:'godot-scene',objective:'x',success_criteria:['AC1: x'],
  scope:{paths:['scripts/main.gd','data/mercenaries.json','test/playtest/accept.json']},
  schema:'design/schemas/mercenaries.schema.json',expect:{'/mercenaries/0/portrait':'assets/portraits/merc-ash.png'},
  no_visual_check:'데이터 검사 자동 생성만 보는 사례'};
 const p=plan(task,{repo});
 assert.equal(shown(p)[0],'node tools/hfgs/validate-data.mjs design/schemas/mercenaries.schema.json data/mercenaries.json --expect "/mercenaries/0/portrait=\\"assets/portraits/merc-ash.png\\""');
 assert.equal(shown(p)[1],'node tools/hfgs/godot-check.mjs all');
 assert.throws(()=>plan({...task,schema:undefined},{repo}),/expect에는 schema가 필요함/);
 // 자동 검사는 인자 배열이라 셸·따옴표를 거치지 않는다. 셸이 바꾸던 글자($, 백틱, &, %이름%)도 그대로 도구에 간다.
 for(const v of ['$HOME','a`b`','%USERNAME%','A&B','50% 할인','큰 "따옴표"'])
  assert.deepEqual(plan({...task,expect:{'/mercenaries/0/name':v}},{repo}).acceptance_commands[0].slice(-2),['--expect',`/mercenaries/0/name=${JSON.stringify(v)}`],v);
 assert.throws(()=>plan({...task,scope:{paths:['scripts/main.gd']}},{repo}),/schema 검사 대상 JSON이 없음/);
});

test('hold: 막힌 작업을 보류로 남기고, verify·start는 --restart 전까지 거절한다',t=>{
 const {dir,env}=gameRepo(t),task=example('merc-data.json');
 assert.throws(()=>hold(task,{reason:'x',env}),/시작 기록이 없음/);
 start(task,{repo:dir,env});
 assert.throws(()=>hold(task,{env}),/--reason/);
 const {state}=hold(task,{reason:'asset-pipeline 생성 크기 버그',env});
 assert.equal(state.held.reason,'asset-pipeline 생성 크기 버그');
 assert.throws(()=>start(task,{repo:dir,env}),/보류한 작업\(asset-pipeline 생성 크기 버그/);
 assert.throws(()=>verify(task,{repo:dir,env}),/보류한 작업/);
 assert.equal(start(task,{repo:dir,env,restart:true}).state.held,undefined);
});

test('verify --base: 리뷰 기준을 시작 커밋 뒤의 커밋으로 바꾸고, 이어지지 않은 커밋은 거절한다',t=>{
 const {dir,git,env}=gameRepo(t),task=example('merc-data.json');
 const first=git('rev-parse','HEAD').toString().trim();
 fs.writeFileSync(path.join(dir,'prep.md'),'prep\n');git('add','.');git('commit','-q','-m','prep');
 const {state}=start(task,{repo:dir,env});
 fs.writeFileSync(path.join(dir,'tools','hfgs','note.md'),'x\n');git('add','.');git('commit','-q','-m','tools');
 const tools=git('rev-parse','HEAD').toString().trim();
 fs.mkdirSync(path.join(dir,'data'));fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 const savedBase=()=>JSON.parse(fs.readFileSync(stateFile(task.task_id,env),'utf8')).verify.base;
 verify(task,{repo:dir,env});
 assert.equal(savedBase(),state.head);
 verify(task,{repo:dir,env,base:'HEAD'});
 assert.equal(savedBase(),tools);
 // 시작 커밋보다 앞선 커밋을 주면 리뷰 diff에 작업과 무관한 변경(prep.md)이 섞인다.
 assert.throws(()=>verify(task,{repo:dir,env,base:first}),/시작 커밋.*이어진 커밋이 아님/);
 assert.throws(()=>verify(task,{repo:dir,env,base:'nope'}),/rev-parse/);
});

// ── 정적 검사(M1)·구조 검사 자동 연결(M2)·화면 검사(M4) ──

// gameRepo에 코드 작업. 수용 검사는 out.txt가 생기면 통과하는 테스트다(red-first).
const node=code=>['node','-e',code];
const RED=node("process.exit(require('fs').existsSync('out.txt')?0:1)");
const codeTask=(over={})=>({task_id:'static-t',kind:'code',objective:'x',scope:{paths:['out.txt']},success_criteria:['AC1: out.txt'],acceptance_commands:[RED],...over});
const STRUCTURE='node tools/hfgs/check-structure.mjs design/structure.json';

test('모든 kind의 static·visual_check는 아는 이름이다',()=>{
 for(const [name,k] of Object.entries(loadKinds().kinds)){
  for(const s of k.static??[])assert.ok(['typecheck','gameCheck','structure'].includes(s),`${name}: static ${s}`);
  assert.ok(k.visual_check===undefined||['screenshot','godot'].includes(k.visual_check),`${name}: visual_check`);
 }
});

test('정적 검사: 조건이 맞을 때만 자동으로 만들고, 설정 파일은 검사 기준 파일이 된다',()=>{
 const repo=repoWithDocs();
 assert.deepEqual(plan(example('merc-data.json'),{repo}).static_commands,[],'자동 정적 검사가 없는 종류');
 assert.deepEqual(plan(codeTask(),{repo}).static_commands,[],'design/structure.json이 없으면 만들지 않는다');
 fs.copyFileSync(path.join(STUDIO_ROOT,'templates','design','structure.json'),path.join(repo,'design','structure.json'));
 const p=plan(codeTask(),{repo});
 assert.deepEqual(p.static_commands.map(displayCheck),[STRUCTURE]);
 assert.deepEqual(p.criteria_files,['design/structure.json']);
 assert.throws(()=>plan(codeTask({scope:{paths:['out.txt','design/structure.json']}}),{repo}),/검사 기준 파일\(design\/structure\.json\)이 scope\.paths에 있음/);
 // web-prototype: prototype/package.json에 typecheck 스크립트가 있을 때만 타입 검사를 더한다.
 const web=example('contract-board-ui.json');
 assert.deepEqual(plan(web,{repo}).static_commands.map(displayCheck),[STRUCTURE]);
 fs.cpSync(path.join(STUDIO_ROOT,'templates','phaser'),path.join(repo,'prototype'),{recursive:true});
 const w=plan(web,{repo});
 assert.deepEqual(w.static_commands.map(displayCheck),['npm --prefix prototype run typecheck',STRUCTURE]);
 assert.deepEqual(w.criteria_files,['prototype/tsconfig.json','design/structure.json']);
});

test('정적 검사: static_commands·static_config·static_off 형식과 끄기',()=>{
 const repo=repoWithDocs();
 fs.copyFileSync(path.join(STUDIO_ROOT,'templates','design','structure.json'),path.join(repo,'design','structure.json'));
 const lint=['npx','eslint','src'];
 const p=plan(codeTask({static_commands:[lint],static_config:['eslint.config.js']}),{repo});
 assert.deepEqual(p.static_commands.map(displayCheck),['npx eslint src',STRUCTURE],'적은 것 + 자동 검사');
 assert.deepEqual(p.criteria_files,['eslint.config.js','design/structure.json']);
 assert.throws(()=>plan(codeTask({static_config:['eslint.config.js'],scope:{paths:['out.txt','eslint.config.js']}}),{repo}),/scope\.paths에 있음/);
 assert.throws(()=>plan(codeTask({static_commands:[]}),{repo}),/static_off에 이유/);
 const off=plan(codeTask({static_commands:[],static_off:'템플릿을 아직 깔지 않은 저장소'}),{repo});
 assert.deepEqual(off.static_commands,[]);
 assert.equal(off.static_off,'템플릿을 아직 깔지 않은 저장소');
 assert.deepEqual(off.criteria_files,[],'끈 자동 검사의 설정 파일은 기준 파일이 아니다');
 assert.throws(()=>plan(codeTask({static_off:'x'}),{repo}),/static_off는 "static_commands": \[\]와 함께/);
 assert.throws(()=>plan(codeTask({static_commands:'npm run lint'}),{repo}),/static_commands는 배열/);
 assert.throws(()=>plan(codeTask({static_commands:[[]]}),{repo}),/static_commands: 수용 검사는/);
 assert.throws(()=>plan(codeTask({static_config:['/abs/x.json']}),{repo}),/static_config/);
 assert.throws(()=>plan(codeTask({static_commands:[RED]}),{repo}),/정적 검사와 수용 검사에 모두 있음/);
});

test('start: 정적 검사가 시작 전에 실패·고장·파일 변경이면 각각의 코드로 거절하고, 통과하면 기록한다',t=>{
 const {dir,env}=gameRepo(t);
 const reject=(cmd,re)=>{
  assert.throws(()=>start(codeTask({static_commands:[cmd]}),{repo:dir,env}),re);
  assert.equal(fs.existsSync(stateFile('static-t',env)),false,'거절하면 작업 기록을 남기지 않는다');
 };
 reject(node("console.log('type error in a.ts');process.exit(1)"),e=>/STATIC_BASELINE_FAILING/.test(e.message)&&/type error in a\.ts/.test(e.message));
 reject(node('process.exit(2)'),/STATIC_BROKEN/);
 reject(['no-such-linter-hfgs'],/STATIC_BROKEN/);
 reject(node("require('fs').writeFileSync('fixed.txt','x')"),/STATIC_DIRTY: 정적 검사가 파일을 바꿈\(fixed\.txt\)/);
 fs.rmSync(path.join(dir,'fixed.txt'));
 const ok=node('process.exit(0)');
 const {state}=start(codeTask({static_commands:[ok]}),{repo:dir,env});
 // gameRepo에는 design/structure.json(템플릿)이 있어 구조 검사도 자동으로 돈다. 규칙 폴더가 아직 없으니 통과한다.
 assert.deepEqual(state.static_baseline.map(r=>[r.command,r.exit_code]),[[displayCheck(ok),0],[STRUCTURE,0]]);
 assert.deepEqual(state.baseline.red,[displayCheck(RED)]);
});

test('start: 정적 검사는 red-first를 대신하지 않는다',t=>{
 const {dir,env}=gameRepo(t);
 assert.throws(()=>start(codeTask({acceptance_commands:[node('process.exit(0)')],static_commands:[node('process.exit(0+0)')]}),{repo:dir,env}),/ACCEPTANCE_ALREADY_GREEN/);
});

test('check·verify: 정적 검사가 실패하면 수용 검사도 돌려 함께 보여 주고, verify는 통과가 아니다',t=>{
 const {dir,env}=gameRepo(t);
 const gate=node("process.exit(require('fs').existsSync('broken.flag')?1:0)");
 const task=codeTask({static_commands:[gate],scope:{paths:['out.txt','broken.flag']}});
 start(task,{repo:dir,env});
 fs.writeFileSync(path.join(dir,'out.txt'),'x');fs.writeFileSync(path.join(dir,'broken.flag'),'');
 const c=check(task,{repo:dir,env});
 assert.equal(c.ok,false);
 assert.deepEqual(c.static_results.map(r=>r.exit_code),[1,0]);
 assert.deepEqual(c.results.map(r=>r.exit_code),[0],'정적 검사가 실패해도 수용 검사를 돌린다');
 const v=verify(task,{repo:dir,env});
 assert.equal(v.ok,false);
 assert.deepEqual(v.static_failed,[displayCheck(gate)]);
 assert.deepEqual(v.failed,[]);
 assert.equal(JSON.parse(fs.readFileSync(stateFile('static-t',env),'utf8')).verify.ok,false,'리뷰(consult --task)는 verify 통과 기록만 받는다');
 fs.rmSync(path.join(dir,'broken.flag'));
 assert.equal(verify(task,{repo:dir,env}).ok,true);
});

test('verify: 작업 중 정적 검사 설정 파일을 고치면 실패한다',t=>{
 const {dir,env}=gameRepo(t);
 start(codeTask(),{repo:dir,env});
 fs.writeFileSync(path.join(dir,'out.txt'),'x');
 fs.writeFileSync(path.join(dir,'design','structure.json'),JSON.stringify({version:1,layers:[{name:'x',files:['none/*.ts'],forbid_patterns:[{pattern:'x',why:'y'}]}]}));
 const v=verify(codeTask(),{repo:dir,env});
 assert.equal(v.ok,false);
 assert.ok(v.errors.some(e=>e.includes('검사 기준 파일이 바뀜: design/structure.json')),v.errors.join('\n'));
});

test('화면 검사: web-prototype은 screenshot, godot-scene은 플레이테스트나 shot이 없으면 VISUAL_CHECK_REQUIRED',()=>{
 const repo=repoWithDocs(),web=example('contract-board-ui.json');
 const noShot={...web,screenshot:undefined,acceptance_map:undefined};
 assert.throws(()=>plan(noShot,{repo}),/VISUAL_CHECK_REQUIRED: web-prototype/);
 assert.equal(plan({...noShot,no_visual_check:'규칙 함수만 고침'},{repo}).no_visual_check,'규칙 함수만 고침');
 assert.throws(()=>plan({...noShot,no_visual_check:' '},{repo}),/no_visual_check에는/);
 const scene={task_id:'scene',kind:'godot-scene',objective:'x',success_criteria:['AC1: x'],scope:{paths:['scenes/main.tscn']}};
 assert.throws(()=>plan(scene,{repo}),/VISUAL_CHECK_REQUIRED: godot-scene/);
 for(const cmd of [['node','tools/hfgs/godot-capture.mjs','capture.json'],['node','tools/hfgs/godot-playtest.mjs','test/playtest/accept.json'],'node tools/hfgs/godot-check.mjs shot','node tools/hfgs/godot-check.mjs shot --project godot'])
  assert.doesNotThrow(()=>plan({...scene,acceptance_commands:[cmd]},{repo}),JSON.stringify(cmd));
 assert.throws(()=>plan({...scene,acceptance_commands:['node tools/hfgs/godot-check.mjs all']},{repo}),/VISUAL_CHECK_REQUIRED/);
 assert.throws(()=>plan({...example('contract-rules-godot.json'),no_visual_check:'x'},{repo}),/web-prototype·godot-scene/);
});

test('verify: 통과한 화면 검사가 남긴 스크린샷의 경로와 해시를 증거로 기록한다',t=>{
 const {dir,git,env}=gameRepo(t);
 const shots=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-shots-'));
 t.after(()=>fs.rmSync(shots,{recursive:true,force:true}));
 const png=path.join(shots,'shot.png');
 // 화면 검사 흉내: out.txt가 있으면 저장소 밖에 PNG를 쓰고 screenshot.mjs처럼 경로를 출력한다.
 fs.mkdirSync(path.join(dir,'fake'));
 fs.writeFileSync(path.join(dir,'fake','screenshot.mjs'),`import fs from 'node:fs';\nif(!fs.existsSync('out.txt'))process.exit(1);\nfs.writeFileSync(${JSON.stringify(png)},'png');\nconsole.log('스크린샷: '+${JSON.stringify(png)});\n`);
 git('add','.');git('commit','-q','-m','fake');
 const task=codeTask({acceptance_commands:[['node','fake/screenshot.mjs']]});
 start(task,{repo:dir,env});
 fs.writeFileSync(path.join(dir,'out.txt'),'x');
 const v=verify(task,{repo:dir,env});
 assert.equal(v.ok,true,JSON.stringify(v.results));
 assert.deepEqual(v.evidence,[{command:'node fake/screenshot.mjs',file:slashPath(png),
  sha256:'8f8cbb7dcf46e0bc7d53265749a6c17d116093a6ba95e442764060c76fd4a86c'}]); // sha256('png')
 assert.deepEqual(JSON.parse(fs.readFileSync(stateFile('static-t',env),'utf8')).verify.evidence,v.evidence);
});

test('check_timeout_minutes: 검사 하나의 시간 제한을 작업 파일에서 정하고, 범위 밖 값은 거절한다',()=>{
 const dir=repoWithDocs(),task=example('merc-data.json');
 assert.equal('check_timeout_minutes' in plan(task,{repo:dir}),false,'적지 않으면 계획에 없다(기본 10분)');
 assert.equal(plan({...task,check_timeout_minutes:45},{repo:dir}).check_timeout_minutes,45);
 for(const ok of [1,120])assert.equal(plan({...task,check_timeout_minutes:ok},{repo:dir}).check_timeout_minutes,ok);
 for(const bad of [0,121,-5,1.5,'30',null,true])assert.throws(()=>plan({...task,check_timeout_minutes:bad},{repo:dir}),/check_timeout_minutes는 1~120의 정수/,JSON.stringify(bad));
});

test('check_timeout_minutes: start·check·verify가 모든 검사에 같은 제한을 넘긴다',t=>{
 const {dir,env}=gameRepo(t),task=example('merc-data.json');
 const run=input=>{
  const seen=[],red=(repo,commands,o)=>{seen.push(o?.timeoutMs);return commands.map(c=>({command:displayCheck(c),shell:false,exit_code:1,output_tail:'',duration_ms:100}));};
  const green=(repo,commands,o)=>{seen.push(o?.timeoutMs);return commands.map(c=>({command:displayCheck(c),shell:false,exit_code:0,output_tail:'',duration_ms:100}));};
  start(input,{repo:dir,env,checks:red,restart:true});
  check(input,{repo:dir,checks:green});
  verify(input,{repo:dir,env,checks:green});
  return [...new Set(seen)];
 };
 assert.deepEqual(run(task),[10*60*1000]);
 assert.deepEqual(run({...task,check_timeout_minutes:45}),[45*60*1000]);
 assert.equal(JSON.parse(fs.readFileSync(stateFile(task.task_id,env),'utf8')).plan.check_timeout_minutes,45,'리뷰가 같은 제한을 읽는다');
});

test('check·verify: 검사 실행 시간과 시작 후 경과를 사용량으로 남긴다(통과 여부와 무관)',t=>{
 const {dir,env}=gameRepo(t),task=example('merc-data.json');
 start(task,{repo:dir,env});
 fs.mkdirSync(path.join(dir,'data'));fs.writeFileSync(path.join(dir,'data','mercenaries.json'),ASH);
 const c=check(task,{repo:dir});
 assert.ok(c.usage.checks_ms>=0&&Number.isFinite(c.usage.checks_ms));
 const r=verify(task,{repo:dir,env});
 assert.equal(r.ok,true);
 assert.ok(r.usage.checks_ms>=0&&r.usage.since_start_ms>=0);
 assert.deepEqual(JSON.parse(fs.readFileSync(stateFile(task.task_id,env),'utf8')).verify.usage,r.usage);
 // 시간을 재지 않는 검사 실행기(예전 기록·대역)면 null이다.
 const bare=(repo,commands)=>commands.map(x=>({command:displayCheck(x),shell:false,exit_code:0,output_tail:''}));
 assert.equal(check(task,{repo:dir,checks:bare}).usage.checks_ms,null);
});

test('godot_tests: 자동 검사에 --require를 붙이고(godot_project 기준으로 바꿈), 범위 밖·test/ 밖·Godot이 아닌 작업은 거절, 없으면 경고',()=>{
 const repo=repoWithDocs(),g=example('contract-rules-godot.json');
 const t='test/rules/injury_test.gd',withTest={...g,scope:{paths:[...g.scope.paths,t]},godot_tests:[t]};
 const warnings=[],p=plan(withTest,{repo,warn:m=>warnings.push(m)});
 assert.deepEqual(shown(p),[`node tools/hfgs/godot-check.mjs all --require ${t}`]);
 assert.ok(!warnings.some(w=>w.includes('godot_tests')));
 const sub=plan({...withTest,godot_project:'godot',scope:{paths:['godot/scripts/rules/contract_rules.gd','godot/'+t]},godot_tests:['godot/'+t]},{repo});
 assert.deepEqual(shown(sub),[`node tools/hfgs/godot-check.mjs all --project godot --require ${t}`]);
 assert.throws(()=>plan({...g,godot_tests:[t]},{repo}),/scope\.paths에 없음/);
 assert.throws(()=>plan({...g,godot_tests:['scripts/rules/contract_rules.gd']},{repo}),/test\/ 아래 \.gd/);
 assert.throws(()=>plan({...g,godot_tests:'x'},{repo}),/godot_tests는/);
 assert.throws(()=>plan({...example('merc-data.json'),godot_tests:[t]},{repo}),/godot-code·godot-scene 작업에만/);
 const plain=[];plan(g,{repo,warn:m=>plain.push(m)});
 assert.ok(plain.some(w=>/godot_tests에 적을 것/.test(w)),'새 테스트 없이 자동 검사만 있으면 경고');
 const quiet=[];plan(g,{repo,warn:m=>quiet.push(m),baselineWarning:false});
 assert.ok(!quiet.some(w=>/godot_tests/.test(w)),'check·verify에서는 경고하지 않음');
});

test('vNext: 실행 계약으로 단독 작업을 끝내고 증거 변경을 감지한다',t=>{
 const {dir,env}=gameRepo(t), opts={repo:dir,env};
 const input=codeTask({task_id:'bag-limit-12',objective:'가방 상한 12와 경고',
  success_criteria:['AC1: 수량 상한','AC2: 경고 노출'],
  acceptance_map:{AC1:[RED]},execution:{version:1,mode:'DIRECT',review:'self',evidence:{AC2:['visual']}}});
 for(const count of [1,7]){
  const criteria=Array.from({length:count},(_,i)=>'AC'+(i+1)+': 확인');
  const p=plan({...input,success_criteria:criteria,acceptance_map:Object.fromEntries(criteria.map((_,i)=>['AC'+(i+1),[RED]])),execution:{version:1}},{repo:dir});
  assert.equal(p.team,undefined);
  assert.equal(p.execution.mode,'STANDARD');
 }
 const started=start(input,opts);
 assert.equal(started.state.host_model,env.HFGS_HOST_MODEL);
 assert.equal(started.plan.team,undefined);
 fs.writeFileSync(path.join(dir,'out.txt'),'12');
 assert.equal(verify(input,opts).ok,true);
 const pending=finish(input,opts);
 assert.equal(pending.status,'PENDING');
 assert.ok(pending.missing.some(m=>m.ac==='AC2'&&m.type==='visual'));
 const png=path.join(env.HFGS_HOME,'warning.png');
 fs.writeFileSync(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9kAAAAASUVORK5CYII=','base64'));
 recordEvidence(input,{...opts,record:{ac:'AC2',type:'visual',by:'lead',decision:'confirmed',build:'bag-r1',scene:'bag',inputs:['fill','add'],viewport:[1,1],file:png,observation:'경고가 보인다'}});
 recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'diff 확인',boundaries:'12와 13',risks:'없음'}});
 assert.equal(finish(input,opts).status,'DONE');
 assert.deepEqual(finish(input,opts),finish(input,opts));
 fs.writeFileSync(path.join(dir,'out.txt'),'13');
 assert.equal(finish(input,opts).status,'BLOCKED');
 assert.throws(()=>verify({...input,acceptance_commands:[node('process.exit(0)')],acceptance_map:{AC1:[node('process.exit(0)')]}},opts),/PLAN_CHANGED/);
 assert.throws(()=>verify({...input,execution:undefined},opts),/PLAN_CHANGED/);
 assert.throws(()=>start({...input,objective:'changed contract'},{...opts,restart:true}),/PLAN_CHANGED/);
});

test('vNext: 호스트·승인 정책과 수용 기준을 명시적으로 적용한다',t=>{
 const {dir,env}=gameRepo(t);
 const opts={repo:dir,env:{...env,HFGS_HOST_MODEL:''}};
 const input=codeTask({task_id:'policy-t',acceptance_map:{AC1:[RED]},execution:{version:1}});
 assert.throws(()=>start(input,{...opts,env:{...opts.env,HFGS_DIRECTOR_ALLOWLIST:'claude-opus-5-5'}}),/DIRECTOR_NOT_ALLOWED/);
 assert.throws(()=>plan({...input,team:{}},opts),/EXECUTION_TEAM_CONFLICT/);
 assert.throws(()=>plan({...input,execution:{version:1,mode:'STUDIO'}},opts),/STUDIO_EXPLICIT_TEAM_REQUIRED/);
 const prose=plan({...input,kind:'gdd',execution:{version:1}},opts);
 assert.equal(prose.team,undefined);
 assert.equal(prose.write_brief,undefined);
 const manual={...input,execution:{version:1,evidence:{AC1:['human']},review:'self'}};
 assert.throws(()=>start(manual,opts),/LEAD_MODEL_BELOW_MINIMUM/);
 opts.env=env;
 start(manual,opts);
 fs.writeFileSync(path.join(dir,'out.txt'),'done');
 verify(manual,opts);
 assert.throws(()=>recordEvidence(manual,{...opts,record:{type:'human',ac:'AC1',by:'lead',decision:'confirmed',observation:'looks good'}}),/사용자/);
 recordEvidence(manual,{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'12/13',risks:'none'}});
 assert.equal(finish(manual,opts).status,'PENDING');
 recordEvidence(manual,{...opts,record:{type:'human',ac:'AC1',by:'user',decision:'confirmed',observation:'사용자가 확인함'}});
 assert.equal(finish(manual,opts).status,'DONE');
 fs.writeFileSync(path.join(dir,'unexpected.txt'),'extra');
 assert.equal(finish(manual,opts).status,'BLOCKED');
 assert.equal(verify(manual,opts).ok,false);
});

test('vNext: 독립 검토가 없으면 완료할 수 없다',t=>{
 const {dir,env}=gameRepo(t),opts={repo:dir,env};
 fs.writeFileSync(path.join(dir,'.env'),'SENSITIVE_FIXTURE_DO_NOT_SEND=secret');
 const input=codeTask({task_id:'independent-t',acceptance_map:{AC1:[RED]},execution:{version:1,review:'cross_family'}});
 start(input,opts); fs.writeFileSync(path.join(dir,'out.txt'),'done');verify(input,opts);
 assert.equal(finish(input,opts).status,'BLOCKED');
 const state=JSON.parse(fs.readFileSync(stateFile(input.task_id,env),'utf8'));
 const reports=path.join(env.HFGS_HOME,'reviews');fs.mkdirSync(reports);
 const other={kind:'review',task_id:'some-other-task',verification_id:state.verify.id,repo:state.repo,base:state.verify.base,verdict:'pass',findings:[],created_at:new Date().toISOString(),coverage:'FULL',author_family:'anthropic',reviewer_family:'openai'};
 fs.writeFileSync(path.join(reports,'other.json'),JSON.stringify(other));
 assert.equal(finish(input,opts).status,'BLOCKED');
 assert.ok(state.verify.receipt);
 const auto={...reviewInputFromTask(input.task_id,{env}),reviewer:'auto'};
 const isolated={...env,HFGS_CODEX_BIN:path.join(dir,'missing-codex'),HFGS_CLAUDE_BIN:path.join(dir,'missing-claude'),HFGS_GEMINI_MODEL:'gemini-test',GEMINI_API_KEY:''};
 assert.throws(()=>review(auto,{env:isolated,invoke:assert.fail}),/REVIEWER_REQUIRED/);
 const result=review(auto,{env:{...isolated,GEMINI_API_KEY:'fake'},invoke:(adapter,{prompt,options})=>{
  assert.equal(options.model,'gemini-test');
  assert.equal(adapter.name,'gemini-api');
  const bundle=JSON.parse(prompt);
  assert.ok(bundle.files.some(f=>f.file==='out.txt'&&f.content==='done'));
  assert.ok(!prompt.includes('SENSITIVE_FIXTURE_DO_NOT_SEND'));
  assert.equal(bundle.manifest.coverage,'FULL');
  return {result:{summary:'ok',verdict:'pass',blocking_criteria:[],findings:[],confidence:'high'}};
 }});
 assert.equal(result.report.verification_id,state.verify.id);
 assert.equal(finish(input,opts).status,'DONE');
});

test('P1 PATCH counts only structural changes added by the task',t=>{
 const {dir,git,env}=gameRepo(t),opts={repo:dir,env};
 fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({dependencies:{}}));
 git('add','package.json');git('commit','-qm','manifest');
 fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({dependencies:{existing:'1'}}));
 const input=codeTask({task_id:'structure-vnext',scope:{paths:['out.txt','package.json']},acceptance_map:{AC1:[RED]},execution:{version:1}});
 start(input,opts);
 fs.writeFileSync(path.join(dir,'out.txt'),'done');
 fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({dependencies:{existing:'2',added:'1'}}));
 const verified=verify(input,opts);
 assert.equal(verified.ok,true);
 assert.deepEqual(verified.structure.enforcement.blocked.map(x=>x.detail),['added (dependencies)']);
 assert.equal(finish(input,opts).status,'FAILED');
 fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({dependencies:{existing:'2'}}));
 assert.equal(verify(input,opts).structure.enforcement.blocked.length,0);
 recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'one dependency',risks:'none'}});
 assert.equal(finish(input,opts).status,'DONE');
});

test('P1 source excerpts and experiment cards are protected; result is separate from finish',t=>{
 const {dir,git,env}=gameRepo(t),opts={repo:dir,env};
 const cardPath='design/experiments/EXP-001-test.json';
 fs.mkdirSync(path.dirname(path.join(dir,cardPath)),{recursive:true});
 fs.writeFileSync(path.join(dir,'design/source.md'),'# Rules\nOriginal rule');
 const card={id:'EXP-001',question:'Does this change work?',sot_anchor:{'design/source.md':['Rules']},origin:'fixture',hypothesis:'The existing change will work',falsified_if:'The change produces no effect',rung:'sim',measures:[{id:'M1',type:'sim',check:RED,what:'Compare output'}],scope:{paths:['out.txt']},budget:{tasks:1}};
 fs.writeFileSync(path.join(dir,cardPath),JSON.stringify(card));
 git('add','.');git('commit','-qm','card and excerpt');
 const source={path:'design/source.md',source:'Drive ACTIVE/SOT',version:'1',section:'Rules',checked_at:'2026-12-21',status:'verified',required:true};
 const input=codeTask({task_id:'experiment-vnext',acceptance_map:{AC1:[RED]},execution:{version:1,mode:'EXPERIMENT',experiment:cardPath,sources:[source]}});
 const initial=start(input,opts);
 assert.ok(initial.plan.criteria_files.includes(cardPath));assert.ok(initial.plan.criteria_files.includes(source.path));
 fs.writeFileSync(path.join(dir,'out.txt'),'done');
 assert.equal(verify(input,opts).ok,true);
 recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'result',risks:'none'}});
 assert.equal(finish(input,opts).status,'PENDING');
 recordEvidence(input,{...opts,record:{type:'experiment_result',by:'lead',result:'rejected',observation:'Hypothesis did not hold',measurements:[{id:'M1',by:'lead',expected:'improvement',actual:'no improvement',evidence:'local test'}]}});
 assert.equal(finish(input,opts).status,'DONE');
 fs.writeFileSync(path.join(dir,cardPath),JSON.stringify({...card,hypothesis:'Alter the hypothesis'}));
 assert.equal(finish(input,opts).status,'BLOCKED');
});

test('P1 independent same-family review requires a fresh CLI session',t=>{
 const {dir,env}=gameRepo(t),opts={repo:dir,env};
 const input=codeTask({task_id:'same-family',acceptance_map:{AC1:[RED]},execution:{version:1,review:'independent'}});
 start(input,opts);fs.writeFileSync(path.join(dir,'out.txt'),'done');verify(input,opts);
 const request={...reviewInputFromTask(input.task_id,{env}),reviewer:'claude',model:'claude-opus-5-5'};
 const result={summary:'ok',verdict:'pass',blocking_criteria:[],findings:[],confidence:'high'};
 assert.throws(()=>review(request,{env,invoke:()=>({result})}),/INDEPENDENT_SESSION_UNVERIFIED/);
 assert.equal(finish(input,opts).status,'BLOCKED');
 const reviewed=review(request,{env,invoke:()=>({result,session_id:'fresh-independent-session'})});
 assert.equal(reviewed.report.author_family,reviewed.report.reviewer_family);
 assert.equal(finish(input,opts).status,'DONE');
});

const persistentEnv={HFGS_HOST_MODEL:'gpt-6.1-sol',CODEX_THREAD_ID:'01900000-0000-7000-8000-000000000000',CODEX_TOOL_CALL_ID:'call1',HFGS_PERSISTENT_CALL:'call1'};

test('Persistent requires detected Codex, current host confirmation and matching thread',()=>{
 assert.equal(requireMode(persistentEnv),persistentEnv.CODEX_THREAD_ID);
 for(const change of [{CODEX_THREAD_ID:undefined,HFGS_HOST:'codex'},{HFGS_HOST:'agy'},{GEMINI_CLI:'1'},
  {HFGS_PERSISTENT_CALL:undefined},{CODEX_TOOL_CALL_ID:'call2'},{CODEX_THREAD_ID:'invalid'}])
  assert.throws(()=>requireMode({...persistentEnv,...change}),/CODEX_PERSISTENT_REQUIRED|HOST_SIGNAL_CONFLICT/);
});

test('Persistent reservations count retries and survive reload',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-calls-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const state={task_id:'review',plan:{execution:{}},campaign:{thread:persistentEnv.CODEX_THREAD_ID,digest:'abc',calls:2}};
 assert.throws(()=>reserveStudioCall(state,home,{...persistentEnv,CODEX_THREAD_ID:'01900000-0000-7000-8000-000000000001'}),/THREAD_CHANGED/);
 assert.equal(reserveStudioCall(state,home,persistentEnv),1);
 assert.equal(reserveStudioCall(structuredClone(state),home,persistentEnv),2);
 assert.throws(()=>reserveStudioCall(state,home,persistentEnv),/BUDGET_EXHAUSTED/);
});

test('Persistent approval binds scope and budget, advances automatically and batches human decisions',t=>{
 const {dir,env:base}=gameRepo(t);
 const env={...persistentEnv,HFGS_HOME:base.HFGS_HOME,CODEX_HOME:base.HFGS_HOME};
 const opts={repo:dir,env};
 const write=(name,data)=>{
  const file=path.join(env.HFGS_HOME,name);
  fs.writeFileSync(file,JSON.stringify(data));
  return file;
 };
 const a=codeTask({task_id:'phase-a',acceptance_map:{AC1:[RED]},execution:{version:1}});
 const checkB=node("process.exit(require('fs').existsSync('second.txt')?0:1)");
 const b=codeTask({task_id:'phase-b',after:['phase-a'],scope:{paths:['second.txt']},acceptance_commands:[checkB],
  acceptance_map:{AC1:[checkB]},execution:{version:1,evidence:{AC1:['human']}}});
 write('a.json',a);
 write('b.json',b);
 const spec={id:'batch',completionPolicy:{maxPhaseMinutes:120},budget:{calls:0},phases:[{task:'a.json',calls:0},{task:'b.json',calls:0}]};
 const file=write('run.json',spec);
 const step=(cmd,arg)=>runPersistent(cmd,file,arg,opts);
 const {digest}=step('plan');
 assert.throws(()=>step('next'),/APPROVAL_REQUIRED/);
 assert.throws(()=>step('approve','wrong'),/APPROVAL_MISMATCH/);
 write('b.json',{...b,execution:{version:1,review:'independent'}});
 write('run.json',{...spec,phases:[spec.phases[0],{task:'b.json',calls:1}]});
 assert.throws(()=>step('plan'),/CAMPAIGN_BUDGET_EXCEEDED/);
 write('b.json',b);
 write('run.json',spec);
 assert.equal(step('approve',digest).task_id,a.task_id);
 write('b.json',{...b,scope:{paths:['second.txt','third.txt']}});
 assert.throws(()=>step('next'),/CAMPAIGN_CHANGED/);
 write('b.json',b);
 assert.equal(step('next').work[0].reason,'VERIFY_REQUIRED');
 const detail={task_id:a.task_id,step:'browser',current:8,total:9};
 assert.deepEqual(step('progress',write('detail.json',detail)).progress.detail,detail);
 assert.equal(step('status').progress.stop_after,b.task_id);
 assert.equal(step('status').progress.calls_used,0);
 const started=JSON.parse(fs.readFileSync(stateFile(a.task_id,env),'utf8'));
 fs.writeFileSync(stateFile(a.task_id,env),JSON.stringify({...started,phase_started_at:'2000-01-01T00:00:00Z'}));
 assert.equal(step('next').status,'CHECKPOINT');
 assert.equal(step('status').checkpoint.reason,'PHASE_TIME_LIMIT');
 fs.writeFileSync(stateFile(a.task_id,env),JSON.stringify(started));
 step('ask',write('questions.json',[{id:'later',text:'Optional naming?',defer:true}]));
 function complete(input){
  fs.writeFileSync(path.join(dir,input.scope.paths[0]),'done');
  assert.equal(verify(input,opts).ok,true);
  recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'1/2',risks:'none'}});
 }
 complete(a);
 assert.equal(step('next').task_id,b.task_id);
 complete(b);
 const waiting=step('next');
 assert.equal(waiting.status,'NEEDS_USER');
 assert.equal(waiting.questions.length,2);
 step('answer',write('answers.json',[{id:'later',text:'Keep name'}]));
 assert.equal(step('next').status,'NEEDS_USER');
 recordEvidence(b,{...opts,record:{type:'human',ac:'AC1',by:'user',decision:'confirmed',observation:'confirmed'}});
 const done=step('next');
 assert.equal(done.status,'DONE');
 assert.equal(done.completed.length,2);
 assert.equal(done.progress.completed,2);
 assert.equal(done.progress.auto_expand,false);
 assert.deepEqual(step('next'),done);
});

test('Parallel Studio: held art frees a slot, only its successors wait, independent work lands',async t=>{
 const {dir,env:base}=gameRepo(t);
 const env={...persistentEnv,HFGS_HOME:base.HFGS_HOME,CODEX_HOME:base.HFGS_HOME};
 const write=(name,data)=>{
  const file=path.join(env.HFGS_HOME,name);
  fs.writeFileSync(file,JSON.stringify(data));
  return file;
 };
 // The first two start checks must overlap while the lead owns the lock.
 // Later verify/integration checks see the file and do not use the barrier.
 const baseline=(id,peer)=>node(`
  const fs=require('node:fs'),path=require('node:path'),home=${JSON.stringify(env.HFGS_HOME)};
  if(fs.existsSync('${id}.txt'))process.exit(0);
  if(!fs.existsSync(path.join(home,'campaigns','parallel','lock')))process.exit(2);
  fs.writeFileSync(path.join(home,'${id}.baseline'),String(process.pid));
  const until=Date.now()+60000;
  while(!fs.existsSync(path.join(home,'${peer}.baseline'))){
   if(Date.now()>until)process.exit(2);
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
  }
  process.exit(1);
 `.trim().replace(/\s+/g,' '));
 const inputs=new Map();
 const phases=['art','rules','music','ui','gallery'].map(id=>{
  const target=id+'.txt',cmd=id==='art'?baseline(id,'rules'):id==='rules'?baseline(id,'art'):
   node("process.exit(require('fs').existsSync('"+target+"')?0:1)");
  const after=id==='ui'?['rules']:id==='gallery'?['art']:[];
  const input=codeTask({task_id:id,after,scope:{paths:[target]},acceptance_commands:[cmd],
   acceptance_map:{AC1:[cmd]},execution:{version:1,evidence:id==='art'?{AC1:['human']}:{}}});
  inputs.set(id,input);
  return {task:write(id+'.json',input),calls:0};
 });
 const file=write('run.json',{id:'parallel',budget:{calls:0},phases,
  orchestration:{mode:'parallel',max_write_workers:2,local_commits:true,integration:'batch'}});
 const step=(cmd,arg)=>runPersistent(cmd,file,arg,{env,repo:dir});
 const job=(result,id)=>result.jobs.find(j=>j.id===id);
 const dispatched=(result,ids)=>assert.deepEqual(result.dispatch.map(j=>j.task_id),ids,JSON.stringify(result.jobs));
 const first=await runPersistentAsync('approve',file,step('plan').digest,{env,repo:dir});
 dispatched(first,['art','rules']);
 assert.equal(fs.existsSync(path.join(env.HFGS_HOME,'campaigns','parallel','lock')),false);
 assert.notEqual(fs.readFileSync(path.join(env.HFGS_HOME,'art.baseline'),'utf8'),
  fs.readFileSync(path.join(env.HFGS_HOME,'rules.baseline'),'utf8'));
 assert.notEqual(first.dispatch[0].repo,first.dispatch[1].repo);
 // Both workers must be alive before either can write. No model calls.
 const {execFile}=await import('node:child_process');
 const {promisify}=await import('node:util');
 const worker=`
  const fs=require('node:fs'),path=require('node:path'),[home,id,peer]=process.argv.slice(1);
  fs.writeFileSync(path.join(home,id+'.ready'),String(process.pid));
  const until=Date.now()+30000;
  while(!fs.existsSync(path.join(home,peer+'.ready'))){
   if(Date.now()>until)process.exit(2);
   Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
  }
  fs.writeFileSync(id+'.txt',id);
 `;
 await Promise.all(first.dispatch.map(({repo,task_id},i)=>promisify(execFile)(process.execPath,
  ['-e',worker,env.HFGS_HOME,task_id,first.dispatch[1-i].task_id],{cwd:repo})));
 const complete=(result,id)=>{
  const repo=job(result,id).path,input=inputs.get(id);
  if(!['art','rules'].includes(id))fs.writeFileSync(path.join(repo,id+'.txt'),id);
  assert.equal(verify(input,{repo,env}).ok,true);
  recordEvidence(input,{repo,env,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'1/2',risks:'none'}});
 };
 complete(first,'art');
 const held=step('next','art');
 dispatched(held,['music']);
 assert.equal(job(held,'art').status,'NEEDS_USER');
 assert.equal(job(held,'rules').status,'RUNNING');
 assert.equal(job(held,'gallery').status,'QUEUED');
 assert.equal(held.questions[0].ac,'AC1');
 complete(first,'rules');
 const ui=step('next','art,rules');
 dispatched(ui,['ui']);
 assert.equal(fs.readFileSync(path.join(job(ui,'ui').path,'rules.txt'),'utf8'),'rules');
 assert.equal(fs.existsSync(path.join(dir,'art.txt')),false);
 const asked=step('ask',write('ask.json',[{id:'score',task_id:'music',text:'Choose a score'}]));
 assert.equal(job(asked,'ui').status,'RUNNING');
 assert.equal(job(asked,'music').status,'NEEDS_USER');
 assert.equal(asked.questions.length,2);
 const answered=step('answer',write('answer.json',[{id:'score',text:'Use score B'}]));
 dispatched(answered,['music']);
 assert.equal(answered.dispatch[0].answers[0].answer,'Use score B');
 assert.equal(job(answered,'art').status,'NEEDS_USER');
 complete(ui,'ui');
 complete(answered,'music');
 const wait=await runPersistentAsync('next',file,'music,ui',{env,repo:dir});
 assert.deepEqual(wait.integration,{status:'BATCHED',task_ids:['music','ui']});
 assert.notEqual(wait.completed[1].revision,wait.completed[2].revision);
 assert.equal(wait.status,'NEEDS_USER',JSON.stringify(wait.jobs));
 assert.deepEqual(wait.completed.map(c=>c.task_id),['rules','music','ui']);
 assert.equal(job(wait,'gallery').status,'QUEUED');
 const art=job(first,'art').path;
 const approveArt=()=>recordEvidence(inputs.get('art'),{repo:art,env,record:{type:'human',ac:'AC1',by:'user',decision:'confirmed',observation:'fixture accepted'}});
 fs.writeFileSync(path.join(art,'art.txt'),'unverified edit');
 assert.throws(approveArt,/VERIFICATION_CHANGED/);
 fs.writeFileSync(path.join(art,'art.txt'),'art');
 approveArt();
 const gallery=step('next','art');
 dispatched(gallery,['gallery']);
 complete(gallery,'gallery');
 const done=step('next','gallery');
 assert.equal(done.status,'DONE',JSON.stringify(done.jobs));
 assert.equal(done.completed.length,5);
 assert.deepEqual(dirtyPaths(dir),[]);
});

test('Parallel Studio: a broken baseline only blocks its job, releases its slot and keeps its dependents queued',async t=>{
 const {dir,env:base}=gameRepo(t);
 const env={...persistentEnv,HFGS_HOME:base.HFGS_HOME,CODEX_HOME:base.HFGS_HOME};
 const write=(id,body)=>{
  const file=path.join(env.HFGS_HOME,id+'.json');
  fs.writeFileSync(file,JSON.stringify(body));
  return file;
 };
 const phases=['broken','independent','follower','replacement'].map(id=>{
  const cmd=node('process.exit('+(id==='broken'?2:1)+')');
  const input=codeTask({task_id:id,scope:{paths:[id+'.txt']},after:id==='follower'?['broken']:[],
   acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]},execution:{version:1}});
  return {task:write(id,input),calls:0};
 });
 const file=write('run',{id:'mixed',phases,budget:{calls:0},
  orchestration:{mode:'parallel',max_write_workers:2,local_commits:true}});
 const step=(command,arg)=>runPersistentAsync(command,file,arg,{repo:dir,env});
 const {digest}=await step('plan');
 await assert.rejects(step('approve','wrong'),/APPROVAL_MISMATCH/);
 const result=await step('approve',digest);
 assert.deepEqual(result.dispatch.map(j=>j.task_id),['independent','replacement'],JSON.stringify(result.jobs));
 const jobs=new Map(result.jobs.map(j=>[j.id,j]));
 assert.equal(jobs.get('broken').status,'BLOCKED');
 assert.match(jobs.get('broken').error,/ACCEPTANCE_BROKEN/);
 assert.equal(jobs.get('follower').status,'QUEUED');
 assert.equal(jobs.get('follower').path,undefined);
 assert.deepEqual((await step('next')).dispatch,[]);
 assert.deepEqual((await step('status')).jobs,result.jobs);
 assert.deepEqual(dirtyPaths(dir),[]);
});

test('Parallel Studio: reserve shared lanes before launch and respect both limits across batches',()=>{
 const job=(id,lanes=[],status='QUEUED',waits=[])=>({id,lanes,status,waits});
 const orchestration={max_write_workers:6,max_concurrent_jobs:7};
 const jobs=[job('art',['asset-pipeline'],'NEEDS_USER'),job('gallery',[],'QUEUED',[{on:'art'}]),
  job('live',['godot-editor'],'RUNNING'),job('playtest',['godot-editor']),
  job('screen1',['local-server']),job('screen2',['local-server']),
  job('code'),job('music',['asset-pipeline']),job('ui'),job('rules')];
 const state={summary:{orchestration},jobs};
 const ids=concurrent=>selectBatch(state,concurrent).map(j=>j.id);
 assert.deepEqual(ids(true),['screen1','code','music','ui']);
 assert.deepEqual(ids(false),['screen1']);
 orchestration.max_write_workers=2;
 assert.deepEqual(ids(true),['screen1']);
 jobs[4].status='RUNNING';
 assert.deepEqual(ids(true),[]);
 jobs[0].status='DONE';
 jobs[2].status='DONE';
 assert.deepEqual(ids(true),['gallery']);
});

test('Parallel Studio: batch fallback rechecks each job against the last clean revision',async t=>{
 const {dir,env:base}=gameRepo(t);
 const env={...persistentEnv,HFGS_HOME:base.HFGS_HOME,CODEX_HOME:base.HFGS_HOME};
 const write=(name,data)=>{
  const file=path.join(env.HFGS_HOME,name+'.json');
  fs.writeFileSync(file,JSON.stringify(data));
  return file;
 };
 const inputs=['left','right'].map(id=>{
  const condition=id==='right'?"&&!f.existsSync('left.txt')":"";
  const cmd=node("const f=require('fs');process.exit(f.existsSync('"+id+".txt')"+condition+"?0:1)");
  return codeTask({task_id:id,scope:{paths:[id+'.txt']},acceptance_commands:[cmd],
   acceptance_map:{AC1:[cmd]},execution:{version:1}});
 });
 const phases=inputs.map(input=>({task:write(input.task_id,input),calls:0}));
 const config={id:'fallback',budget:{calls:0},phases,orchestration:{mode:'parallel',local_commits:true}};
 const file=write('run',config);
 const step=(command,arg)=>runPersistentAsync(command,file,arg,{repo:dir,env});
 const serial=await step('plan');
 config.orchestration.integration='batch';
 write('run',config);
 await assert.rejects(step('approve',serial.digest),/APPROVAL_MISMATCH/);
 const first=await step('approve',(await step('plan')).digest);
 assert.equal(first.dispatch.length,2);
 for(const {task_id,repo} of first.dispatch){
  const input=inputs.find(i=>i.task_id===task_id);
  fs.writeFileSync(path.join(repo,task_id+'.txt'),task_id);
  assert.equal(verify(input,{repo,env}).ok,true);
  recordEvidence(input,{repo,env,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'files',risks:'none'}});
 }
 const result=await step('next','left,right');
 assert.equal(result.integration.status,'SEQUENTIAL_FALLBACK');
 assert.match(result.integration.reason,/INTEGRATION_FAILED/);
 assert.deepEqual(result.completed.map(c=>c.task_id),['left']);
 assert.match(result.jobs.find(j=>j.id==='right').error,/INTEGRATION_FAILED/);
 assert.equal(fs.readFileSync(path.join(dir,'left.txt'),'utf8'),'left');
 assert.equal(fs.existsSync(path.join(dir,'right.txt')),false);
 assert.deepEqual(dirtyPaths(dir),[]);
});

test('HYBRID campaign binds delegation, automatic cross-family review and hard retry budget',t=>{
 const {dir,env:base}=gameRepo(t);
 const env={...persistentEnv,HFGS_HOME:base.HFGS_HOME,CODEX_HOME:base.HFGS_HOME};
 const opts={repo:dir,env};
 const input=codeTask({task_id:'hybrid-a',objective:'저장 슬롯 호환성',acceptance_map:{AC1:[RED]},execution:{version:1,mode:'HYBRID'}});
 const task=path.join(env.HFGS_HOME,'hybrid.json'),run=path.join(env.HFGS_HOME,'run.json');
 fs.mkdirSync(env.HFGS_HOME,{recursive:true});
 fs.writeFileSync(task,JSON.stringify(input));
 const step=(cmd,arg)=>runPersistent(cmd,run,arg,opts);
 const spec={id:'hybrid',budget:{calls:1},phases:[{task}]};
 fs.writeFileSync(run,JSON.stringify(spec));
 assert.throws(()=>step('plan'),/CAMPAIGN_BUDGET_EXCEEDED/);
 spec.phases[0].calls=1;
 fs.writeFileSync(run,JSON.stringify(spec));
 const {digest,summary}=step('plan');
 assert.equal(summary.phases[0].hybrid.tier,'STUDIO');
 assert.equal(summary.allocated,1);
 delete env.HFGS_HOST_MODEL;
 assert.throws(()=>start(input,opts),/LEAD_MODEL_BELOW_MINIMUM/);
 assert.throws(()=>step('approve',digest),/REVIEW_AUTHOR_UNVERIFIED/);
 env.HFGS_HOST_MODEL='gpt-6.1-astra';
 assert.throws(()=>start(input,opts),/HYBRID_BUDGET_APPROVAL_REQUIRED/);
 const first=step('approve',digest);
 assert.equal(first.delegate.action,'spawn_agent');
 assert.deepEqual(first.delegate.paths,['out.txt']);
 fs.writeFileSync(path.join(dir,'out.txt'),'done');
 const v=verify(input,opts);
 assert.ok(v.ok);
 assert.match(v.review_command,/--reviewer auto/);
 const pendingDelegation=finish(input,opts);
 assert.ok(pendingDelegation.missing.some(m=>m.reason==='DELEGATION_MISSING'));
 assert.deepEqual(pendingDelegation.delegate,first.delegate);
 recordEvidence(input,{...opts,record:{type:'delegation',agent_id:'worker-1',by:'lead',observation:'out.txt',integration:'confirmed output'}});
 assert.equal(step('next').review_command,v.review_command);
 const req={...reviewInputFromTask(input.task_id,{env}),reviewer:'auto'};
 const isolated={...env,HFGS_CODEX_BIN:path.join(dir,'missing-codex'),HFGS_CLAUDE_BIN:path.join(dir,'missing-claude'),HFGS_GEMINI_MODEL:'gemini-test',GEMINI_API_KEY:'fake'};
 const result=review(req,{env:isolated,invoke:adapter=>{
  assert.equal(adapter.name,'gemini-api');
  return {result:{summary:'ok',verdict:'pass',blocking_criteria:[],findings:[],confidence:'high'}};
 }});
 assert.equal(result.report.verification_id,v.verification_id);
 assert.throws(()=>review(req,{env:isolated,invoke:assert.fail}),/BUDGET_EXHAUSTED/);
 const done=step('next');
 assert.equal(done.status,'DONE');
 assert.equal(done.progress.calls_used,1);
});

test('finish reuses a saved DECISION and user evidence without rewriting the verification, review or call ledger',async t=>{
 const {dispose}=await import('../scripts/consult.mjs');
 const {dir,env}=gameRepo(t),opts={repo:dir,env};
 const input=codeTask({task_id:'decision-recovery',success_criteria:['AC1: out.txt','AC2: user approves'],
  acceptance_map:{AC1:[RED]},execution:{version:1,review:'cross_family',evidence:{AC2:['human']}}});
 start(input,opts);
 fs.writeFileSync(path.join(dir,'out.txt'),'done');
 assert.ok(verify(input,opts).ok);
 const task=stateFile(input.task_id,env),state=JSON.parse(fs.readFileSync(task,'utf8'));
 const report={kind:'review',task_id:state.task_id,repo:state.repo,base:state.verify.base,verification_id:state.verify.id,
  coverage:'FULL',author_family:'anthropic',reviewer_family:'openai',verdict:'decision',findings:[],
  criteria:input.success_criteria,blocking_criteria:['AC2: HUMAN_CONFIRMATION_REQUIRED']};
 const file=path.join(env.HFGS_HOME,'reviews','saved.json');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,JSON.stringify(report));
 assert.notEqual(finish(input,opts).status,'DONE');
 sealReview(env.HFGS_HOME,report);
 assert.equal(finish(input,opts).status,'PENDING');
 recordEvidence(input,{...opts,record:{type:'human',ac:'AC2',by:'user',decision:'confirmed',observation:'accepted this build'}});
 dispose(report,['AC2=confirmed:user approved this build']);
 fs.writeFileSync(file,JSON.stringify(report));
 const snapshot=()=>[task,file].map(p=>fs.readFileSync(p,'utf8'));
 const before=snapshot();
 for(let i=0;i<2;i++)assert.equal(finish(input,opts).status,'DONE');
 assert.deepEqual(snapshot(),before);
 assert.equal(fs.existsSync(path.join(env.HFGS_HOME,'calls')),false);
 fs.writeFileSync(path.join(dir,'out.txt'),'a different build');
 assert.equal(finish(input,opts).status,'BLOCKED');
});

test('M19 project approval crosses cards and worktrees only for identical scope, files and context',async t=>{
 const {approvalCommand}=await import('../scripts/task.mjs');
 const {dir,git,env}=gameRepo(t),opts={repo:dir,env};
 const card=(task_id,scope='battle HUD')=>codeTask({task_id,success_criteria:['AC1: output','AC2: selected design'],
  acceptance_map:{AC1:[RED]},execution:{version:1,review:'cross_family',evidence:{AC2:['human']},
   approvals:{AC2:{kind:'screen',scope,files:['out.txt'],context:['design/gdd.md']}}}});
 const input=card('first');
 const run=(task,where)=>{
  start(task,where);
  fs.writeFileSync(path.join(where.repo,'out.txt'),'accepted content');
  const result=verify(task,where);
  assert.ok(result.ok);
  return result;
 };
 const first=run(input,opts);
 assert.equal(first.preflight.ready,false);
 const cmd=(c,extra={})=>approvalCommand('approval-'+c,input,{...opts,ac:'AC2',...extra});
 const request=cmd('request');
 assert.equal(request.transfer_approved,false);
 assert.throws(()=>cmd('approve',{id:'not-approved',reason:'ok'}),/REQUEST_CHANGED/);
 assert.throws(()=>cmd('approve',{id:request.id}),/REASON_REQUIRED/);
 const grant=cmd('approve',{id:request.id,reason:'approved for this scope'});
 assert.throws(()=>cmd('approve',{id:request.id,reason:'ok'}),/ALREADY_ACTIVE/);
 assert.equal(cmd('history').length,1);
 const other=path.join(path.dirname(dir),path.basename(dir)+'-linked');
 git('worktree','add','--detach',other,'HEAD');
 t.after(()=>fs.rmSync(other,{recursive:true,force:true}));
 const task=card('second'),where={repo:other,env};
 fs.writeFileSync(path.join(other,'other.txt'),'baseline');
 const second=run(task,where);
 const {projectApprovals}=await import('../scripts/lib/approval-ledger.mjs');
 const original=JSON.parse(fs.readFileSync(stateFile(input.task_id,env),'utf8'));
 const changed=structuredClone(original);
 changed.plan.execution.approvals.AC2.scope='title screen';
 assert.equal(projectApprovals(changed,env.HFGS_HOME).AC2.id,undefined);
 const different=gameRepo(t);
 fs.writeFileSync(path.join(different.dir,'out.txt'),'accepted content');
 assert.equal(projectApprovals({...original,repo:different.dir},env.HFGS_HOME).AC2.id,undefined);
 assert.equal(second.preflight.ready,true);
 assert.equal(second.preflight.local[0].approval,grant.id);
 const state=JSON.parse(fs.readFileSync(stateFile(task.task_id,env),'utf8'));
 const saved={kind:'review',task_id:task.task_id,repo:state.repo,base:state.verify.base,verification_id:state.verify.id,
  coverage:'FULL',author_family:'anthropic',reviewer_family:'openai',verdict:'decision',findings:[],
  criteria:task.success_criteria,blocking_criteria:[{criterion:'AC2',category:'IDENTITY_CHECK',pair:0,description:'compare'}]};
 const file=path.join(env.HFGS_HOME,'reviews','local.json');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 sealReview(env.HFGS_HOME,saved);
 fs.writeFileSync(file,JSON.stringify(saved));
 const reconcile=()=>finish(task,{...where,reconcile:true});
 const result=reconcile();
 const cliFile=path.join(env.HFGS_HOME,'second.json');
 fs.writeFileSync(cliFile,JSON.stringify(task));
 const cli=JSON.parse(execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts/task.mjs'),'reconcile',cliFile,'--repo',other,'--json'],{env,encoding:'utf8'}));
 assert.deepEqual(cli,JSON.parse(JSON.stringify(result)));
 assert.equal(result.status,'DONE',JSON.stringify(result.missing));
 assert.equal(result.reconciliation.approvals[0].id,grant.id);
 assert.equal(result.reconciliation.original_verdict,'decision');
 assert.deepEqual(reconcile(),result);
 assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(saved));
 assert.equal(fs.existsSync(path.join(env.HFGS_HOME,'calls')),false);
 const preview=()=>review({...reviewInputFromTask(task.task_id,{env}),reviewer:'codex',preflight:true},{env,invoke:assert.fail});
 assert.equal(preview().ready,true);
 assert.equal(preview().completion.status,'DONE');
 const context=path.join(other,'design/gdd.md'),before=fs.readFileSync(context);
 fs.appendFileSync(context,'layout change');
 assert.equal(reconcile().status,'BLOCKED');
 fs.writeFileSync(context,before);
 fs.writeFileSync(path.join(other,'out.txt'),'different');
 assert.equal(reconcile().status,'BLOCKED');
 fs.writeFileSync(path.join(other,'out.txt'),'accepted content');
 assert.equal(reconcile().status,'DONE');
 assert.equal(cmd('revoke',{id:grant.id,reason:'withdrawn'}).action,'revoke');
 assert.equal(preview().ready,false);
 assert.equal(reconcile().status,'PENDING');
 assert.equal(reconcile().missing[0].reason,'PROJECT_APPROVAL_REQUIRED');
 assert.throws(()=>cmd('approve',{id:request.id,reason:'replay'}),/REQUEST_CHANGED/);
 assert.equal(cmd('history').length,2);
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(path.join(env.HFGS_HOME,'approvals',grant.project,'history.sqlite'));
 db.exec("UPDATE decisions SET body='{}' WHERE seq=1");
 db.close();
 assert.equal(reconcile().status,'BLOCKED');
 assert.throws(()=>cmd('history'),/APPROVAL_HISTORY_CHANGED/);
});
