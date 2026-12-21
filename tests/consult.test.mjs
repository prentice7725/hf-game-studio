// 전문가 호출 스크립트 테스트. 실제 git 저장소를 임시로 만들고 모델 호출만 가짜로 바꾼다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {review,write,dispose,stats,judge,familyOf,reviewPrompt,runChecks,checkWriteBrief,retrying,reviewInputFromTask,timeoutMsFrom} from '../scripts/consult.mjs';

test('review --task: verify를 통과한 작업 기록에서 저장소·기준 커밋·수용 기준·인자 배열 검사를 읽는다',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-')),env={HFGS_HOME:home};
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const write=s=>{fs.mkdirSync(path.join(home,'tasks'),{recursive:true});fs.writeFileSync(path.join(home,'tasks','T1.json'),JSON.stringify(s));};
 const check=['node','v.mjs','--expect','/p="$HOME A&B"'];
 const state={task_id:'T1',repo:'/r',head:'aaa',plan:{success_criteria:['AC1: x'],acceptance_commands:[check,'npm test']}};
 assert.throws(()=>reviewInputFromTask('T1',{env}),/작업 기록 없음/);
 assert.throws(()=>reviewInputFromTask('../x',{env}),/task_id 형식/);
 write(state);
 assert.throws(()=>reviewInputFromTask('T1',{env}),/verify를 통과하지 않은/);
 write({...state,verify:{ok:true,base:'bbb'}});
 assert.deepEqual(reviewInputFromTask('T1',{env}),{repo:'/r',base:'bbb',criteria:['AC1: x'],checks:[check,'npm test'],notes:[]});
 write({...state,verify:{ok:true}});
 assert.equal(reviewInputFromTask('T1',{env}).base,'aaa','base가 없던 예전 기록은 start 때의 HEAD');
});

test('review --task: 정적 검사도 리뷰어에게 넘기고, 화면 검사를 건너뛴 이유는 controller_notes로 준다',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-')),env={HFGS_HOME:home};
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 fs.mkdirSync(path.join(home,'tasks'));
 const plan={success_criteria:['AC1: x'],static_commands:[['npm','--prefix','prototype','run','typecheck']],acceptance_commands:['npm test'],no_visual_check:'규칙 함수만 고침'};
 fs.writeFileSync(path.join(home,'tasks','T2.json'),JSON.stringify({task_id:'T2',repo:'/r',head:'aaa',plan,verify:{ok:true}}));
 const input=reviewInputFromTask('T2',{env});
 assert.deepEqual(input.checks,[['npm','--prefix','prototype','run','typecheck'],'npm test']);
 assert.equal(input.notes.length,1);
 assert.match(input.notes[0],/No visual check.*규칙 함수만 고침/);
 const prompt=JSON.parse(reviewPrompt({criteria:['AC1: x'],base:'aaa',diff:'',untracked:[],changed:[],checks:[],notes:input.notes,reviewer:'codex'}));
 assert.deepEqual(prompt.controller_notes,input.notes);
 assert.equal('controller_notes' in JSON.parse(reviewPrompt({criteria:['AC1: x'],base:'aaa',diff:'',untracked:[],changed:[],checks:[],reviewer:'codex'})),false);
 // verify가 남긴 화면 증거 경로도 리뷰어에게 알린다(이미지를 읽을 수 있는 리뷰어는 연다).
 fs.writeFileSync(path.join(home,'tasks','T2.json'),JSON.stringify({task_id:'T2',repo:'/r',head:'aaa',plan:{...plan,no_visual_check:undefined},verify:{ok:true,evidence:[{command:'x',file:'/h/screenshots/a.png',sha256:'0'}]}}));
 const withShot=reviewInputFromTask('T2',{env}).notes;
 assert.equal(withShot.length,1);
 assert.match(withShot[0],/Visual evidence.*\/h\/screenshots\/a\.png/);
});

function repo(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-consult-'));
 const git=(...a)=>execFileSync('git',['-C',dir,...a],{stdio:'pipe'});
 git('init','-q');git('config','user.email','t@t');git('config','user.name','t');
 fs.mkdirSync(path.join(dir,'design'));
 fs.writeFileSync(path.join(dir,'design','glossary.md'),'# 용어집\n\n## 길드\n용병 길드.\n');
 fs.writeFileSync(path.join(dir,'a.js'),'export const hp=10;\n');
 git('add','.');git('commit','-qm','init');
 fs.writeFileSync(path.join(dir,'a.js'),'export const hp=12;\n');
 fs.writeFileSync(path.join(dir,'b.js'),'export const mp=3;\n');
 return dir;
}
const ok={summary:'좋음',verdict:'pass',blocking_criteria:[],findings:[{file:'a.js',line:1,severity:'nit',issue:'이름',suggestion:'바꿀 것'}],confidence:'high'};
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-reports-'));

test('review: 작성자 주장 없이 diff·새 파일·검사 결과만 보내고 보고서를 남긴다',()=>{
 const dir=repo(),seen={};
 const invoke=(adapter,{prompt,schema})=>{seen.adapter=adapter.name;seen.prompt=JSON.parse(prompt);seen.schema=schema;return {result:ok,session_id:'s',redacted:0};};
 const {report,file}=review({repo:dir,base:'HEAD',host:'claude',criteria:['AC1: hp는 12'],checks:['node -e "process.exit(3)"']},{invoke,dir:tmp()});
 assert.equal(seen.adapter,'codex');
 assert.match(seen.prompt.diff,/hp=12/);
 assert.deepEqual(seen.prompt.untracked_new_files,['b.js']);
 assert.equal(seen.prompt.controller_checks[0].exit_code,3);
 assert.ok(!('author_summary' in seen.prompt));
 assert.match(seen.prompt.instructions.join(' '),/no summary, test claims/);
 assert.equal(report.verdict,'pass');
 assert.equal(report.findings[0].id,'F1');
 assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).model,'gpt-6.1-sol');
});

test('review: 같은 계열 리뷰어, ID 없는 기준, 바뀐 것 없음은 거절',()=>{
 const dir=repo(),invoke=()=>({result:ok});
 assert.throws(()=>review({repo:dir,base:'HEAD',author:'codex',reviewer:'codex',criteria:['AC1: x']},{invoke}),/같은 계열/);
 assert.throws(()=>review({repo:dir,base:'HEAD',host:'claude',reviewer:'agy',model:'claude-opus-5-5',criteria:['AC1: x']},{invoke}),/같은 계열/);
 assert.throws(()=>review({repo:dir,base:'HEAD',criteria:['hp는 12']},{invoke}),/ID로 시작/);
 assert.throws(()=>review({repo:dir,base:'HEAD',criteria:[]},{invoke}),/성공 기준/);
 execFileSync('git',['-C',dir,'stash','-u','-q']);
 assert.throws(()=>review({repo:dir,base:'HEAD',criteria:['AC1: x']},{invoke}),/바뀐 것이 없음/);
});

test('review: 전문가가 저장소를 바꾸면 답을 버린다',()=>{
 const dir=repo();
 const invoke=()=>{fs.writeFileSync(path.join(dir,'a.js'),'hacked\n');return {result:ok};};
 assert.throws(()=>review({repo:dir,base:'HEAD',criteria:['AC1: x']},{invoke,dir:tmp()}),/저장소가 바뀜/);
});

test('retrying: 용량 초과는 한 번만 다시 부르고, 다른 오류는 그대로 던진다',()=>{
 const logs=[],flaky=fails=>{let n=0;return ()=>{if(n++<fails)throw Error('codex: Selected model is at capacity');return 'ok';};};
 assert.equal(retrying(flaky(1),{log:m=>logs.push(m)}),'ok');
 assert.match(logs[0],/한 번 다시 부름/);
 assert.throws(()=>retrying(flaky(2),{log:()=>{}}),/다시 불러도 일시 오류.*--reviewer agy/);
 let calls=0;
 assert.throws(()=>retrying(()=>{calls++;throw Error('결과 JSON 형식이 깨짐');},{log:()=>{}}),/형식이 깨짐/);
 assert.equal(calls,1);
});

test('retrying: 사용량 한도는 다시 부르지 않고 다른 계열로 바꾸라고 알린다',()=>{
 for(const text of ['You have hit your usage limit','insufficient_quota','RESOURCE_EXHAUSTED','credit balance is too low']){
  let calls=0;
  assert.throws(()=>retrying(()=>{calls++;throw Error('codex: '+text);},{log:()=>{}}),/사용량 한도.*--reviewer agy/);
  assert.equal(calls,1);
 }
});

test('reviewPrompt: 테스트가 기준을 검사하는지와 경계값을 보라고 시킨다',()=>{
 const p=JSON.parse(reviewPrompt({criteria:['AC1: x'],base:'main',diff:'',untracked:[],changed:[],checks:[],reviewer:'codex'}));
 assert.ok(p.instructions.some(i=>/no test exercises/.test(i)&&/always true/.test(i)));
 assert.ok(p.instructions.some(i=>/missing key versus null/.test(i)));
});

test('judge: 줄 번호 있는 blocker·major가 없는 redo는 권고',()=>{
 assert.deepEqual(judge({verdict:'redo',findings:[{severity:'minor',line:3}]}),{verdict:'redo',advisory:true});
 assert.deepEqual(judge({verdict:'redo',findings:[{severity:'major',line:0}]}),{verdict:'redo',advisory:true});
 assert.deepEqual(judge({verdict:'redo',findings:[{severity:'blocker',line:2}]}),{verdict:'redo',advisory:false});
 assert.deepEqual(judge({verdict:'pass',findings:[]}),{verdict:'pass',advisory:false});
});

test('familyOf: 모델 이름이 CLI보다 우선',()=>{
 assert.equal(familyOf('agy','gemini-4-argon'),'google');
 assert.equal(familyOf('agy','claude-sonnet-5-5'),'anthropic');
 assert.equal(familyOf('codex','gpt-6.1-sol'),'openai');
 assert.equal(familyOf('grok',null),'xai');
});

test('reviewPrompt: agy에는 diff를 잘라 넣고 직접 읽으라고 알린다',()=>{
 const big='x'.repeat(20000);
 const p=JSON.parse(reviewPrompt({criteria:['AC1: x'],base:'main',diff:big,untracked:[],changed:['a'],checks:[],reviewer:'agy'}));
 assert.equal(p.diff.length,12000);
 assert.match(p.diff_truncated,/Read the changed files directly/);
 assert.match(p.instructions.join(' '),/Run no shell commands at all/);
 const c=JSON.parse(reviewPrompt({criteria:['AC1: x'],base:'main',diff:big,untracked:[],changed:['a'],checks:[],reviewer:'codex'}));
 assert.equal(c.diff.length,20000);
 assert.ok(!('diff_truncated' in c));
});

test('runChecks: 종료 코드와 출력 끝을 남긴다',()=>{
 const [r]=runChecks(process.cwd(),['node -e "console.log(\'hi\');process.exit(1)"']);
 assert.equal(r.exit_code,1);
 assert.match(r.output_tail,/hi/);
});

test('write: 문서 읽기 지시와 언어를 넘기고, json 형식이면 content를 검사한다',()=>{
 const dir=repo(),seen={};
 const invoke=(adapter,{prompt,timeoutMs})=>{seen.adapter=adapter.name;seen.prompt=JSON.parse(prompt);seen.timeout=timeoutMs;return {result:{content:'그는 길드 문을 열었다.',new_terms:[{term:'잿빛 항구',definition:'북쪽 항구 도시'}],notes:''},redacted:0};};
 const warnings=[];
 const criteria=['AC1: 파일이 스키마를 통과한다','AC2: 대사에 수락과 거절 선택지가 있다'];
 const {report}=write({task:'용병 애쉬의 첫 등장 장면',success_criteria:criteria,context_docs:['design/glossary.md','design/none.md']},{repo:dir},{invoke,dir:tmp(),warn:m=>warnings.push(m)});
 assert.equal(seen.adapter,'agy');
 assert.equal(seen.prompt.brief.language,'ko');
 // 수용 기준이 프롬프트에 들어가고 지시문이 그것을 지키라고 말한다(마일스톤 1에서 기준이 빠져 거절 분기 없는 대사가 나왔다).
 assert.deepEqual(seen.prompt.brief.success_criteria,criteria);
 assert.ok(seen.prompt.instructions.some(i=>/success_criteria/.test(i)&&/Meet every one/.test(i)));
 assert.ok(seen.prompt.design_docs.includes('Read in full: design/glossary.md.'));
 assert.ok(seen.timeout>=30*60*1000);
 assert.ok(warnings.some(w=>w.includes('design/none.md')));
 assert.equal(report.model,'gemini-4-argon');
 assert.equal(report.new_terms[0].term,'잿빛 항구');
 const bad=()=>({result:{content:'not json',new_terms:[],notes:''}});
 assert.throws(()=>write({task:'대사',format:'json',context_docs:[]},{repo:dir},{invoke:bad,dir:tmp()}),/JSON이 아님/);
 // 기준이 없는 brief(자유 글)는 success_criteria 키 없이 간다.
 write({task:'로어 한 단락',context_docs:[]},{repo:dir},{invoke,dir:tmp()});
 assert.equal('success_criteria' in seen.prompt.brief,false);
});

test('checkWriteBrief: task 필수, format과 context_sections 형식',()=>{
 assert.throws(()=>checkWriteBrief({}),/task/);
 assert.throws(()=>checkWriteBrief({task:'x',format:'yaml'}),/format/);
 assert.throws(()=>checkWriteBrief({task:'x',context_sections:['a']}),/context_sections/);
 assert.throws(()=>checkWriteBrief({task:'x',success_criteria:'AC1: x'}),/success_criteria/);
 assert.doesNotThrow(()=>checkWriteBrief({task:'x',success_criteria:['AC1: x']}));
 assert.doesNotThrow(()=>checkWriteBrief({task:'x',format:'json'}));
});

test('dispose와 stats: 기각에는 이유가 필요하고, 쓸모 있는 지적 비율을 낸다',()=>{
 const report={kind:'review',adapter:'codex',model:'gpt-6.1-sol',findings:[{id:'F1'},{id:'F2'},{id:'F3'}]};
 assert.throws(()=>dispose(structuredClone(report),['F2=dismissed']),/이유/);
 assert.throws(()=>dispose(structuredClone(report),['F9=act']),/없는 지적/);
 assert.throws(()=>dispose(structuredClone(report),['F1=maybe']),/처분은/);
 const d=dispose(structuredClone(report),['F1=act','F2=dismissed:스타일 취향','F3=consider']);
 assert.equal(d.findings[1].reason,'스타일 취향');
 const [row]=stats([d,{kind:'write'}]);
 // 사용량을 재지 않은 보고서(예전 기록)는 null이다. 0으로 채우지 않는다.
 assert.deepEqual(row,{reviewer:'codex gpt-6.1-sol',reports:1,findings:3,disposed:3,actionable:2,metered:0,tokens:null,cost_usd:null,minutes:null,actionable_rate:0.67});
});

test('stats: 리뷰어별로 잰 토큰·비용·시간을 더하고, 못 잰 보고서는 합에 넣지 않는다',()=>{
 const base={kind:'review',adapter:'claude',model:'m',findings:[]};
 const [row]=stats([
  {...base,usage:{input_tokens:1000,output_tokens:200,cost_usd:0.05},duration_ms:90000},
  {...base,usage:{input_tokens:500,output_tokens:null,cost_usd:null},duration_ms:30000},
  {...base,usage:{input_tokens:null,output_tokens:null,cost_usd:null},duration_ms:null},
  base
 ]);
 assert.deepEqual([row.reports,row.metered,row.tokens,row.cost_usd,row.minutes],[4,2,1700,0.05,2]);
});

test('review·write: 전문가 호출이 쓴 토큰·비용·시간을 보고서에 남기고, 못 잰 값은 null이다',()=>{
 const dir=repo();
 const metered=()=>({result:ok,session_id:'s',redacted:0,usage:{input_tokens:5000,cached_input_tokens:4000,output_tokens:70},duration_ms:42000});
 const {report,file}=review({repo:dir,base:'HEAD',criteria:['AC1: hp는 12']},{invoke:metered,dir:tmp()});
 assert.deepEqual(report.usage,{input_tokens:5000,output_tokens:70,cost_usd:null});
 assert.equal(report.duration_ms,42000);
 assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).usage,report.usage);
 const bare=review({repo:dir,base:'HEAD',criteria:['AC1: hp는 12']},{invoke:()=>({result:ok,redacted:0}),dir:tmp()}).report;
 assert.deepEqual([bare.usage,bare.duration_ms],[{input_tokens:null,output_tokens:null,cost_usd:null},null]);
 const piece={content:'글',new_terms:[],notes:''};
 const written=write({task:'대사'},{repo:dir,writer:'claude',host:'codex'},{invoke:()=>({result:piece,redacted:0,usage:{input_tokens:10,output_tokens:4},cost_usd:0.002,duration_ms:1500}),dir:tmp()}).report;
 assert.deepEqual([written.usage,written.duration_ms],[{input_tokens:10,output_tokens:4,cost_usd:0.002},1500]);
});

test('--timeout-minutes: 전문가 호출의 시간 제한을 리드가 정하고, 범위 밖 값은 거절한다',()=>{
 assert.equal(timeoutMsFrom(undefined),undefined);
 assert.deepEqual(['1','45','120'].map(timeoutMsFrom),[60000,2700000,7200000]);
 for(const bad of ['0','121','1.5','abc','-3',''])assert.throws(()=>timeoutMsFrom(bad),/--timeout-minutes는 1~120의 정수/,bad);
 const dir=repo(),seen=[];
 const invoke=(adapter,{timeoutMs,options})=>{seen.push([timeoutMs,options.timeout_ms]);return {result:ok,redacted:0};};
 review({repo:dir,base:'HEAD',criteria:['AC1: x']},{invoke,dir:tmp()});
 review({repo:dir,base:'HEAD',criteria:['AC1: x'],timeoutMs:2700000},{invoke,dir:tmp()});
 const piece={content:'글',new_terms:[],notes:''},writer=(adapter,o)=>{seen.push([o.timeoutMs,o.options.timeout_ms]);return {result:piece,redacted:0};};
 write({task:'대사'},{repo:dir,writer:'claude',host:'codex'},{invoke:writer,dir:tmp()});
 write({task:'대사'},{repo:dir,writer:'claude',host:'codex',timeoutMs:3600000},{invoke:writer,dir:tmp()});
 // 기본: 리뷰 20분, 글 30분. 리뷰의 기본에서는 CLI 쪽 옵션을 건드리지 않는다.
 assert.deepEqual(seen,[[1200000,undefined],[2700000,2700000],[1800000,1800000],[3600000,3600000]]);
});

test('review --task: 작업 파일이 정한 검사 시간 제한을 리뷰의 검사에도 쓴다',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-')),env={HFGS_HOME:home};
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 fs.mkdirSync(path.join(home,'tasks'));
 const plan={success_criteria:['AC1: x'],acceptance_commands:['npm test'],check_timeout_minutes:45};
 fs.writeFileSync(path.join(home,'tasks','T3.json'),JSON.stringify({task_id:'T3',repo:'/r',head:'aaa',plan,verify:{ok:true}}));
 assert.equal(reviewInputFromTask('T3',{env}).checkTimeoutMs,45*60*1000);
 const dir=repo(),timeouts=[];
 const spawn=(exe,args,opts)=>{timeouts.push(opts.timeout);return {status:0,stdout:'',stderr:''};};
 const invoke=()=>({result:ok,redacted:0});
 review({repo:dir,base:'HEAD',criteria:['AC1: x'],checks:[['node','-v']],checkTimeoutMs:45*60*1000},{invoke,spawn,dir:tmp()});
 review({repo:dir,base:'HEAD',criteria:['AC1: x'],checks:[['node','-v']]},{invoke,spawn,dir:tmp()});
 assert.deepEqual(timeouts,[2700000,600000]);
});

test('dispose: 사람이 확인할 수용 기준은 AC=confirmed|rejected로 같은 보고서에 남긴다',()=>{
 const report={kind:'review',verdict:'decision',criteria:['AC1: tests pass','AC5: the sword swing is heard'],findings:[{id:'F1'}]};
 const now=()=>'2026-11-03T00:00:00.000Z';
 const d=dispose(structuredClone(report),['AC5=confirmed:실행해서 들어 봄','F1=noted'],{now});
 assert.deepEqual(d.confirmations,{AC5:{status:'confirmed',by:'user',at:'2026-11-03T00:00:00.000Z',note:'실행해서 들어 봄'}});
 assert.equal(d.findings[0].disposition,'noted');
 assert.throws(()=>dispose(structuredClone(report),['AC9=confirmed']),/수용 기준에 없는 기준: AC9/);
 assert.throws(()=>dispose(structuredClone(report),['AC5=maybe']),/confirmed, rejected/);
 assert.throws(()=>dispose(structuredClone(report),['AC5=rejected']),/이유가 필요함/);
 assert.equal(dispose(structuredClone(report),['AC5=rejected:안 들림'],{now}).confirmations.AC5.status,'rejected');
});

test('review: 이미 있던 새 파일을 고쳐도 저장소가 바뀐 것으로 본다',()=>{
 const dir=repo();
 const invoke=()=>{fs.writeFileSync(path.join(dir,'b.js'),'export const mp=99;\n');return {result:ok};};
 assert.throws(()=>review({repo:dir,base:'HEAD',criteria:['AC1: x']},{invoke,dir:tmp()}),/저장소가 바뀜/);
});

test('review: 작성자 모델로 계열을 판단하고, agy 작성자는 모델이 필요하다',()=>{
 const dir=repo(),invoke=()=>({result:ok});
 assert.throws(()=>review({repo:dir,base:'HEAD',author:'agy',reviewer:'agy',model:'claude-opus-5-5',criteria:['AC1: x']},{invoke}),/--author-model/);
 assert.throws(()=>review({repo:dir,base:'HEAD',author:'agy',authorModel:'claude-sonnet-5-5',reviewer:'agy',model:'claude-opus-5-5',criteria:['AC1: x']},{invoke}),/같은 계열/);
 assert.throws(()=>review({repo:dir,base:'HEAD',author:'someone',criteria:['AC1: x']},{invoke}),/계열을 알 수 없음/);
 const {report}=review({repo:dir,base:'HEAD',author:'agy',authorModel:'claude-sonnet-5-5',reviewer:'codex',criteria:['AC1: x']},{invoke,dir:tmp()});
 assert.equal(report.author_model,'claude-sonnet-5-5');
});

test('review: 한글 이름의 새 파일도 내용까지 비교하고 목록에 실제 이름으로 넣는다',()=>{
 const dir=repo(),seen={};
 fs.writeFileSync(path.join(dir,'대사.json'),'{"a":1}\n');
 const capture=(adapter,{prompt})=>{seen.untracked=JSON.parse(prompt).untracked_new_files;return {result:ok};};
 review({repo:dir,base:'HEAD',criteria:['AC1: x']},{invoke:capture,dir:tmp()});
 assert.ok(seen.untracked.includes('대사.json'));
 const invoke=()=>{fs.writeFileSync(path.join(dir,'대사.json'),'{"a":2}\n');return {result:ok};};
 assert.throws(()=>review({repo:dir,base:'HEAD',criteria:['AC1: x']},{invoke,dir:tmp()}),/저장소가 바뀜/);
});

test('review: 검사가 만든 파일도 리뷰어가 보는 목록에 들어간다',()=>{
 const dir=repo(),seen={};
 const invoke=(adapter,{prompt})=>{seen.untracked=JSON.parse(prompt).untracked_new_files;return {result:ok};};
 review({repo:dir,base:'HEAD',criteria:['AC1: x'],checks:['node -e "require(\'fs\').writeFileSync(\'made-by-check.txt\',\'x\')"']},{invoke,dir:tmp()});
 assert.ok(seen.untracked.includes('made-by-check.txt'));
});

test('typed retry preserves known token use and marks missing cost',()=>{
 let count=0;
 const response=retrying(()=>{
  if(count++===0)throw Object.assign(Error('transient'),{retryable:true,usage:{promptTokenCount:3},duration_ms:40});
  return {result:{ok:true},usage:{promptTokenCount:7,candidatesTokenCount:2},duration_ms:60,cost_usd:0.02};
 },{log:()=>{}});
 assert.equal(response.attempt_usage.calls,2);
 assert.equal(response.attempt_usage.usage.input_tokens,10);
 assert.equal(response.attempt_usage.usage.cost_usd,0.02);
 assert.equal(response.attempt_usage.missing.cost_usd,1);
 assert.equal(response.attempt_usage.duration_ms,100);
});
