export function advance(angle:number, seconds:number, paused:boolean){
 return paused ? angle : (angle + seconds * 0.8) % (2 * Math.PI);
}
