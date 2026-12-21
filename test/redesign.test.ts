import assert from 'node:assert/strict';
import test from 'node:test';
import {checkResolutionTransition} from '../contracts/v2/resolutions/check.js';
import duration from '../experiments/resolutions/duration.js';
import tags from '../experiments/resolutions/tag-set.js';
import string from '../experiments/resolutions/string.js';
import type {Edit} from '../types/string.js';
import type {TagEdit} from '../types/tag-set.js';

const add = (tag:string):TagEdit=>({kind:'TagsChanged',add:[tag],remove:[]});
const remove = (tag:string):TagEdit=>({kind:'TagsChanged',add:[],remove:[tag]});
const append = (text:string):Edit=>({kind:'append',text});
const replace = (start:number,end:number,text:string):Edit=>({kind:'replace',start,end,text});

test('REVIEW-09 Duration leaves a multiplied head and an adjustment for explicit review',()=>{
  const base={seconds:600}, head={seconds:1200};
  const committed=[duration.interpret(base,'*2',{})], proposal=[duration.interpret(base,'+5m',{})] as const;
  const plan=duration.merge(base,committed,proposal,{});
  assert.equal(plan.selectedId,null);
  const checked=checkResolutionTransition(duration,{base,committedEdits:committed,proposedEdits:proposal,settings:{}},head,plan);
  assert.deepEqual(checked.options.map(o=>o.value.seconds).sort(),[1200,1500]);
  assert.deepEqual(checked.options.find(o=>o.value.seconds===1200)?.remaining,proposal);
  const combined=duration.merge(base,proposal,proposal,{});
  assert.equal(combined.resolutions.find(o=>o.id===combined.selectedId)?.kind,'Apply');
  const limited=duration.merge(base,proposal,proposal,{maxSeconds:900});
  assert.equal(limited.resolutions.find(o=>o.id===limited.selectedId)?.kind,'Return');
  assert.equal(duration.merge(base,proposal,proposal,{autoResolveConflicts:false}).selectedId,null);
});

test('REVIEW-08/09 TagSet offers two independent splits and a return when one slot remains',()=>{
  const input=[add('bug'),add('urgent')] as const;
  const settings={maxTags:2};
  const plan=tags.merge([],[add('work')],input,settings);
  assert.equal(plan.selectedId,null);
  const req={base:[] as string[],committedEdits:[add('work')],proposedEdits:input,settings};
  const checked=checkResolutionTransition(tags,req,['work'],plan);
  assert.deepEqual(checked.options.sort((x,y)=>x.id.localeCompare(y.id)).map(o=>[o.value,o.remaining]),[
    [['bug','work'],[add('urgent')]],[['urgent','work'],[add('bug')]],[['work'],input]
  ]);
  for (const p of [tags.merge([],[add('work')],input,{...settings,atomic:true}),
    tags.merge([],[add('work')],[{kind:'TagsChanged',add:['bug','urgent'],remove:[]}],settings)]) {
    assert.deepEqual(p.resolutions.map(o=>o.kind),['Return']);
  }
  const partial=tags.merge(['bug'],[remove('bug')],input,{});
  const selected=partial.resolutions.find(o=>o.id===partial.selectedId);
  assert.equal(selected?.kind,'Partial');
  assert.deepEqual(selected.unresolvedIndices,[0]);
  assert.deepEqual(selected.effectiveEdits,[add('urgent')]);
  const bound=tags.merge(['bug'],[remove('bug')],[{kind:'TagsChanged',add:['bug','urgent'],remove:[]},remove('urgent')],{});
  assert.ok(bound.resolutions.every(o=>o.kind!=='Partial'));
});

test('REVIEW-08 independent removals free a slot in each offered TagSet split',()=>{
  const proposed=[remove('a'),add('bug'),add('urgent')] as const;
  const req={base:['a'],committedEdits:[add('work')],proposedEdits:proposed,settings:{maxTags:2}};
  const plan=tags.merge(req.base,req.committedEdits,proposed,req.settings);
  assert.equal(plan.selectedId,null);
  const {options}=checkResolutionTransition(tags,req,['a','work'],plan);
  assert.deepEqual(options.filter(o=>o.id!=='return').map(o=>[o.value,o.remaining]),[
    [['bug','work'],[add('urgent')]],[['urgent','work'],[add('bug')]]
  ]);
});

test('REVIEW-08/09 fill available slots without selecting a priority or offering truncated alternatives',()=>{
  const input=[add('bug'),add('urgent'),add('docs')] as const;
  const plan=tags.merge([],[add('work')],input,{maxTags:3});
  assert.equal(plan.selectedId,null);
  const parts=plan.resolutions.filter(o=>o.kind==='Partial');
  assert.deepEqual(parts.map(o=>o.unresolvedIndices).sort(),[[0],[1],[2]]);
  for (const p of parts) {
    assert.deepEqual(p.effectiveEdits,input.filter((_,i)=>!p.unresolvedIndices.includes(i)));
  }
  const compound:TagEdit={kind:'TagsChanged',add:['a','b'],remove:[]};
  const unequal=tags.merge([],[add('work'),add('home')],[compound,add('c'),add('d')],{maxTags:4});
  assert.deepEqual(unequal.resolutions.filter(o=>o.kind==='Partial').map(o=>o.unresolvedIndices).sort(),[[0],[1,2]]);
  const many=[add('x'),...Array.from({length:63},(_,i)=>add(String(i)))] as const;
  const capped=tags.merge([],[add('work')],many,{maxTags:64});
  assert.deepEqual(capped.resolutions.map(o=>o.kind),['Return']);
  assert.equal(capped.selectedId,null);
});

test('TYPE-04 resolution preferences cannot mask malformed settings',()=>{
  const bad={autoResolveConflicts:'false' as unknown as boolean};
  assert.throws(()=>duration.merge({seconds:0},[],[duration.interpret({seconds:0},'+1m',{})],bad));
  assert.throws(()=>tags.merge([],[],[add('tag')],bad));
  assert.throws(()=>string.merge('',[],[append('a')],bad));
});

test('REVIEW-08 STRING-03 independent capitalization can fit while the original append is returned',()=>{
  const settings={maxLength:3,autoResolveConflicts:true};
  const proposed=[replace(0,1,'A'),append('?')] as const;
  const plan=string.merge('ab',[append('!')],proposed,settings);
  const req={base:'ab',committedEdits:[append('!')],proposedEdits:proposed,settings};
  const {selected,options}=checkResolutionTransition(string,req,'ab!',plan);
  assert.equal(selected?.kind,'Partial');
  assert.deepEqual(options.find(o=>o.id===plan.selectedId),{id:plan.selectedId,value:'Ab!',remaining:[append('?')]});
  assert.equal(string.merge('ab',[append('!')],proposed,{maxLength:3}).selectedId,null);
  const whole=string.merge('ab',[append('!')],[append('?')],settings);
  assert.equal(whole.resolutions.find(o=>o.id===whole.selectedId)?.kind,'Return');
  const linked=string.merge('ab',[append('!')],[append('c'),replace(2,3,'X')],settings);
  assert.deepEqual(linked.resolutions.map(o=>o.kind),['Return']);
});

test('STRING-03 REVIEW-08 a reviewer can keep a disputed amount and accept an independent greeting',()=>{
  const base='Pay Alex $100',head='Pay Alex $200 by Friday';
  const committedEdits=[replace(10,13,'200'),append(' by Friday')];
  const proposedEdits=[replace(10,13,'300'),{kind:'prepend',text:'Please '}] as const;
  for (const autoResolveConflicts of [false,true]) {
    const settings={autoResolveConflicts};
    const plan=string.merge(base,committedEdits,proposedEdits,settings);
    const {options,selected}=checkResolutionTransition(string,{base,committedEdits,proposedEdits,settings},head,plan);
    assert.equal(selected?.kind,autoResolveConflicts?'Apply':undefined);
    assert.equal(options.find(o=>o.id==='apply')?.value,'Please Pay Alex $300 by Friday');
    const part=plan.resolutions.find(o=>o.kind==='Partial');
    assert.ok(part);
    assert.deepEqual(options.find(o=>o.id===part.id),{id:part.id,value:'Please '+head,remaining:[proposedEdits[0]]});
  }
});

test('STRING-04 the redesign preserves operations, independent text, Unicode, and both conflict orders',()=>{
  const name=replace(0,3,'Alex'),middle=replace(1,2,'i');
  function result(base:string,committed:Edit[],proposed:[Edit,...Edit[]]){
    const plan=string.merge(base,committed,proposed,{autoResolveConflicts:true});
    const picked=plan.resolutions.find(o=>o.id===plan.selectedId);
    assert.equal(picked?.kind,'Apply');
    return [...committed,...picked.effectiveEdits].reduce((v,e)=>string.apply(v,e),base);
  }
  assert.equal(string.merge('Sam',[name],[middle],{}).selectedId,null);
  assert.equal(result('Sam',[name],[middle]),'Aiex');
  assert.equal(result('Sam',[middle],[name]),'Alex');
  assert.equal(result('Sam',[{kind:'delete',start:0,end:3},{kind:'insert',at:0,text:'Alex'}],[middle]),'Alexi');
  const d:Edit={kind:'delete',start:0,end:1};
  assert.equal(result('abc',[{kind:'insert',at:1,text:'X'}],[d,d,{kind:'insert',at:0,text:'z'}]),'Xzc');
  assert.equal(result('👩💻',[{kind:'insert',at:1,text:'\u200d'}],[{...d,start:1,end:2}]),'👩\u200d');
  assert.equal(result('Hello',[append(' world')],[{kind:'insert',at:5,text:'!'}]),'Hello! world');
  assert.equal(result('Hello',[append(' world')],[append('!')]),'Hello world!');
});
