import {resolveHost} from './host.mjs';

export function requireMode(env){
 const id=env.CODEX_THREAD_ID;
 // The desktop agent supplies a fresh attestation only for this tool call.
 const detected=resolveHost({env:{...env,HFGS_HOST:undefined}});
 if(!id||detected.host!=='codex'||resolveHost({env}).host!=='codex'||
    !env.CODEX_TOOL_CALL_ID||env.HFGS_PERSISTENT_CALL!==env.CODEX_TOOL_CALL_ID)
  throw Error('CODEX_PERSISTENT_REQUIRED');
 return id;
}
