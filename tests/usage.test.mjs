// 사용량 표시(미터) 테스트. 재지 못한 값을 0으로 채우지 않는지, CLI마다 다른 usage를 같은 모양으로 맞추는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeUsage,formatDuration,formatCallUsage,formatTaskUsage,checksDuration} from '../scripts/lib/usage.mjs';

test('normalizeUsage: CLI마다 다른 필드를 입력·출력 토큰으로 맞춘다',()=>{
 // Claude: 캐시 읽기·쓰기는 input_tokens 밖에 있어 더한다.
 assert.deepEqual(normalizeUsage({input_tokens:10,cache_creation_input_tokens:200,cache_read_input_tokens:3000,output_tokens:40},0.0123),{input_tokens:3210,output_tokens:40,cost_usd:0.0123});
 // Codex: cached_input_tokens는 input_tokens에 이미 들어 있어 더하지 않는다.
 assert.deepEqual(normalizeUsage({input_tokens:5000,cached_input_tokens:4000,output_tokens:70}),{input_tokens:5000,output_tokens:70,cost_usd:null});
 // Vertex(Gemini): 생각 토큰은 출력으로 센다.
 assert.deepEqual(normalizeUsage({promptTokenCount:100,candidatesTokenCount:20,thoughtsTokenCount:5,totalTokenCount:125}),{input_tokens:100,output_tokens:25,cost_usd:null});
});

test('normalizeUsage: 재지 못한 값은 null이고 0으로 채우지 않는다',()=>{
 const none={input_tokens:null,output_tokens:null,cost_usd:null};
 for(const usage of [null,undefined,{},'x',{totalTokenCount:42},{input_tokens:'10'},{input_tokens:-1},{input_tokens:NaN}])assert.deepEqual(normalizeUsage(usage),none,JSON.stringify(usage));
 assert.deepEqual(normalizeUsage({input_tokens:0,output_tokens:0},0),{input_tokens:0,output_tokens:0,cost_usd:0},'잰 값이 0이면 0이다');
 assert.deepEqual(normalizeUsage({output_tokens:7},'0.1'),{input_tokens:null,output_tokens:7,cost_usd:null});
});

test('formatDuration: 초, 분·초, 시간·분',()=>{
 assert.deepEqual([0,1234,59949,60000,61500,3599999,3600000,3900000].map(formatDuration),['0.0초','1.2초','59.9초','1분 0초','1분 1초','59분 59초','1시간 0분','1시간 5분']);
 assert.deepEqual([null,undefined,NaN,-1,'5'].map(formatDuration),Array(5).fill('미측정'));
});

test('formatCallUsage·formatTaskUsage: 잰 것은 숫자로, 못 잰 것은 미측정으로 적고 지시는 하지 않는다',()=>{
 assert.equal(formatCallUsage('codex',{input_tokens:12345,output_tokens:678,cost_usd:null},42000),'사용량: codex 입력 12,345 · 출력 678 토큰, 비용 미측정, 42.0초');
 assert.equal(formatCallUsage('claude',{input_tokens:10,output_tokens:null,cost_usd:0.5},90000),'사용량: claude 입력 10 · 출력 미측정 토큰, $0.5000, 1분 30초');
 assert.equal(formatCallUsage('agy',{input_tokens:null,output_tokens:null,cost_usd:null},null),'사용량: agy 토큰 미측정, 비용 미측정, 미측정');
 assert.equal(formatCallUsage('agy',undefined,1000),'사용량: agy 토큰 미측정, 비용 미측정, 1.0초');
 assert.equal(formatTaskUsage({checks_ms:12300,since_start_ms:3900000}),'사용량: 검사 실행 12.3초 | 시작 후 1시간 5분');
 assert.equal(formatTaskUsage({checks_ms:null,since_start_ms:null}),'사용량: 검사 실행 미측정');
 assert.equal(formatTaskUsage(),'사용량: 검사 실행 미측정');
 for(const line of [formatCallUsage('codex',{input_tokens:1,output_tokens:1,cost_usd:1},1),formatTaskUsage({checks_ms:1,since_start_ms:1})])assert.doesNotMatch(line,/줄이|아끼|초과|한도|서두/);
});

test('checksDuration: 잰 검사만 더하고, 하나도 못 쟀으면 null',()=>{
 assert.equal(checksDuration([{duration_ms:100},{duration_ms:250}]),350);
 assert.equal(checksDuration([{duration_ms:100},{exit_code:0}]),100);
 assert.equal(checksDuration([{exit_code:0}]),null);
 assert.equal(checksDuration([]),null);
});
