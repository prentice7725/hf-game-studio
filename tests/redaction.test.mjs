import {execFileSync,spawnSync} from 'node:child_process';
import {isUtf8} from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {measuredRedaction,redactText,redactPrompt,isSecretField} from '../scripts/lib/redaction.mjs';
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
 const short=bundle('token=abc\n');
 assert.equal(short.manifest.coverage,'FULL');
 assert.equal(short.manifest.included.find(x=>x.file==='key.js').redaction.content.ratio,0.3);
 assert.equal(bundle('token='+'x'.repeat(199)).manifest.coverage,'FULL');
 assert.equal(bundle('token='+'x'.repeat(200)).manifest.coverage,'PARTIAL');
 const b=bundle('token='+'x'.repeat(210)+'\n'+'a'.repeat(483));
 assert.equal(b.manifest.coverage,'PARTIAL');
 assert.equal(b.manifest.redaction_count,1);
 assert.equal(b.manifest.included.find(x=>x.file==='key.js').redaction.content.ratio,0.3);
 assert.equal(bundleSummary(b).bundle_ready,false);
 assert.match(bundleError(bundleSummary(b)),/excessive-redaction/);
 assert.equal(bundle('token='+'x'.repeat(210)+'\n'+'a'.repeat(484)).manifest.coverage,'FULL');
});

test('S23 mask exactly one continued literal and preserve code',()=>{
 for(const sep of ['\n','\r\n','\r']){
  for(const prefix of ['','+','-',' ']){
   for(const start of ['const API_KEY =','apiKey: string =','"token":','password :=','api_key = (','token(']){
    const input=[start,'  "hidden\\"text", visible()',')','"untouched"'].map(x=>prefix+x).join(sep);
    assert.equal(redactText(input),input.replace('hidden\\"text','[REDACTED:secret]'));
   }
   for(const next of ['  board.current','  getValue("public")','','  // comment']){
    const input=['const token =',next,'  "visible"'].map(x=>prefix+x).join(sep);
    assert.equal(redactText(input),input);
   }
  }
 }
 const diff='@@ -1,2 +1,2 @@\n const token =\n-  "previous"\n+  "current"';
 assert.equal(redactText(diff),diff.replace(/previous|current/g,'[REDACTED:secret]'));
 assert.equal(redactText('token ==\n "public"'),'token ==\n "public"');
});

test('S23 YAML blocks end on dedent and preserve blank lines and diff prefixes',()=>{
 for(const prefix of ['','+','-',' ']){
  for(const indicator of ['|','>-']){
   const input=['  password: '+indicator,'    hidden','', '     hidden','  display: public','    visible'].map(x=>prefix+x).join('\r\n');
   assert.equal(redactText(input),input.replaceAll('hidden','[REDACTED:secret]'));
  }
 }
});

test('S23 real Git context binds removed and added lines to their own version',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-patch-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const write=(name,lines)=>fs.writeFileSync(path.join(dir,name),lines.join('\n')+'\n');
 write('before',['const token =','  "old-value";','password: |','  old-body','visible: true']);
 write('after',['const token =','  "new-value";','password: |','  new-body','visible: true']);
 const diff=spawnSync('git',['diff','--no-index','--no-color','--','before','after'],{cwd:dir,encoding:'utf8'});
 assert.equal(diff.status,1);
 const masked=redactText(diff.stdout);
 for(const value of ['old-value','new-value','old-body','new-body'])assert.ok(diff.stdout.includes(value));
 assert.equal(masked,diff.stdout.replace(/(?:old|new)-(?:value|body)/g,'[REDACTED:secret]'));
 assert.equal(redactText(masked),masked);
});

test('S34 credential names share boundaries in JSON, escaped source, YAML and patches',()=>{
 for(const key of ['clientSecret','ClientSecret','dbPassword','_password','_clientSecret','myApiKey','DB_PASSWORD','dbAccessToken']){
  assert.ok(isSecretField(key),key);
  for(const raw of [JSON.stringify({[key]:'hidden'}),JSON.stringify({code:JSON.stringify({[key]:'hidden'})}),
   key+' =\n  "hidden"','+'+key+' =\n+ "hidden"',key+': |\n  hidden','\\"'+key+'\\":\\"hidden\\"']){
   const result=redactPrompt(raw);
   assert.doesNotMatch(result,/hidden/,key);
   assert.equal(result.split('\n').length,raw.split('\n').length);
  }
 }
 for(const key of ['secretary','tokenCount','passwordHint','monkey','isSecretField','tokenizer']){
  assert.equal(isSecretField(key),false);
  assert.equal(redactText(key+' = "visible"'),key+' = "visible"');
 }
});
