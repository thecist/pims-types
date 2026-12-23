// Import the actual staged draft. Historical API 2 tests use their own entry.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Ajv2020} from 'ajv/dist/2020.js';
import duration from '../dist/resolutions/duration/index.js';
import previous from '../dist/api2/duration/index.js';
import {checkResolutionTransition} from '../dist/contracts/v2/resolutions/check.js';

const ms=milliseconds=>({milliseconds}),min=n=>ms(n*60000);
const set=milliseconds=>({kind:'set',milliseconds}),adjust=milliseconds=>({kind:'adjust',milliseconds});
const base=min(30), latest={strategy:'latestSubmission'}, strict={strategy:'requireLatestVersion'};
const here={baseIsCurrent:true},stale={baseIsCurrent:false};
const parse=(value,input,settings={})=>duration.interpret(value,input,settings);
function run(committed,proposed,settings=latest,context=stale) {
  const log=inputs=>{
    const edits=[];
    let value=base;
    for(const input of inputs){
      const edit=parse(value,input,settings);
      edits.push(edit);
      value=duration.apply(value,edit);
    }
    return {edits,value};
  };
  const a=log(committed),b=log(proposed);
  const result=duration.merge(base,a.edits,b.edits,settings,context);
  const req={base,committedEdits:a.edits,proposedEdits:b.edits,settings};
  const checked=checkResolutionTransition(duration,req,a.value,result);
  return {...checked,result,offered:checked.options.map(o=>o.value.milliseconds),
    chosen:checked.options.find(o=>o.id===result.selectedId)};
}

test('DURATION-01 exact milliseconds and signed intent in every interpreted spelling',()=>{
  for (const [raw,op] of [
    ['1h 28m 5s 3ms',set(5285003)],['1.5s',set(1500)],['1.001s',set(1001)],['0.0001m',set(6)],
    ['-0.5s',adjust(-500)],['+250ms',adjust(250)],['+15m',adjust(900000)],['-5s',adjust(-5000)],
    ['-1hr',adjust(-3600000)],['-1h',adjust(-3600000)],['add(5m)',adjust(300000)],
    ['subtract(3ms)',adjust(-3)],['adjust(-300)',adjust(-300)],['set(5s)',set(5000)],
    ['-0s',adjust(0)],['30m',set(1800000)],[adjust(-5),adjust(-5)],[set(0),set(0)]
  ])assert.deepEqual(parse(min(90),raw),op,JSON.stringify(raw));
  assert.deepEqual(duration.diff(min(30),ms(1)),set(1));
  assert.deepEqual(duration.apply(ms(4),adjust(-3)),ms(1));
  assert.deepEqual(parse(ms(0),'9007199254740991ms'),set(Number.MAX_SAFE_INTEGER));
  assert.deepEqual(parse(ms(0),'9007199254740.991s'),set(Number.MAX_SAFE_INTEGER));
});

test('DURATION-01 TYPE-04 closed schemas, supported intent, exact range and per-step limits',()=>{
  const ajv=new Ajv2020({strict:true});
  const cfg=ajv.compile(duration.settingsSchema);
  const cap={...strict,maxMilliseconds:1000};
  const value=ajv.compile(duration.describe(cap));
  assert.ok(cfg(cap));
  for(const v of [ms(0),ms(1000),ms(-1),ms(1001),ms(1.5),{seconds:1},{...ms(1),x:0},null]){
    assert.equal(duration.validate(v,cap),value(v));
  }
  assert.ok(duration.validate(ms(1),cap));
  for(const bad of [{maxSeconds:1},{maxMilliseconds:-1},{maxMilliseconds:2**53},{strategy:'later'},{autoResolveConflicts:1}]){
    assert.equal(cfg(bad),false);assert.throws(()=>duration.describe(bad));assert.equal(duration.validate(ms(1),bad),false);
  }
  for(const bad of ['*2','×2','/3','+20%','3','+','1ms2s','1s 2s','0.0001s','1.2ms','-31m',
    '9007199254740992ms','set(-5ms)','add(-1m)','adjust(1.5)','-1.00001s','1s later','+1e3ms',
    {kind:'SecondsSet',seconds:1},{kind:'Multiplied',factor:1},{kind:'set',milliseconds:-1},
    {...adjust(4),extra:true},adjust(0.5),adjust(2**53),null,[]])assert.throws(()=>parse(base,bad));
  assert.throws(()=>duration.apply(ms(Number.MAX_SAFE_INTEGER),adjust(1)));
  assert.throws(()=>duration.apply(ms(0),adjust(-1)));
  assert.throws(()=>parse(ms(1),'1.001s',cap));
  assert.throws(()=>duration.merge(ms(995),[],[adjust(10),adjust(-10)],cap,here));
  assert.throws(()=>duration.merge(ms(995),[adjust(10),adjust(-10)],[set(100)],cap,stale));
});

test('DURATION-02 HISTORY-02 author targets survive concurrency and preserve the operation log',()=>{
  for(const [a,b,expected] of [['+15m','+10m',40],['+10m','+15m',45],['45m','-5m',25]]){
    const done=run([a],[b]);
    assert.equal(done.selected.kind,'Apply');
    assert.deepEqual(done.chosen.value,min(expected));
    assert.deepEqual(done.selected.effectiveEdits,[set(expected*60000)]);
    assert.ok(!done.offered.includes(55*60000));
  }
  const delayed=run(['+15m','+15m'],['+10m']);
  assert.deepEqual(delayed.chosen.value,min(40));assert.deepEqual(delayed.head,min(60));
  assert.deepEqual(delayed.options.find(o=>o.id==='return').remaining,[adjust(600000)]);
  const local=run([],['+2m','5s','+1ms'],strict,here);
  assert.deepEqual(local.chosen.value,ms(5001));
  assert.deepEqual(local.selected.effectiveEdits,[set(5001)]);
  assert.deepEqual(run(['+10m'],['+2m','5s','+1ms']).chosen.value,ms(5001));
  assert.deepEqual(run(['+15m'],['+10m'],{...latest,maxMilliseconds:2700000}).chosen.value,min(40));
});

test('DURATION-03 REVIEW-08/09 require the latest version even after an empty Apply',()=>{
  for (const committed of [[],['+15m'],['+15m','-15m']]){
    const staleResult=run(committed,['+10m'],strict);
    assert.equal(staleResult.selected.kind,'Return');
    assert.deepEqual(staleResult.chosen.remaining,[adjust(600000)]);
    assert.match(staleResult.selected.reason,/latest/i);
    assert.equal(staleResult.result.resolutions.length,1);
    assert.deepEqual(run(committed,['+10m'],latest).chosen.value,min(40));
  }
  assert.equal(run([],['+10m'],{},stale).selected.kind,'Return');
  assert.equal(run([],['+10m'],{},here).selected.kind,'Apply');
  const paused=run(['+15m'],['+10m'],{...latest,autoResolveConflicts:false});
  assert.equal(paused.selected,null);assert.equal(paused.options.length,2);
  assert.equal(run([],['+10m'],{...strict,autoResolveConflicts:false}).selected,null);
  for(const context of [null,undefined,{},true,{baseIsCurrent:1},{baseIsCurrent:true,role:'owner'},here]){
    assert.throws(()=>duration.merge(base,[set(1)],[set(2)],latest,context));
  }
  assert.throws(()=>duration.merge(base,[],[set(1)],strict));
  assert.throws(()=>duration.merge(base,[],[],strict,here));
});

test('DURATION-03 an identical target is already satisfied under either strategy',()=>{
  for(const settings of [latest,strict])for(const autoResolveConflicts of [true,false]){
    for(const [a,b] of [[['45m'],['+15m']],[['+5m'],['+5m']],[[],['+0ms']],[['+10m'],['15m','+25m']]]){
      const done=run(a,b,{...settings,autoResolveConflicts});
      assert.equal(done.selected.kind,'Apply');
      assert.deepEqual(done.selected.effectiveEdits,[]);
      assert.deepEqual(done.chosen.remaining,[]);
      assert.deepEqual(done.chosen.value,done.head);
    }
  }
});

test('TYPE-01/02 HISTORY-01 previous Duration retains its seconds and arithmetic',()=>{
  const old={seconds:600},multiply=previous.interpret(old,'*2',{});
  assert.deepEqual(previous.apply(old,multiply),{seconds:1200});
  assert.equal(previous.validate(ms(600),{}),false);
  assert.equal(duration.validate(old,{}),false);
  assert.throws(()=>duration.interpret(ms(600),multiply,{}));
});
