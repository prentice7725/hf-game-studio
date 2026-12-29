// Keep the project runner authoritative when the legacy slice alias is also set.
// Only callers that already support a PATH lookup supply a fallback.
export function godotBinary({godot,env=process.env,fallback}={}){
 return godot??(env.GODOT_BIN||env.HFGS_GODOT_BIN||fallback);
}
