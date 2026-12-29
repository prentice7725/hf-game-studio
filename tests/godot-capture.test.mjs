import {godotBinary} from '../tools/godot-bin.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {takeShot} from '../tools/godot-check.mjs';
import {capture,checkCapture} from '../tools/godot-capture.mjs';

function temp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-capture-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}

test('capture proof requires matching markers, focus samples, image count and resolution',t=>{
 const dir=temp(t),opts={resolution:'1x1',markers:['FRAME_PASS'],count:1};
 const proof={foreground_hits:0,desktop_verified:true,samples:9};
 const check=(changes={},focus={})=>checkCapture(dir,{...opts,...changes},{...proof,...focus});
 fs.writeFileSync(path.join(dir,'engine.log'),'FRAME_PASS\r\n');
 fs.writeFileSync(path.join(dir,'frame.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64'));
 assert.equal(check().count,1);
 for(const focus of [{foreground_hits:1},{samples:0},{desktop_verified:false}])assert.throws(()=>check({},focus),/ISOLATION/);
 assert.throws(()=>check({markers:['PASS']}),/MISSING_MARKERS/);
 assert.throws(()=>check({count:2}),/CAPTURE_COUNT/);
 assert.throws(()=>check({resolution:'1280x720'}),/INVALID_CAPTURE/);
 if(process.platform!=='win32')assert.throws(()=>capture(opts),/WINDOWS_DESKTOP_REQUIRED/);
});

test('isolated Windows Godot renders a synthetic frame without foreground activation',
 {skip:process.platform!=='win32'||process.env.HFGS_TEST_DESKTOP!=='1'},t=>{
 const project=temp(t);
 const old=process.env.HFGS_HOME;
 t.after(()=>{if(old===undefined)delete process.env.HFGS_HOME;else process.env.HFGS_HOME=old;});
 process.env.HFGS_HOME=temp(t);
 fs.writeFileSync(path.join(project,'project.godot'),`config_version=5
[application]
config/name="Isolated Test"
run/main_scene="res://scene.tscn"
[rendering]
renderer/rendering_method="gl_compatibility"
`);
 fs.writeFileSync(path.join(project,'scene.tscn'),`[gd_scene load_steps=2 format=3]
[ext_resource type="Script" path="res://frame.gd" id="1"]
[node name="Frame" type="ColorRect"]
color=Color(0.2,0.6,0.8,1)
offset_right=180.0
offset_bottom=180.0
script=ExtResource("1")
`);
 fs.writeFileSync(path.join(project,'frame.gd'),`extends ColorRect
func _ready():
    if not OS.get_cmdline_user_args().has("--playtest"):
        return
    await get_tree().create_timer(0.4).timeout
    await RenderingServer.frame_post_draw
    var image = get_viewport().get_texture().get_image()
    var dest = OS.get_environment("TEST_SCREEN_OUT")
    if image.save_png(dest.path_join("frame.png")) == OK:
        print("FRAME_PASS")
    get_tree().quit()
`);
 const opts={project,resolution:'640x360',count:1,markers:['FRAME_PASS'],outputEnv:'TEST_SCREEN_OUT'};
 const report=capture(opts);
 assert.equal(report.focus.foreground_hits,0);
 assert.ok(fs.existsSync(path.join(report.dir,'capture.json')));
 console.log(report.resolution,report.count,report.markers,report.focus);
 const boot=takeShot(godotBinary({fallback:'godot.exe'}),project,temp(t));
 assert.deepEqual(boot.problems,[]);
 assert.equal(boot.files.length,10);
});
