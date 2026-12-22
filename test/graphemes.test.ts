import assert from 'node:assert/strict';
import test from 'node:test';
import {offsets,positionEdit,units} from '../experiments/resolutions/graphemes.js';
import {vectors} from './grapheme-vectors.js';
import {readFileSync} from 'node:fs';

const groups={useGraphemeClusters:true};
test('TYPE-02 the standalone staging directory carries the pinned Unicode data notice',()=>{
  const source=readFileSync(new URL('../resolutions/string/unicode-grapheme-data.js',import.meta.url),'utf8');
  assert.match(source,/UNICODE LICENSE V3/);
  assert.match(source,/17\.0\.0/);
});

test('STRING-06 TYPE-03 Unicode 17 extended grapheme conformance and renderer offsets',()=>{
  assert.equal(vectors.length,766);
  for (const [codes,expected] of vectors) {
    const value=String.fromCodePoint(...codes);
    assert.deepEqual(offsets(value,groups),expected,codes.map(c=>c.toString(16)).join(' '));
    assert.equal(units(value,groups).join(''),value);
    assert.deepEqual(offsets(value,{}),Array.from({length:codes.length+1},(_,i)=>i));
  }
  assert.deepEqual(offsets('',groups),[0]);
  assert.deepEqual(units('A👩‍💻B',groups),['A','👩‍💻','B']);
  const edit={kind:'delete' as const,start:1,end:2};
  assert.deepEqual(positionEdit('A👩‍💻B',edit,groups),{...edit,end:4});
  assert.deepEqual(positionEdit('A👩‍💻B',edit,{}),edit);
  assert.throws(()=>positionEdit('A👩‍💻B',{kind:'insert',at:4,text:'!'},groups),/position/);
});
