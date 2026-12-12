import test from 'node:test';
import assert from 'node:assert/strict';
import {autoAcceptance,loadKinds} from '../scripts/task.mjs';
import {parseArgs,checkLayout} from '../tools/screenshot.mjs';
import {compileTokens} from '../tools/design-tokens.mjs';
import tokens from '../templates/design/visual/tokens.json' with {type:'json'};
import task from '../examples/tasks/selection-mockup.json' with {type:'json'};

const commands=input=>autoAcceptance(input,loadKinds().kinds[input.kind]);
test('목업은 초기 상태와 클릭 후 상태를 별도로 캡처한다',()=>{
 const [a,b]=commands(task).map(c=>parseArgs(c.slice(2)));
 assert.deepEqual([a.width,a.height,b.width,b.height],[1280,720,1440,850]);
 assert.deepEqual(b.clicks,['#first']);
 assert.equal(b.layout,'[data-panel]');
 const shot={...task.screenshot[1],click:['#a','#b']};
 const [cmd]=commands({kind:'web-prototype',screenshot:shot});
 assert.deepEqual(parseArgs(cmd.slice(2)).clicks,shot.click);
 for(const width of [0,-1,1.2,'800',null]){
  assert.throws(()=>commands({...task,screenshot:{...shot,width}}),/width/);
 }
 for(const screenshot of [undefined,[],task.screenshot[0],{...shot,click:[]},{...shot,expect_text:''}])
  assert.throws(()=>commands({...task,screenshot}));
 assert.throws(()=>commands({...task,no_visual_check:'skip'}));
});
test('레이아웃은 맞닿은 패널을 허용하고 겹침·넘침·화면 이탈을 보고한다',()=>{
 const box=left=>({id:String(left),getBoundingClientRect:()=>({left,right:left+20,top:0,bottom:10,width:20,height:10})});
 assert.deepEqual(checkLayout([box(0),box(20)],100,100),[]);
 assert.match(checkLayout([box(0),{...box(5),scrollWidth:21,clientWidth:20}],24,100).join(),/이탈.*넘침.*겹침/);
 assert.ok(checkLayout([],100,100).length);
});
test('토큰 단위와 Theme 색상, 잘못된 입력',()=>{
 const files=compileTokens(tokens);
 assert.match(files['tokens.css'],/--motion-hover_ms: 120ms;/);
 assert.match(files['tokens.css'],/--spacing-md: 16px;/);
 assert.match(files['studio.tres'],/Button\/colors\/font_hover_color = Color\(/);
 for(const colors of [{},{...tokens.colors,text:'red'},{...tokens.colors,'bad;key':'#ffffff'}])
  assert.throws(()=>compileTokens({...tokens,colors}));
 assert.throws(()=>compileTokens({...tokens,spacing:{sm:-1,md:2}}));
});
