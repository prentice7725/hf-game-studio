import test from 'node:test';
import assert from 'node:assert/strict';
import {addItem} from './bag.mjs';
test('12개까지 담고 13번째 추가는 수량을 유지한다',()=>{
 let bag={quantity:0};
 for(let i=0;i<12;i++)bag=addItem(bag.quantity);
 assert.equal(bag.quantity,12);
 assert.equal(bag.warning,'');
 assert.deepEqual(addItem(bag.quantity),{quantity:12,warning:'가방이 가득 찼습니다'});
});
