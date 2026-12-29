import {execFileSync} from 'node:child_process';
import {isUtf8} from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {measuredRedaction,redactText} from '../scripts/lib/redaction.mjs';
import {buildReviewBundle,bundleSummary,bundleError} from '../scripts/lib/review-bundle.mjs';

test('assignments cannot consume adjacent lines or their separators',()=>{
 for(const newline of ['\n','\r\n','\r']){
  for(const fragment of ["// token: player's turn",'token: (optional','password: "','"Drive token: " driveToken','password =','token','password: \\"','apiKey: get("oops']){
   const lines=['before',fragment,'opts.name || "player"','const x = 1;'];
   assert.equal(redactText(lines.join(newline)),lines.map(line=>redactText(line)).join(newline),fragment);
  }
 }
 const pem=['-----BEGIN PRIVATE KEY-----','hidden','-----END PRIVATE KEY-----','after'].join('\r\n');
 assert.equal(redactText(pem),'[REDACTED:private-key]\r\n\r\n\r\nafter');
});

test('tracked UTF-8 text preserves line count and noncredential lines',()=>{
 const files=execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
 let checked=0;
 for(const file of files){
  if(!fs.lstatSync(file).isFile())continue;
  const bytes=fs.readFileSync(file);
  if(bytes.includes(0)||!isUtf8(bytes))continue;
  checked++;
  const raw=bytes.toString(),lines=raw.split(/\r\n?|\n/),masked=redactText(raw).split(/\r\n?|\n/);
  assert.equal(masked.length,lines.length,file);
  for(const [i,line] of lines.entries()){
   if(masked[i]===line||/password|passwd|pwd|secret|api[_-]?key|token|authorization|private[_-]?key|bearer|:\/\/\S+:\S+@/i.test(line))continue;
   const counts={};
   assert.equal(masked[i],redactText(line,counts),file+' line '+(i+1));
   assert.ok(!counts.secret&&Object.keys(counts).length>0,file+' line '+(i+1));
  }
 }
 assert.ok(checked>0);
});

test('defaults require a local credential name and typed assignments and inequalities hide literals',()=>{
 for(const safe of ['opts.name || "player"','.default("ko")','env("K") || "player"','z.string().default("ko")','name ?? "player"']){
  assert.equal(redactText('api_key=abc\n'+safe).split('\n')[1],safe);
 }
 for(const line of ['apiKey: string = "hidden"','API_KEY: String = "hidden"','token := "hidden"','password != "hidden"','pwd !== "hidden"','"hidden" != token','process.env.API_KEY ?? "hidden"','os.environ.get("API_KEY", "hidden")','env("API_KEY") || "hidden"','apiKey: z.string().default("hidden")']){
  assert.doesNotMatch(redactText(line),/hidden/,line);
 }
});

test('statistics ignore prior markers and count nested masks once',()=>{
 const raw='// [REDACTED:secret] 🎨\ntoken=env("API_KEY")';
 const result=measuredRedaction(raw);
 assert.equal(result.text,redactText(raw));
 assert.equal(result.count,1);
 assert.equal(result.ratio,'env("API_KEY")'.length/Array.from(raw).length);
});

test('high redaction in one file blocks full coverage even in a large bundle',t=>{
 const repo=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'mask-')));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.writeFileSync(path.join(repo,'other.js'),'const visible = 1;\n'.repeat(200));
 const bundle=body=>{
  fs.writeFileSync(path.join(repo,'key.js'),body);
  return buildReviewBundle({repo,base:'HEAD',git:()=>'',changed:[],untracked:[],required:['key.js','other.js'],criteria:[],checks:[]});
 };
 const b=bundle('token=abc\n');
 assert.equal(b.manifest.coverage,'PARTIAL');
 assert.equal(b.manifest.redaction_count,1);
 assert.equal(b.manifest.included.find(x=>x.file==='key.js').redaction.content.ratio,0.3);
 assert.equal(bundleSummary(b).bundle_ready,false);
 assert.match(bundleError(bundleSummary(b)),/excessive-redaction/);
 assert.equal(bundle('token=abc\n\n').manifest.coverage,'FULL');
});
