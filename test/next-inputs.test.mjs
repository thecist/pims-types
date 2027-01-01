import assert from 'node:assert/strict';
import test from 'node:test';
import next from '../dist/next/string/index.js';
import markdown from '../dist/next/markdown/index.js';
import tags from '../dist/next/tag-set/index.js';
import old from '../dist/packages/string/index.js';
import oldTags from '../dist/packages/tag-set/index.js';
import {offsets} from '../dist/packages/string/graphemes.js';
import {vectors} from '../dist/test/grapheme-vectors.js';

const remove = (start,end) => ({kind:'delete',start,end});
const edit = (value,input,settings={}) => next.apply(value,next.interpret(value,input,settings));
const change = (add,remove) => ({kind:'TagsChanged',add,remove});

test('STRING-15 REVIEW-09 a valid combined change survives an invalid standalone edge',()=>{
  for(const type of [next,markdown]) for(const kind of ['append','prepend'])
  for(const autoResolveConflicts of type===markdown?[false]:[false,true]){
    const settings=type===markdown?{characterLimit:3}:{maxLength:3,autoResolveConflicts};
    const first={kind:'replace',start:1,end:3,text:'e\u0301'};
    const last={kind,text:'z'};
    const plan=type.merge('abc',[{kind:'replace',start:1,end:2,text:'A'}],[first,last],settings);
    assert.equal(plan.selectedId,autoResolveConflicts?'apply':null);
    const chosen=plan.resolutions.find(r=>r.id==='apply');
    assert.equal(chosen.effectiveEdits.reduce((s,op)=>type.apply(s,op),'aAc'),
      kind==='append'?'ae\u0301z':'zae\u0301');
    assert.equal(plan.resolutions.some(r=>r.id==='boundary'),false);
  }
});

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
  assert.equal(next.describe({maxLength:5}).maxLength,undefined);
  assert.throws(()=>edit('a',{kind:'append',text:'\n'},{allowNewlines:false}));
  assert.throws(()=>edit('a',{kind:'insert',at:1,text:'\ud800'}));
  assert.throws(()=>edit('a',{kind:'insert',at:0.5,text:'a'}));
  assert.throws(()=>edit('aaa',{...remove(0,1),extra:true}));
});

test('STRING-14 Unicode 17 each grapheme in all 766 conformance examples is addressable',()=>{
  assert.equal(vectors.length,766);
  for (const [points,stops] of vectors) {
    const value=String.fromCodePoint(...points);
    const n=stops.length-1;
    assert.equal(next.validate(value,{minLength:n,maxLength:n}),true);
    assert.equal(next.validate(value,{maxLength:n-1}),false);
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

test('STRING-15 length limits count complete clusters, including across the edit',()=>{
  const one={minLength:1,maxLength:1};
  for (const value of ['👩‍💻','e\u0301','🇳🇬','\r\n']) {
    assert.equal(next.validate(value,one),true);
    assert.equal(old.validate(value,one),false);
    assert.equal(edit('x',{kind:'replace',start:0,end:1,text:value},one),value);
    assert.equal(next.validate(value+'x',one),false);
  }
  assert.equal(edit('e',{kind:'append',text:'\u0301'},one),'e\u0301');
  assert.equal(next.validate('e\u0301'.repeat(65536),{}),true);
  const varied=Array.from({length:65536},(_,i)=>String.fromCharCode(97+i%26)+'\u0301').join('');
  assert.equal(edit(varied,remove(65535,65536)),varied.slice(0,-2));
  assert.equal(next.validate('a'.repeat(65537),{}),false);
  const schema=next.describe(one);
  assert.match(schema.description,/1.*1.*grapheme/i);
  assert.equal(schema.maxLength,undefined);
  assert.equal(schema.minLength,undefined);
  assert.equal(next.validate('',{maxLength:0}),true);
  assert.equal(next.validate('x',{maxLength:0}),false);
});

test('STRING-15 cluster boundaries survive window edges and very long combining runs',()=>{
  const before='x'.repeat(509);
  for (const [points] of vectors) {
    const value=before+String.fromCodePoint(...points)+'y';
    const all=[...value];
    // Independent full-document segmentation covers cases that join the prefix.
    const expected=offsets(value,{useGraphemeClusters:true});
    assert.equal(next.validate(value,{minLength:expected.length-1,maxLength:expected.length-1}),true);
    for(let i=before.length-1;i<expected.length-1;i++){
      assert.equal(edit(value,remove(i,i+1)),all.slice(0,expected[i]).concat(all.slice(expected[i+1])).join(''));
    }
  }
  const joined='a'+'\u0301'.repeat(4096);
  assert.equal(edit(joined+'🧑‍🎓',remove(0,1),{maxLength:2}),'🧑‍🎓');
});

test('STRING-15 INPUT-12 count the result and explain a join, a deletion or a forbidden line break',()=>{
  const before='👩💻', join={kind:'insert',at:1,text:'\u200d'};
  assert.equal(edit(before,join,{}),'👩‍💻');
  const rejection = message => e => e.kind==='pims.rejection.v1' && e.message===message;
  assert.throws(()=>edit(before,join,{minLength:2}),rejection('This edit would leave 1 character. This field requires at least 2.'));
  assert.throws(()=>edit('🇳X🇬',remove(1,2),{minLength:2}),rejection('This edit would leave 1 character. This field requires at least 2.'));
  assert.throws(()=>edit('👩‍💻',{kind:'append',text:'x'},{maxLength:1}),
    rejection('This edit would leave 2 characters. This field allows at most 1.'));
  assert.throws(()=>edit('a',{kind:'append',text:'\n'},{allowNewlines:false}),
    rejection('This field does not allow line breaks.'));
  assert.deepEqual(join,{kind:'insert',at:1,text:'\u200d'});
});

test('STRING-15 STRING-13 merge measures the rebased value and retains independent work at capacity',()=>{
  const limits={maxLength:3,autoResolveConflicts:true};
  const base='a👩‍💻',head=next.interpret(base,{kind:'append',text:'!'},limits);
  const capital=next.interpret(base,{kind:'replace',start:0,end:1,text:'A'},limits);
  const add=next.interpret(base,{kind:'insert',at:2,text:'?'},limits);
  const plan=next.merge(base,[head],[capital,add],limits);
  const choice=plan.resolutions.find(r=>r.id===plan.selectedId);
  assert.equal(choice.kind,'Partial');
  assert.deepEqual(choice.unresolvedIndices,[1]);
  assert.equal(choice.effectiveEdits.reduce(next.apply,base+'!'),'A👩‍💻!');
  const accent=next.interpret(base,{kind:'insert',at:1,text:'\u0301'},limits);
  const mixed=next.merge(base,[head],[accent,{kind:'append',text:'?'}],limits);
  const partial=mixed.resolutions.find(r=>r.id===mixed.selectedId);
  assert.equal(partial.kind,'Partial');
  assert.deepEqual(partial.unresolvedIndices,[1]);
  assert.equal(partial.effectiveEdits.reduce(next.apply,base+'!'),'a\u0301👩‍💻!');
  const full=next.merge(base,[head],[accent],limits);
  const applied=full.resolutions.find(r=>r.id===full.selectedId);
  assert.equal(applied.kind,'Apply');
  assert.equal(applied.effectiveEdits.reduce(next.apply,base+'!'),'a\u0301👩‍💻!');
});

test('STRING-15 STRING-13 full visible fields preserve all independent edits during capacity review',()=>{
  const large='😀'.repeat(65535),limit={autoResolveConflicts:true};
  const head=[{kind:'append',text:'!'}];
  const blocked={kind:'append',text:'?'};
  const independent=Array.from({length:63},(_,i)=>({kind:'replace',start:i*2,end:i*2+1,text:'Z'}));
  const plan=next.merge(large,head,[blocked,...independent],limit);
  const choice=plan.resolutions.find(r=>r.id===plan.selectedId);
  assert.equal(choice.kind,'Partial');
  assert.deepEqual(choice.unresolvedIndices,[0]);
  assert.equal(choice.effectiveEdits.length,63);
  const joined=next.merge(large+'e',[{kind:'append',text:'\u0301'}],[...independent,remove(65535,65536)],limit);
  const safe=joined.resolutions.find(r=>r.id===joined.selectedId);
  assert.equal(safe.kind,'Partial');
  assert.deepEqual(safe.unresolvedIndices,[63]);
  assert.equal(safe.effectiveEdits.length,63);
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

test('INPUT-13 optional visible bounds describe the same Unicode 17 values as validate',()=>{
  const schema=next.describe({minLength:1,maxLength:1});
  assert.deepEqual(schema['x-pims-length'],{minimum:1,maximum:1,unit:'characters',measurement:'unicode-grapheme-17.0.0'});
  assert.equal(next.validate('👩‍💻',{minLength:1,maxLength:1}),true);
  assert.equal(next.validate('👩‍💻!',{minLength:1,maxLength:1}),false);
  assert.equal(old.describe({})['x-pims-graphemeLength'],undefined);
});

const rejected = pattern => error => error.kind==='pims.rejection.v1' && pattern.test(error.message);
test('INPUT-12 TAGSET-04 structured tag errors explain the existing policy without losing intent',()=>{
  const before=Object.freeze(['x']);
  for (const name of ['', '   ']) {
    assert.throws(()=>tags.interpret(before,change([name],[]),{}),rejected(/blank/));
    assert.throws(()=>tags.interpret(before,change([],[name]),{}),rejected(/blank/));
  }
  assert.throws(()=>tags.interpret(before,change([' y '],[]),{}),rejected(/spaces/));
  assert.throws(()=>tags.interpret(before,change(['y'],[]),{maxTags:1}),rejected(/at most 1 tag/));
  assert.throws(()=>tags.interpret(before,change(['y'],['x']),{allowedTags:['x']}),rejected(/allowed/));
  assert.deepEqual(tags.interpret(before,change(['y'],['x','y']),{maxTags:1}).operations.reduce(tags.apply,before),['y']);
  assert.equal(tags.validate([' '],{}),false);
  assert.throws(()=>tags.validate([' '],{},true),rejected(/blank/));
  assert.deepEqual(before,['x']);
});

test('INPUT-12 Duration explains limits, malformed units and unsafe adjustments',async()=>{
  const duration=(await import('../dist/next/duration/index.js')).default;
  const before=Object.freeze({milliseconds:50}), limits={maxMilliseconds:60000};
  const set = milliseconds => ({kind:'set',milliseconds});
  assert.throws(()=>duration.interpret(before,set(60001),limits),rejected(/at most 60000 milliseconds/));
  assert.throws(()=>duration.interpret(before,'+60s',limits),rejected(/at most 60000 milliseconds/));
  assert.throws(()=>duration.interpret(before,'-51ms',limits),rejected(/negative/));
  assert.throws(()=>duration.interpret(before,'30 years',limits),rejected(/ms/));
  assert.throws(()=>duration.interpret(before,set(1.5),limits),rejected(/milliseconds/));
  assert.equal(duration.validate({milliseconds:-1},limits),false);
  assert.throws(()=>duration.validate({milliseconds:60001},limits,true),rejected(/at most 60000/));
  assert.deepEqual(duration.interpret(before,'1m',limits),set(60000));
  assert.deepEqual(before,{milliseconds:50});
});

test('RENDER-14 Markdown has its own settings and shares the public text coordinates',async()=>{
  const md=(await import('../dist/next/markdown/index.js')).default;
  assert.equal(md.validate('👩‍💻',{characterLimit:1}),true);
  assert.equal(md.validate('👩‍💻!',{characterLimit:1}),false);
  assert.equal(md.validate('A',{maxLength:1}),false);
  assert.equal(md.apply('# A👩‍💻B',md.interpret('# A👩‍💻B',remove(3,4),{})),'# AB');
  assert.deepEqual(md.describe({characterLimit:4})['x-pims-length'],{minimum:0,maximum:4,unit:'source characters',measurement:'unicode-grapheme-17.0.0'});
});

test('INPUT-12 unexpected errors never become helpful domain rejections',async()=>{
  const duration=(await import('../dist/next/duration/index.js')).default;
  const fault=new TypeError('unexpected internal error');
  const broken={get kind(){throw fault;},milliseconds:1};
  assert.throws(()=>tags.interpret([],broken,{}),error=>error===fault);
  assert.throws(()=>duration.interpret({milliseconds:0},broken,{}),error=>error===fault);
});

test('INPUT-13 type counts are independent of renderer knowledge and edit positions',async()=>{
  const md=(await import('../dist/next/markdown/index.js')).default;
  assert.equal(next.measureLength('👩‍💻',{}),1);
  assert.equal(next.measureLength('',{}),0);
  assert.equal(md.measureLength('**👩‍💻**',{}),5);
  assert.equal(md.measureLength('**coffee**',{}),10);
  assert.deepEqual(tags.describe({maxTags:2})['x-pims-length'],{maximum:2,unit:'tags'});
  assert.equal(tags.describe({})['x-pims-length'],undefined);
  assert.equal(tags.measureLength(['a','b'],{}),2);
  assert.equal(tags.measureLength([],{}),0);
  assert.equal(old.measureLength,undefined);
});
