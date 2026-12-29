// Also copied into standalone game tool installations by setup.mjs.
import os from 'node:os';
import path from 'node:path';

export function homeDir(env=process.env,userHome=os.homedir()){
 return env.HFGS_HOME?.trim()||path.join(userHome,'.hf-game-studio');
}

// HFGS_CAPTURE_DIR belongs to the Godot child process, never its parent.
// Keep evidence outside scratch, where expired intermediates may be pruned.
export function captureDir(kind,env=process.env){
 if(kind==='screenshots'&&env.HFGS_SCREENSHOT_DIR?.trim())return env.HFGS_SCREENSHOT_DIR.trim();
 const root=env.HFGS_CAPTURE_ROOT?.trim();
 return root?path.join(root,kind):path.join(homeDir(env),kind);
}
