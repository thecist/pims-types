import assert from 'node:assert/strict';
import test from 'node:test';
import tags from '../experiments/resolutions/tag-set.js';
import type {TagEdit} from '../types/tag-set.js';
import type {NonEmpty} from '../contracts/v2/contract.js';
import type {Settings} from '../experiments/v2/tag-set.js';
import {checkResolutionTransition} from '../contracts/v2/resolutions/check.js';

const change=(add:string[],remove:string[]=[]):TagEdit=>({kind:'TagsChanged',add,remove});
const add=(tag:string)=>change([tag]);
const remove=(tag:string)=>change([],[tag]);
const run=(base:string[],committed:TagEdit[],proposed:NonEmpty<TagEdit>,settings:Settings={})=>{
  const result=tags.merge(base,committed,proposed,settings);
  const head=committed.reduce(tags.apply,base);
  const checked=checkResolutionTransition(tags,{base,committedEdits:committed,proposedEdits:proposed,settings},head,result);
  assert.equal(result.resolutions.length,1);
  assert.ok(checked.selected);
  const {value,remaining}=checked.options[0]!;
  return {kind:checked.selected.kind,value,remaining};
};

test('TAGSET-01 redundant adds, remove/re-add and cancelled changes do not revive a removal',()=>{
  const bug=add('bug'), drop=remove('bug'), extra=add('urgent');
  const neutral:NonEmpty<TagEdit>[]=[[bug],[drop,bug],[bug,extra,remove('urgent')],[drop,drop,bug,bug]];
  for (const edits of neutral) {
    assert.deepEqual(run(['bug'],[drop],edits),{kind:'Apply',value:[],remaining:[]});
    assert.deepEqual(tags.merge(['bug'],[drop],edits,{}).resolutions[0],
      {id:'apply',kind:'Apply',label:'Already satisfied',effectiveEdits:[]});
  }
  assert.deepEqual(run(['bug'],[drop],[bug,extra]),{kind:'Apply',value:['urgent'],remaining:[]});
  assert.deepEqual(run([],[bug],[bug,drop]),{kind:'Apply',value:['bug'],remaining:[]});
  assert.deepEqual(run([],[bug],[bug]),{kind:'Apply',value:['bug'],remaining:[]});
});

test('TAGSET-01/02 every three-tag base, head and proposed membership agrees with the set rule',()=>{
  const universe=['a','b','z'];
  const sets=Array.from({length:8},(_,mask)=>universe.filter((_,i)=>mask & (1<<i)));
  for(const base of sets) for(const head of sets) for(const target of sets) {
    // Derive expected membership directly, without using the implementation's fold.
    const removeTags=base.filter(t=>!target.includes(t));
    const additions=target.filter(t=>!base.includes(t)).reverse();
    const input=change(additions,removeTags);
    const committed=[tags.diff(base,head)];
    for(let maxTags=Math.max(base.length,head.length,target.length);maxTags<=3;maxTags++) {
      const settings={maxTags};
      const {operations}=tags.interpret(base,input,settings);
      const saved=head.filter(t=>!removeTags.includes(t));
      const fresh=additions.filter(t=>!head.includes(t));
      const free=maxTags-saved.length;
      const expected=[...saved,...fresh.slice(0,free)].sort();
      const rest=fresh.slice(free);
      const result=run(base,committed,operations,settings);
      assert.deepEqual(result.value,expected);
      if (!rest.length) assert.equal(result.kind,'Apply');
      else if (expected.length===head.length && expected.every((t,i)=>head[i]===t)) {
        assert.equal(result.kind,'Return');
        assert.deepEqual(result.remaining,operations);
      } else {
        assert.equal(result.kind,'Partial');
        assert.deepEqual(result.remaining,rest.map(add));
      }
      const together=run(base,committed,operations,{...settings,atomic:true});
      assert.equal(together.kind,rest.length?'Return':'Apply');
      assert.deepEqual(together.value,rest.length?head:expected);
    }
  }
});

test('TAGSET-02 fill slots by surviving submission order with one actionable remainder',()=>{
  for (const [maxTags,committed,asked,fits] of [
    [2,['work'],['z','a'],1],[3,['work'],['bug','docs','urgent'],2],
    [7,['one','three','two','zero'],['a','b','c','d','e','f','g'],3],
    [64,['work'],Array.from({length:64},(_,i)=>String(63-i)),63]
  ] as const) {
    const edits=asked.map(add) as [TagEdit,...TagEdit[]];
    assert.deepEqual(run([],committed.map(add),edits,{maxTags}),{
      kind:'Partial',value:[...committed,...asked.slice(0,fits)].sort(),remaining:edits.slice(fits)
    });
    const offer=tags.merge([],committed.map(add),edits,{maxTags}).resolutions[0];
    assert.equal(offer.kind,'Partial');
    assert.match(offer.reason,/remove|free|make room/i);
    assert.ok(offer.reason.includes(String(maxTags)));
  }
  const a=add('a'),z=add('z'),work=add('work');
  assert.deepEqual(run([],[work],[z,a,z],{maxTags:2}),{kind:'Partial',value:['work','z'],remaining:[a]});
  assert.deepEqual(run([],[work],[z,a,remove('z'),z],{maxTags:2}),{kind:'Partial',value:['a','work'],remaining:[z]});
  assert.deepEqual(run(['old'],[work],[z,remove('old'),a],{maxTags:2}),{kind:'Partial',value:['work','z'],remaining:[a]});
});

test('TAGSET-02 no room, whole-proposal atomicity, explicit review and invalid standalone work',()=>{
  const asked=[remove('old'),add('bug'),add('urgent')] as const;
  const active=[add('work')];
  assert.deepEqual(run(['old'],active,asked,{atomic:true,maxTags:2}),
    {kind:'Return',value:['old','work'],remaining:asked});
  assert.deepEqual(run([],active,[add('bug')],{maxTags:1}),{kind:'Return',value:['work'],remaining:[add('bug')]});
  const manual=tags.merge([],active,[add('bug')],{autoResolveConflicts:false});
  assert.equal(manual.selectedId,null);
  assert.ok(manual.reason);
  assert.deepEqual(manual.resolutions.map(o=>o.kind).sort(),['Apply','Return']);
  const paused=tags.merge([],active,[add('bug'),add('urgent')],{maxTags:2,autoResolveConflicts:false});
  assert.equal(paused.selectedId,null);
  assert.ok(paused.resolutions.some(o=>o.kind==='Partial'));
  assert.throws(()=>tags.merge([],active,[add('bug'),add('urgent')],{maxTags:1}));
  assert.throws(()=>tags.interpret([],change(['bug','urgent']),{maxTags:1}));
});

test('TAGSET-03 TYPE-06 preserve ordered compound members, removals, raw commas and invalid inputs',()=>{
  const input=change(['z','a'],['old']);
  assert.deepEqual(tags.interpret(['old'],input,{maxTags:2}),{operations:[remove('old'),add('z'),add('a')]});
  assert.deepEqual(input,change(['z','a'],['old']));
  assert.deepEqual(tags.interpret([],'bug, urgent',{}),{operations:[add('bug, urgent')]});
  assert.deepEqual(tags.interpret([],change(['a','a','z']),{}),{operations:[add('a'),add('a'),add('z')]});
  for(const invalid of [change(['a'],['a']),change([' ']),change(['a ']),{...input,atomic:true}]) {
    assert.throws(()=>tags.interpret([],invalid,{}));
  }
  assert.throws(()=>tags.interpret([],change(['a','z']),{allowedTags:['a']}));
});
