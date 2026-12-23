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

// These are promises of the three adapters when configured to choose.
// The general resolution contract still permits an explicit null selection.
test('TYPE-08 always-resolve mode selects faithful outcomes for these three packages',()=>{
  const enabled={autoResolveConflicts:true};
  const target={milliseconds:1800000}, stale={baseIsCurrent:false};
  const later=duration.interpret(target,'+15m',enabled);
  const other=duration.interpret(target,'+10m',enabled);
  const selected=(plan:{selectedId:string|null,resolutions:readonly {kind:string,id:string}[]})=>{
    assert.equal(plan.resolutions.filter(o=>o.id===plan.selectedId).length,1);
    return plan.resolutions.find(o=>o.id===plan.selectedId)?.kind;
  };
  assert.equal(selected(duration.merge(target,[later],[other],{...enabled,strategy:'latestSubmission'},stale)),'Apply');
  assert.equal(selected(duration.merge(target,[later],[other],{...enabled,strategy:'requireLatestVersion'},stale)),'Return');
  assert.equal(selected(duration.merge(target,[later],[later],enabled,stale)),'Apply');
  const limited={...enabled,maxTags:2};
  assert.equal(selected(tags.merge([], [add('x')],[add('a')],limited)),'Apply');
  assert.equal(selected(tags.merge([], [add('x')],[add('z'),add('a')],limited)),'Partial');
  assert.equal(selected(tags.merge([], [add('x')],[add('z'),add('a')],{...limited,atomic:true})),'Return');
  const outer=replace(0,3,'Alex'),inner=replace(1,2,'i');
  assert.equal(selected(string.merge('Sam',[outer],[replace(0,3,'Sue')],enabled)),'Apply');
  assert.equal(selected(string.merge('Sam',[outer],[inner],enabled)),'Return');
  assert.equal(selected(string.merge('Sam',[outer],[inner,append('!')],enabled)),'Partial');
});

test('DURATION-02 REVIEW-09 compare intended targets without combining the adjustments',()=>{
  const base={milliseconds:1800000},head={milliseconds:2700000};
  const settings={strategy:'latestSubmission',autoResolveConflicts:false} as const;
  const committedEdits=[duration.interpret(base,'+15m',settings)];
  const proposedEdits=[duration.interpret(base,'+10m',settings)] as const;
  const plan=duration.merge(base,committedEdits,proposedEdits,settings,{baseIsCurrent:false});
  assert.equal(plan.selectedId,null);
  const checked=checkResolutionTransition(duration,{base,committedEdits,proposedEdits,settings},head,plan);
  assert.deepEqual(checked.options.map(o=>o.value.milliseconds).sort(),[2400000,2700000]);
  assert.deepEqual(checked.options.find(o=>o.value.milliseconds===2700000)?.remaining,proposedEdits);
});

test('TAGSET-02 REVIEW-08/09 one ordered partial keeps committed tags and uses space freed by a removal',()=>{
  const proposed=[remove('a'),add('bug'),add('urgent')] as const;
  const req={base:['a'],committedEdits:[add('work')],proposedEdits:proposed,settings:{maxTags:2}};
  const plan=tags.merge(req.base,req.committedEdits,proposed,req.settings);
  const {selected,options}=checkResolutionTransition(tags,req,['a','work'],plan);
  assert.equal(selected?.kind,'Partial');
  assert.deepEqual(options.map(o=>[o.value,o.remaining]),[[['bug','work'],[add('urgent')]]]);
  assert.deepEqual(tags.merge(req.base,[],proposed,req.settings).resolutions[0].kind,'Apply');
});

test('TYPE-04 resolution preferences cannot mask malformed settings',()=>{
  const bad={autoResolveConflicts:'false' as unknown as boolean};
  assert.throws(()=>duration.merge({milliseconds:0},[],[duration.interpret({milliseconds:0},'+1m',{})],bad,{baseIsCurrent:true}));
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

test('STRING-05 REVIEW-08/09 a vanished inner selection returns the original operation and offers an explicit alternative',()=>{
  const inner=replace(1,2,'i'),outer=replace(0,3,'Alex');
  const removed:Edit[]=[{kind:'delete',start:0,end:3},{kind:'insert',at:0,text:'Alex'}];
  const move:Edit[]=[{kind:'insert',at:1,text:'-'},{kind:'prepend',text:'Dear '},append('!')];
  for(const [log,head,alternative,reason] of [
    [[outer],'Alex','Aiex',/replaced/],[removed,'Alex','Alexi',/removed/],
    [[outer,...move],'Dear A-lex!','Dear A-iex!',/replaced/],
    [[{kind:'prepend',text:'Z'},replace(1,4,'Alex')],'ZAlex','ZAiex',/replaced/]
  ] as const) {
    for (const autoResolveConflicts of [false,true]) {
      const settings={autoResolveConflicts};
      const plan=string.merge('Sam',log,[inner],settings);
      const request={base:'Sam',committedEdits:log,proposedEdits:[inner] as const,settings};
      const {options}=checkResolutionTransition(string,request,head,plan);
      assert.equal(plan.selectedId,autoResolveConflicts?'return':null);
      assert.deepEqual(options.find(o=>o.id==='return'),{id:'return',value:head,remaining:[inner]});
      assert.deepEqual(options.find(o=>o.id==='apply'),{id:'apply',value:alternative,remaining:[]});
      const back=plan.resolutions.find(o=>o.kind==='Return');
      assert.match(back!.reason,reason);
      if (!autoResolveConflicts) assert.match(plan.reason!,reason);
    }
  }
});

// Ranges refer to the pre-state of each operation on its own branch.
const insertAt=(at:number,text:string):Edit=>({kind:'insert',at,text});
const cut=(start:number,end:number):Edit=>({kind:'delete',start,end});
type Steps=readonly [Edit,...Edit[]];
function resolveText(base:string,committedEdits:Steps,proposedEdits:Steps,extra={}) {
  const settings={autoResolveConflicts:true,...extra};
  for (const branch of [committedEdits,proposedEdits]) {
    branch.reduce((v,e)=>string.apply(v,string.interpret(v,e,settings)),base);
  }
  const result=string.merge(base,committedEdits,proposedEdits,settings);
  const head=committedEdits.reduce(string.apply,base);
  const checked=checkResolutionTransition(string,{base,committedEdits,proposedEdits,settings},head,result);
  return {result,...checked,chosen:checked.options.find(o=>o.id===result.selectedId)};
}

test('STRING-08 HISTORY-02 delayed letter and independent punctuation survive in the right places',()=>{
  const name=[replace(0,3,'Alex')] as const;
  const inner=replace(1,2,'i'), bang=append('!');
  for (const batch of [[inner,bang],[bang,inner],[inner,insertAt(3,'!')],[insertAt(3,'!'),inner]] as const) {
    const normal=resolveText('Sam',name,batch);
    assert.equal(normal.chosen?.value,'Alex!');
    assert.equal(normal.selected?.kind,'Partial');
    assert.deepEqual(normal.chosen?.remaining,[inner]);
    assert.equal(resolveText('Sam',batch,name).chosen?.value,'Alex!');
    const manual=resolveText('Sam',name,batch,{autoResolveConflicts:false});
    assert.equal(manual.selected,null);
    assert.deepEqual(manual.result.resolutions,normal.result.resolutions);
    assert.ok(manual.options.some(o=>o.value==='Aiex!'));
  }
  const cancelled=[inner,bang,cut(3,4)] as const;
  assert.equal(resolveText('Sam',name,cancelled).chosen?.value,'Alex');
  assert.equal(resolveText('Sam',cancelled,name).chosen?.value,'Alex');
  const retyped=[cut(0,3),insertAt(0,'Alex')] as const;
  assert.equal(resolveText('Sam',retyped,[inner,bang]).chosen?.value,'Alex!');
  assert.equal(resolveText('Sam',[inner,bang],retyped).chosen?.value,'Alex!');
});

test('STRING-09 RENDER-04 separate surrounding insertions differ from a paste and a fresh edit',()=>{
  const base='Meet Sam Lee today',outer=[replace(5,12,'Alex')] as const;
  const left=insertAt(5,'('),right=insertAt(12,')'),inner=replace(6,7,'i');
  for(const ops of [[inner,right,left],[right,left,replace(7,8,'i')],[left,replace(7,8,'i'),insertAt(13,')')],
                    [replace(6,7,'iiii'),insertAt(15,')'),left],[cut(6,7),insertAt(11,')'),left],
                    [insertAt(6,'i'),insertAt(13,')'),left]] as const) {
    assert.equal(resolveText(base,outer,ops).chosen?.value,'Meet (Alex) today');
    assert.equal(resolveText(base,ops,outer).chosen?.value,'Meet (Alex) today');
  }
  for(const word of ['(Sam Lee)','(Sim Lee)']) {
    const paste=[replace(5,12,word)] as const;
    assert.equal(resolveText(base,outer,paste).chosen?.value,'Meet '+word+' today');
    assert.equal(resolveText(base,paste,outer).chosen?.value,'Meet Alex today');
  }
  assert.equal(resolveText('Meet Alex today',[append('!')],[inner,insertAt(9,')'),left]).chosen?.value,'Meet (Aiex) today!');
});

test('STRING-07–09 no language assumptions, widened replacements, independent and dependent edits',()=>{
  const outer=[replace(0,3,'5678')] as const;
  const inner=replace(1,2,'99'),next=replace(2,3,'@');
  const ops=[inner,next,insertAt(4,'+')] as const;
  const split=resolveText('123',outer,ops);
  assert.equal(split.chosen?.value,'5678+');
  assert.deepEqual(split.chosen?.remaining,[inner,next]);
  assert.equal(resolveText('123',ops,outer).chosen?.value,'5678+');
  assert.equal(resolveText('Sam',[replace(0,3,'Ham')],[cut(1,2)]).chosen?.value,'Ham');
  assert.equal(resolveText('a123b',[replace(1,4,'X')],[replace(2,3,'ZZZ'),replace(6,7,'B')]).chosen?.value,'aXB');
  const letter=replace(1,2,'i');
  assert.equal(resolveText('Sam',[{kind:'prepend',text:'Z'}],[letter,append('!')]).chosen?.value,'ZSim!');
  assert.equal(resolveText('Sam',[replace(1,2,'b')],[letter,append('!')]).chosen?.value,'Sim!');
  const shifted=resolveText('Sam',[{kind:'prepend',text:'Dear '},replace(5,8,'Alex')],[letter,append('!')]);
  assert.equal(shifted.chosen?.value,'Dear Alex!');
});

test('STRING-06/09 a safe edge can fit when offset transfer cannot, while invalid survivors stay blocked',()=>{
  const outside=[replace(0,3,'Alex')] as const;
  const fit=resolveText('Sam',outside,[replace(1,2,'ii'),append('!')],{maxLength:5});
  assert.equal(fit.chosen?.value,'Alex!');
  assert.deepEqual(fit.chosen?.remaining,[replace(1,2,'ii')]);
  const blocked=resolveText('Sam',outside,[replace(1,2,'i'),append('!')],{maxLength:4});
  assert.equal(blocked.chosen?.value,'Alex');
  assert.equal(blocked.selected?.kind,'Return');
  const emoji=[replace(1,4,'i'),append('!')] as const;
  const flags={useGraphemeClusters:true};
  assert.equal(resolveText('A👩‍💻B',[replace(0,5,'👨‍👧')],emoji,flags).chosen?.value,'👨‍👧!');
  assert.throws(()=>resolveText('A👩‍💻B',[replace(0,5,'ZZ')],[cut(1,2),append('!')],flags),/grapheme/);
});

test('STRING-08/09 independent edges use the actual head for validation, including prior edits to the target',()=>{
  // Omitting the lost deletion makes a hypothetical proposal too long on
  // the old base. The real submission and the actual new head both fit.
  const short=resolveText('Sam',[replace(0,3,'X')],[cut(1,2),append('!')],{maxLength:3});
  assert.equal(short.chosen?.value,'X!');
  assert.deepEqual(short.chosen?.remaining,[cut(1,2)]);
  const multi=resolveText('Sam',[replace(1,2,'p'),replace(0,3,'Alex')],[replace(1,2,'i'),append('!')]);
  assert.equal(multi.chosen?.value,'Alex!');
  const moved=resolveText('abc',[replace(0,3,'xyz')],[insertAt(3,')'),insertAt(0,'('),replace(2,3,'longer')]);
  assert.equal(moved.chosen?.value,'(xyz)');
  assert.deepEqual(moved.chosen?.remaining,[replace(2,3,'longer')]);
  // Two disjoint old targets, plus three independent positions in between.
  const inner=[replace(1,2,'iii'),insertAt(5,'!'),replace(8,9,'k'),insertAt(10,')'),insertAt(7,'(')] as const;
  const two=resolveText('Sam Bob',[replace(0,3,'Alex'),replace(5,8,'T')],inner);
  assert.equal(two.chosen?.value,'Alex! (T)');
  assert.deepEqual(two.chosen?.remaining,[inner[0],inner[2]]);
  assert.throws(()=>string.merge('Sam',[replace(0,3,'Z')],[replace(1,2,'ii'),append('!')],{maxLength:3}));
});

test('STRING-09 an edit cancelled together with a lost target cannot survive on its own',()=>{
  const outer=[replace(0,3,'Alex')] as const;
  const mixed=[insertAt(0,'('),replace(2,3,'i'),cut(0,3)] as const;
  const cancelled=resolveText('Sam',outer,mixed);
  assert.equal(cancelled.chosen?.value,'Alex');
  assert.equal(cancelled.selected?.kind,'Return');
  for(const suffix of [append('!'),insertAt(1,'!')]) {
    const withSuffix=resolveText('Sam',outer,[...mixed,suffix]);
    assert.equal(withSuffix.chosen?.value,'Alex!');
    assert.deepEqual(withSuffix.chosen?.remaining,mixed);
  }
  const reordered=resolveText('Sam',outer,[mixed[0],insertAt(4,'!'),mixed[1],mixed[2]]);
  assert.equal(reordered.chosen?.value,'Alex!');
  assert.deepEqual(reordered.chosen?.remaining,mixed);
});

test('STRING-10/11 REVIEW-09 a proper subrange follows the original target even at either edge',()=>{
  const outer=[replace(0,7,'Alex')] as const;
  for(const [edit,alternative] of [
    [replace(0,3,'Sue'),'Suex'], [replace(1,3,'ue'),'Auex'], [replace(4,7,'Sue'),'AlexSue']
  ] as const) {
    const base='Sam Lee', batch=[edit] as const;
    const normal=resolveText(base,outer,batch);
    assert.equal(normal.chosen?.value,'Alex');
    assert.equal(normal.selected?.kind,'Return');
    assert.deepEqual(normal.chosen?.remaining,batch);
    const offered=normal.options.find(o=>o.value===alternative);
    assert.ok(offered);
    assert.notEqual(offered.id,normal.result.selectedId);
    const reverse=resolveText(base,batch,outer);
    assert.equal(reverse.chosen?.value,'Alex');
    assert.equal(reverse.selected?.kind,'Apply');
    const retyped=[cut(0,7),insertAt(0,'Alex')] as const;
    assert.equal(resolveText(base,retyped,batch).chosen?.value,'Alex');
    assert.equal(resolveText(base,batch,retyped).chosen?.value,'Alex');
    assert.equal(resolveText(base,retyped,[edit,append('!')]).chosen?.value,'Alex!');
    const manual=resolveText(base,outer,batch,{autoResolveConflicts:false});
    assert.equal(manual.selected,null);
    assert.deepEqual(manual.options,normal.options);
    const [first,second,...others]=normal.result.resolutions;
    assert.ok(second);
    const reordered=checkResolutionTransition(string,
      {base,committedEdits:outer,proposedEdits:batch,settings:{autoResolveConflicts:true}},'Alex',
      {...normal.result,resolutions:[second,first,...others]});
    assert.equal(reordered.selected?.id,normal.result.selectedId);
    assert.equal(reordered.options.find(o=>o.id===reordered.selected?.id)?.value,'Alex');
  }
});

test('STRING-08–11 independent edits survive around a shared boundary in either order',()=>{
  const base='Sam Lee',outer=[replace(0,7,'Alex')] as const;
  for(const edit of [replace(0,3,'Sue'),replace(1,3,'ue'),replace(4,7,'Sue'),replace(0,3,'Z'),replace(4,7,'longer')]){
    for(const batch of [[edit,append('!')],[append('!'),edit],[insertAt(7,'!'),edit]] as const) {
      const merge=resolveText(base,outer,batch);
      assert.equal(merge.chosen?.value,'Alex!');
      assert.equal(merge.selected?.kind,'Partial');
      assert.deepEqual(merge.chosen?.remaining,[edit]);
      assert.equal(resolveText(base,batch,outer).chosen?.value,'Alex!');
    }
  }
  const wrap=[insertAt(7,')'),insertAt(0,'('),replace(1,4,'Sue')] as const;
  assert.equal(resolveText(base,outer,wrap).chosen?.value,'(Alex)');
  assert.equal(resolveText(base,wrap,outer).chosen?.value,'(Alex)');
  assert.equal(resolveText(base,[insertAt(0,'Z'),replace(1,8,'Alex')],[replace(0,3,'Sue')]).chosen?.value,'ZAlex');
});

test('STRING-11 keep fresh edits, equal ranges, crossing overlaps and boundary insertions distinct',()=>{
  const base='Sam Lee',outer=[replace(0,7,'Alex')] as const;
  const fresh=resolveText('Alex',[append('!')],[replace(0,3,'Sue')]);
  assert.equal(fresh.chosen?.value,'Suex!');
  const direct=string.merge('Alex',[],[replace(0,3,'Sue')],{autoResolveConflicts:true});
  const choice=direct.resolutions.find(r=>r.id===direct.selectedId);
  assert.ok(choice?.kind==='Apply');
  assert.equal(choice.effectiveEdits.reduce(string.apply,'Alex'),'Suex');
  const equal=[replace(0,7,'Sue')] as const;
  assert.equal(resolveText(base,outer,equal).chosen?.value,'Sue');
  assert.equal(resolveText(base,equal,outer).chosen?.value,'Alex');
  const crossing=[replace(2,9,'Jim')] as const;
  assert.equal(resolveText(base+'!Z',outer,crossing).chosen?.value,'AlJim');
  assert.equal(resolveText(base+'!Z',crossing,outer).chosen?.value,'Alex');
  const edges=[insertAt(7,')'),insertAt(0,'(')] as const;
  assert.equal(resolveText(base,outer,edges).chosen?.value,'(Alex)');
  assert.equal(resolveText(base,edges,outer).chosen?.value,'(Alex)');
});

test('STRING-06 exact code point inputs and length limits, optional whole grapheme boundaries',()=>{
  const settings={useGraphemeClusters:true,maxLength:15};
  const edit:Edit={kind:'delete',start:1,end:2};
  const bad={...settings,useGraphemeClusters:1};
  assert.equal(string.validate('abc',bad as unknown as typeof settings),false);
  assert.throws(()=>string.describe(bad as unknown as typeof settings));
  for (const group of ['e\u0301','👩‍💻','👩🏿','🇳🇬','\r\n','👨‍👩‍👦','क्‍ष']) {
    const s='A'+group+'B';
    const whole:Edit={kind:'delete',start:1,end:1+[...group].length};
    assert.deepEqual(string.interpret(s,edit,{}),edit);
    assert.deepEqual(string.interpret(s,whole,settings),whole);
    assert.equal(string.apply(s,whole),'AB');
    assert.throws(()=>string.interpret(s,edit,settings),/grapheme/);
    assert.throws(()=>string.interpret(s,{kind:'insert',at:2,text:'x'},settings),/grapheme/);
    assert.throws(()=>string.merge(s,[],[edit],settings),/grapheme/);
    assert.equal(string.validate(s,{...settings,maxLength:3}),false);
  }
  assert.deepEqual(string.interpret('A👩💻B',edit,settings),edit);
});

test('STRING-06 do not split a cluster formed by another edit or expand the original deletion',()=>{
  for(const [s,a,b,head] of [
    ['👩💻',{kind:'insert',at:1,text:'\u200d'},{kind:'delete',start:1,end:2},'👩‍💻'],
    ['Cafe',append('\u0301'),{kind:'delete',start:3,end:4},'Cafe\u0301']
  ] as const) {
    for(const autoResolveConflicts of [true,false]){
      const settings={autoResolveConflicts,useGraphemeClusters:true};
      const plan=string.merge(s,[a],[b],settings);
      const request={base:s,committedEdits:[a],proposedEdits:[b] as const,settings};
      const {options}=checkResolutionTransition(string,request,head,plan);
      assert.equal(plan.selectedId,autoResolveConflicts?'return':null);
      assert.deepEqual(options,[{id:'return',value:head,remaining:[b]}]);
      assert.match(plan.resolutions[0].kind==='Return'?plan.resolutions[0].reason:'',/grapheme/);
    }
  }
});

test('STRING-07 the same operations use the same rules in financial and ordinary text',()=>{
  const plan=(s:string)=>string.merge(s,[replace(4,8,'Sam')],[replace(10,13,'200')],{});
  assert.deepEqual(plan('Pay Alex $100'),plan('Tag Alex ~100'));
});

test('STRING-03–05 surviving selections follow relative positions, without a general larger-range rule',()=>{
  const name=replace(0,3,'Alex'),middle=replace(1,2,'i');
  function result(base:string,committed:Edit[],proposed:[Edit,...Edit[]]){
    const plan=string.merge(base,committed,proposed,{autoResolveConflicts:true});
    const picked=plan.resolutions.find(o=>o.id===plan.selectedId);
    assert.equal(picked?.kind,'Apply');
    return [...committed,...picked.effectiveEdits].reduce((v,e)=>string.apply(v,e),base);
  }
  assert.equal(string.merge('Sam',[name],[middle],{}).selectedId,null);
  assert.equal(result('Sam',[middle],[name]),'Alex');
  assert.equal(result('Sam',[{kind:'prepend',text:'Z'}],[middle]),'ZSim');
  assert.equal(result('Sam',[{kind:'insert',at:1,text:'-'},{kind:'prepend',text:'Dear '},append('!')],[middle]),'Dear S-im!');
  assert.equal(result('Sam',[replace(1,2,'b')],[middle]),'Sim');
  assert.equal(result('Sam',[middle],[middle]),'Sim');
  assert.equal(result('abcd',[replace(0,3,'ABC')],[replace(2,4,'XY')]),'ABXY');
  assert.equal(result('Sam',[{kind:'delete',start:0,end:3},{kind:'insert',at:0,text:'Ham'}],[{kind:'delete',start:1,end:2}]),'Ham');
  const d:Edit={kind:'delete',start:0,end:1};
  assert.equal(result('abc',[{kind:'insert',at:1,text:'X'}],[d,d,{kind:'insert',at:0,text:'z'}]),'Xzc');
  assert.equal(result('👩💻',[{kind:'insert',at:1,text:'\u200d'}],[{...d,start:1,end:2}]),'👩\u200d');
  assert.equal(result('Hello',[append(' world')],[{kind:'insert',at:5,text:'!'}]),'Hello! world');
  assert.equal(result('Hello',[append(' world')],[append('!')]),'Hello world!');
});
