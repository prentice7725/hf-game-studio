import {expect,test} from 'vitest';
import {advance} from './orbit';
test('pause freezes motion and elapsed time determines rotation',()=>{
 expect(advance(1,2,true)).toBe(1);
 expect(advance(advance(0,0.5,false),0.5,false)).toBeCloseTo(0.8);
 expect(advance(6,1,false)).toBeLessThan(1);
});
