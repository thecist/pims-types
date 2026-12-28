import assert from 'node:assert/strict';
import test from 'node:test';
import next from '../dist/next/string/index.js';
import tags from '../dist/next/tag-set/index.js';
import old from '../dist/packages/string/index.js';
import oldTags from '../dist/packages/tag-set/index.js';
import {vectors} from '../dist/test/grapheme-vectors.js';

const remove = (start,end) => ({kind:'delete',start,end});
const edit = (value,input,settings={}) => next.apply(value,next.interpret(value,input,settings));
const change = (add,remove) => ({kind:'TagsChanged',add,remove});

test('STRING-14 the public range deletes one visible character and preserves old replay',()=>{
  const before = 'A👩‍💻B', input = remove(1,2);
  const internal = next.interpret(before,input,{});
  assert.equal(next.apply(before,internal),'AB');
  assert.deepEqual(input,remove(1,2));
  assert.equal(next.apply(before,next.diff(before,'AB')),'AB');
  assert.deepEqual(internal,remove(1,4));
  assert.equal(old.apply(before,old.interpret(before,input,{})),'A\u200d💻B');
  assert.throws(()=>old.interpret(before,input,{useGraphemeClusters:true}));
  assert.throws(()=>edit(before,remove(1,4)));
  assert.throws(()=>edit(before,{kind:'insert',at:4,text:'!'}));
  assert.equal(edit(before,{kind:'insert',at:2,text:'!'}),'A👩‍💻!B');
  assert.equal(edit(before,{kind:'replace',start:1,end:2,text:'e\u0301'}),'Ae\u0301B');
  assert.equal(edit(edit('A👩B',{kind:'insert',at:2,text:'\u200d💻'}),input),'AB');
});

test('STRING-14 INPUT-08 no public toggle, configured value rules remain authoritative',()=>{
  assert.equal(Object.hasOwn(next.settingsSchema.properties,'useGraphemeClusters'),false);
  for (const flag of [true,false]) {
    const s = {useGraphemeClusters:flag};
    assert.equal(next.validate('AB',s),false);
    assert.throws(()=>next.describe(s));
    assert.throws(()=>next.interpret('AB',remove(0,1),s));
    assert.throws(()=>next.merge('AB',[],[remove(0,1)],s));
  }
  assert.throws(()=>edit('A👩‍💻B',remove(1,2),{minLength:3}));
  assert.equal(edit('A👩‍💻B',remove(1,2),{minLength:2}),'AB');
  assert.equal(next.describe({maxLength:5}).maxLength,5);
  assert.throws(()=>edit('a',{kind:'append',text:'\n'},{allowNewlines:false}));
  assert.throws(()=>edit('a',{kind:'insert',at:1,text:'\ud800'}));
  assert.throws(()=>edit('a',{kind:'insert',at:0.5,text:'a'}));
  assert.throws(()=>edit('aaa',{...remove(0,1),extra:true}));
});

test('STRING-14 Unicode 17 each grapheme in all 766 conformance examples is addressable',()=>{
  assert.equal(vectors.length,766);
  for (const [points,stops] of vectors) {
    const value=String.fromCodePoint(...points);
    for (let i=0; i+1<stops.length; i++) {
      assert.equal(edit(value,remove(i,i+1)),
        String.fromCodePoint(...points.slice(0,stops[i]),...points.slice(stops[i+1])));
    }
  }
});

test('STRING-14 rebase after a shift and refuse a split after a concurrent join',()=>{
  const before='A👩‍💻B', intent=next.interpret(before,remove(1,2),{});
  const prior=next.interpret(before,{kind:'prepend',text:'e\u0301'},{});
  const result=next.merge(before,[prior],[intent],{autoResolveConflicts:true});
  const accepted=result.resolutions.find(r=>r.id===result.selectedId);
  assert.equal(accepted.kind,'Apply');
  assert.equal(accepted.effectiveEdits.reduce(next.apply,next.apply(before,prior)),'e\u0301AB');
  const plan=next.merge('ab',[{kind:'insert',at:1,text:'\u0301'}],[remove(0,1)],{autoResolveConflicts:true});
  for (const option of plan.resolutions) {
    if (option.kind !== 'Return') {
      assert.notEqual(option.effectiveEdits.reduce(next.apply,'a\u0301b'),'\u0301b');
    }
  }
});

test('TAGSET-04 remove first, keep duplicates and neutral intent, never revive a concurrent removal',()=>{
  const both=change(['x'],['x']);
  const steps=tags.interpret([],both,{maxTags:1}).operations;
  assert.deepEqual(steps,[change([],['x']),change(['x'],[])]);
  assert.deepEqual(steps.reduce(tags.apply,[]),['x']);
  assert.deepEqual(tags.interpret(['x'],change(['z','x','z'],['x','x']),{}).operations,
    [change([],['x']),change([],['x']),change(['z'],[]),change(['x'],[]),change(['z'],[])]);
  const neutral=tags.interpret(['x'],both,{}).operations;
  const plan=tags.merge(['x'],[change([],['x'])],neutral,{});
  assert.deepEqual(plan.resolutions.find(r=>r.id===plan.selectedId).effectiveEdits,[]);
  assert.deepEqual([change(['x'],[]),change([],['x'])].reduce((v,c)=>
    tags.interpret(v,c,{}).operations.reduce(tags.apply,v),[]),[]);
  assert.throws(()=>oldTags.interpret([],both,{}));
});

test('TAGSET-04 INPUT-08 preserve existing type policy and check final configured membership',()=>{
  for (const x of ['', ' ', '  x ',false,42]) {
    assert.throws(()=>tags.interpret([],change([x],[x]),{}));
    assert.throws(()=>tags.interpret([],change([],[x]),{}));
  }
  assert.deepEqual(tags.interpret([],'  x ',{}).operations,[change(['x'],[])]);
  assert.throws(()=>tags.interpret([],change(['x'],['x']),{allowedTags:['y']}));
  assert.throws(()=>tags.interpret([],change(['x'],['x']),{maxTags:0}));
  assert.throws(()=>tags.interpret([],{...change(['x'],['x']),more:[]},{}));
  assert.deepEqual(tags.interpret(['x'],change(['x'],['x']),{maxTags:1}).operations.reduce(tags.apply,['x']),['x']);
});
