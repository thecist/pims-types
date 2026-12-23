// Opt-in exercise against disposable sibling checkouts. Never register any
// fixture identities with an interactive client or a production installation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture,isolatedStore,request,session } from './fixture.mjs';
import { mergeFormat, versionedMergeFormat } from '../dist/contracts/v2/resolutions/contract.js';
import directString from '../dist/resolutions/string/index.js';

const proposal = (baseVersion,...inputs)=>({proposalId:randomUUID(),revision:1,baseVersion,inputs});
const append = text=>({kind:'append',text});
const cap = {kind:'replace',start:0,end:1,text:'A'};
const all = {automatic:['Return','Apply','Partial']};

test('TYPE-03 STRING-13 signed recovery checks a crossing overlap without replaying every retained edit',async t=>{
  const {pins,types}=await fixture(t,['string'],{string:'pims.resolutions.v1'});
  const replace=(start,end,text)=>({kind:'replace',start,end,text});
  const log=[replace(0,2,'xyzz'),append('aaa')];
  // The original 2-character span now covers 4 characters. A replacement
  // with 3 characters looks like growth on the base but releases a slot.
  const shrink=[replace(1,3,'111'),...Array.from({length:62},(_,i)=>replace(4+i,5+i,'Q')),append('!!!!')];
  for (const useGraphemeClusters of [false,true]) {
    const args=['a'.repeat(65000),log,shrink,{autoResolveConflicts:true,useGraphemeClusters,maxLength:65005}];
    const plan=types.run(pins.string,'merge',...args);
    assert.deepEqual(plan,directString.merge(...args));
    const picked=plan.resolutions.find(o=>o.id===plan.selectedId);
    assert.equal(picked.kind,'Partial');
    assert.deepEqual(picked.unresolvedIndices,[63]);
    assert.equal(picked.effectiveEdits.length,63);
  }
  for (const [index,useGraphemeClusters] of [[63,false],[31,true],[0,false]]) {
    const ops=[replace(1,3,'1'),...Array.from({length:62},(_,i)=>replace(4+i,5+i,'Q'))];
    ops.splice(index,0,append('!!!!!'));
    const args=['a'.repeat(65000),log,ops,{autoResolveConflicts:true,useGraphemeClusters,maxLength:65005}];
    const plan=types.run(pins.string,'merge',...args);
    assert.deepEqual(plan,directString.merge(...args));
    const choice=plan.resolutions.find(o=>o.id===plan.selectedId);
    assert.equal(choice.kind,'Partial');
    assert.deepEqual(choice.unresolvedIndices,[index]);
    assert.equal(choice.effectiveEdits.length,63);
    // A later, smaller edit can still fit. Keep the same priority without
    // reprocessing every fixed-width replacement on the way to that edit.
    const shifted=Math.min(index,62);
    const mixed=[replace(1,3,'1'),...Array.from({length:61},(_,i)=>replace(4+i,5+i,'Q')),append('?')];
    mixed.splice(shifted,0,append('!!!!'));
    const more=[args[0],log,mixed,args[3]];
    const other=types.run(pins.string,'merge',...more);
    assert.deepEqual(other,directString.merge(...more));
    const picked=other.resolutions.find(o=>o.id===other.selectedId);
    assert.equal(picked.kind,'Partial');
    assert.deepEqual(picked.unresolvedIndices,[shifted]);
    assert.deepEqual(picked.effectiveEdits.at(-1),append('?'));
  }
});

test('TYPE-02/04 only marked packages use the local draft and both schemas agree',async t=>{
  const schema = file=>JSON.parse(readFileSync(file,'utf8'));
  assert.deepEqual(schema('contracts/v2/resolutions/result.schema.json'),
    schema(resolve(process.env.PIMS_TEST_HOST || '../PIMS','host/types/resolutions.schema.json')));
  await assert.rejects(fixture(t,['duration'],'unknown-format'),/merge format/);
});

test('REVIEW-08/09 real resolution lists through signed fixtures, owner policies and restore',async t=>{
  assert.ok(process.env.PIMS_TEST_DATABASE_URL,'Supply a disposable test database');
  const formats={duration:versionedMergeFormat,'tag-set':mergeFormat,string:mergeFormat};
  const {pins,types,reopen}=await fixture(t,Object.keys(formats),formats);
  for(const p of types.receipt.packages)assert.equal(p.mergeFormat,formats[p.name]);
  await t.test('RENDER-01 the actual catalog still requires exact operator pins for known editors',async()=>{
    const {editableReleases}=await import(pathToFileURL(resolve(
      process.env.PIMS_TEST_RENDERERS || '../pims-renderers','table/editors.js')).href);
    const catalog=types.receipt.packages;
    assert.deepEqual(editableReleases(catalog),[]);
    assert.throws(()=>editableReleases(catalog,[{...pins.duration,editor:'duration'}]));
    const registered=[{...pins['tag-set'],editor:'tag-set'}];
    const editable=editableReleases(catalog,registered);
    assert.deepEqual(editable.map(p=>p.name),['tag-set']);
    assert.ok(editable.every(p=>p.mergeFormat===mergeFormat));
    assert.deepEqual(editableReleases(catalog.map(p=>({...p,digest:'sha256:'+'0'.repeat(64)})),registered),[]);
  });
  const batch=(add,remove=[])=>({kind:'TagsChanged',add,remove});
  const one=t=>batch([t]);
  await t.test('TAGSET-03 TYPE-06 only marked TagSet expands, including a large ordered input in the guest',()=>{
    assert.deepEqual(types.receipt.packages.filter(p=>p.interpretFormat).map(p=>[p.name,p.interpretFormat]),
      [['tag-set','pims.operations.v1']]);
    const run=(op,...args)=>types.run(pins['tag-set'],op,...args);
    const raw=Array.from({length:64},(_,i)=>String(63-i));
    const {operations}=run('interpret',[],batch(raw),{maxTags:64});
    assert.deepEqual(operations,raw.map(one));
    const head=raw.slice(0,32).map(t=>one('work'+t));
    const {resolutions,selectedId}=run('merge',[],head,operations,{maxTags:64});
    assert.equal(resolutions.length,1);
    assert.equal(resolutions[0].id,selectedId);
    assert.deepEqual(resolutions[0].effectiveEdits,operations.slice(0,32));
    assert.deepEqual(resolutions[0].unresolvedIndices,raw.slice(32).map((_,i)=>32+i));
  });
  const clusters={useGraphemeClusters:true,autoResolveConflicts:true};
  const change=(start,end,text)=>({kind:'replace',start,end,text});
  const remove=(start,end)=>({kind:'delete',start,end});
  const run=(op,...args)=>types.run(pins.string,op,...args);
  await t.test('STRING-06 TYPE-03 signed guest and direct module agree without platform segmentation',async()=>{
    const second=await reopen();
    for(const emoji of ['👩‍💻','e\u0301','🇳🇬','👋🏿','\r\n','क्‍ष']){
      const s='A'+emoji+'B';
      const inside=remove(1,2),whole=remove(1,1+[...emoji].length);
      assert.throws(()=>run('interpret',s,inside,clusters));
      assert.deepEqual(run('interpret',s,inside,{useGraphemeClusters:false}),inside);
      assert.deepEqual(run('interpret',s,whole,clusters),whole);
      const args=[s,[{kind:'prepend',text:'Hi '}],[whole],clusters];
      const plan=directString.merge(...args);
      assert.deepEqual(run('merge',...args),plan);
      assert.deepEqual(second.run(pins.string,'merge',...args),plan);
      assert.equal(plan.resolutions[0].effectiveEdits.reduce((v,e)=>run('apply',v,e),'Hi '+s),'Hi AB');
    }
    for(const [s,log,edit] of [['Cafe',[append('\u0301')],remove(3,4)],
      ['👩💻',[{kind:'insert',at:1,text:'\u200d'}],remove(1,2)]]){
      const args=[s,log,[edit],clusters];
      assert.deepEqual(run('merge',...args),directString.merge(...args));
      assert.equal(run('merge',...args).selectedId,'return');
    }
  });
  await t.test('STRING-06 TYPE-03 a full-size grapheme field accepts a long ordered batch within the guest budget',()=>{
    const full='😀'.repeat(65536);
    const edits=Array.from({length:64},(_,i)=>change(60000+i*2,60001+i*2,'y'));
    const plan=run('merge',full,[change(0,1,'x')],edits,clusters);
    assert.equal(plan.selectedId,'apply');
    assert.deepEqual(plan.resolutions[0].effectiveEdits,edits);
    const flags='🇳🇬'.repeat(32768);
    const pairs=Array.from({length:64},(_,i)=>change(60000-i*2,60002-i*2,'xy'));
    const committed=change(65534,65536,'🇺🇸');
    const reverse=run('merge',flags,[committed],pairs,clusters);
    assert.equal(reverse.selectedId,'apply');
    assert.deepEqual(reverse,directString.merge(flags,[committed],pairs,clusters));
    // Effective ranges can be emitted in spatial order. The original
    // descending proposal and the independently expected value must survive.
    assert.equal(pairs[0].start,60000);
    const head=directString.apply(flags,committed);
    const replay=reverse.resolutions[0].effectiveEdits.reduce((v,e)=>directString.apply(v,e),head);
    assert.equal(replay,'🇳🇬'.repeat(29937)+'xy'.repeat(64)+'🇳🇬'.repeat(2766)+'🇺🇸');
    const shifted=run('merge',flags,[remove(0,2)],[remove(2,4)],clusters);
    assert.deepEqual(shifted.resolutions[0].effectiveEdits,[remove(0,2)]);
  });
  await t.test('STRING-12/13 signed long batches keep displaced edits in history and identify just the blocked input',()=>{
    const paragraph='Sam sent the draft to ava '+'word '.repeat(119);
    const base=paragraph.repeat(24);
    const positions=Array.from({length:24},(_,i)=>i*paragraph.length);
    const outer=positions.map(i=>change(i,i+3,'Alex')).reverse();
    const old=positions.map(i=>change(i+1,i+2,'i'));
    const live=positions.map(i=>i+paragraph.indexOf('ava')).map(i=>change(i,i+1,'A'));
    const ops=[...old,{kind:'insert',at:base.length,text:'?'},...live];
    const args=[base,outer,ops,{...clusters,maxLength:base.length+24}];
    const plan=run('merge',...args);
    assert.deepEqual(plan,directString.merge(...args));
    const picked=plan.resolutions.find(o=>o.id===plan.selectedId);
    assert.equal(picked.kind,'Partial');
    assert.deepEqual(picked.unresolvedIndices,[24]);
    assert.equal(picked.effectiveEdits.length,24);
    // The settled part can also consist entirely of displaced operations.
    const zeroArgs=[base,outer,[...old,ops[24]],args[3]];
    const settled=run('merge',...zeroArgs);
    assert.deepEqual(settled,directString.merge(...zeroArgs));
    const empty=settled.resolutions.find(o=>o.id===settled.selectedId);
    assert.equal(empty.kind,'Partial');
    assert.deepEqual(empty.unresolvedIndices,[24]);
    assert.deepEqual(empty.effectiveEdits,[]);
    const full='😀'.repeat(65535);
    const batch=[append('?'),...Array.from({length:63},(_,i)=>change(i*2,i*2+1,'Z'))];
    const bounded=run('merge',full,[append('!')],batch,clusters);
    const kept=bounded.resolutions.find(o=>o.id===bounded.selectedId);
    assert.equal(kept.kind,'Partial');
    assert.deepEqual(kept.unresolvedIndices,[0]);
    assert.equal(kept.effectiveEdits.length,63);
    // Check a completely full head too. Repeating a 65k-character merge
    // per independent replacement can exhaust the isolated guest budget.
    const almost='😀'.repeat(65472);
    const growing=Array.from({length:64},(_,i)=>change(i*3,i*3+1,'XY'));
    for (const head of [[append('!'.repeat(64))],[change(500,501,'!'.repeat(65))]]) {
      const blocked=run('merge',almost,head,growing,clusters);
      assert.deepEqual(blocked,directString.merge(almost,head,growing,clusters));
      assert.equal(blocked.selectedId,'return');
    }
    const letters=growing.slice(0,63).map(e=>({...e,text:'Z'}));
    const joined=run('merge',almost+'e',[append('\u0301')],[...letters,remove(65472,65473)],clusters);
    const safe=joined.resolutions.find(r=>r.id===joined.selectedId);
    assert.equal(safe.kind,'Partial');
    assert.deepEqual(safe.unresolvedIndices,[63]);
    assert.equal(safe.effectiveEdits.length,63);
  });
  const start=await isolatedStore(t), workspace=randomUUID();
  const {app}=await start(workspace,'owner',types);
  const owner=await session(app,'owner'), reader=await session(app,'reader');
  const table=await request(app,'POST','/v1/tables',owner,{name:'Review'},201);
  const root='/v1/tables/'+table.id;
  const call=(method,path,body,code=200,token=owner)=>request(app,method,root+path,token,body,code);
  const snapshot=()=>request(app,'GET','/v1/workspace/export',owner);
  const grant=await call('PUT','/grants',{subject:'reader',permission:'read'});
  const values={};
  async function field(name,type,approval,settings,value) {
    const binding={pin:pins[type],required:false,settings,approval};
    const {id}=await call('POST','/fields',{name,binding},201);
    values[id]=value;
    return id;
  }
  const text={maxLength:3,autoResolveConflicts:true};
  const ms=milliseconds=>({milliseconds}),min=n=>ms(n*60000);
  const latest={strategy:'latestSubmission'},strict={strategy:'requireLatestVersion'};
  const time=await field('Minutes','duration',all,{...latest,autoResolveConflicts:false},min(10));
  const delayed=await field('Delayed target','duration',all,latest,min(30));
  const required=await field('Current version','duration',all,strict,min(30));
  const identical=await field('Satisfied target','duration',all,strict,min(30));
  const staleEmpty=await field('Empty version','duration',all,{},min(30));
  const waitForReturn=await field('Review stale','duration','automatic',strict,min(30));
  const onlyReturn=await field('One return','duration','automatic',{...strict,autoResolveConflicts:false},min(30));
  const selectedReturn=await field('Selected return','duration','automatic',strict,min(30));
  const recreated=await field('Recreated value','duration',all,strict,min(30));
  const millis=await field('Precise','duration',all,{maxMilliseconds:2000},ms(1000));
  const tags=await field('Tags','tag-set',all,{maxTags:2},[]);
  const safe=await field('Independent','tag-set','allowPartial',{},['bug']);
  const auto=await field('Automatic','string',all,text,'ab');
  const manual=await field('Manual','string','manual',text,'ab');
  const blocked=await field('Blocked','string',{automatic:['Apply','Return']},text,'ab');
  const waiting=await field('Only one offer','string',all,{maxLength:3},'ab');
  const split=await field('Split','string',all,text,'ab');
  const overlap=await field('Amount','string',{automatic:['Partial','Return']},{autoResolveConflicts:true},'Pay Alex $100');
  const pairs=await field('Pairs','tag-set','automatic',{maxTags:3},[]);
  const pausedTags=await field('Paused tags','tag-set',all,{maxTags:3,autoResolveConflicts:false},[]);
  const atomicTags=await field('Together','tag-set',all,{maxTags:2,atomic:true},['old']);
  const mixed=await field('Full return','tag-set',all,{maxTags:2},['bug']);
  const name=await field('Name','string',all,clusters,'Sam');
  const gap=await field('Gap','string','automatic',clusters,'Sam');
  const shifted=await field('Shift','string',all,clusters,'Sam');
  const joined=await field('Joined','string',all,clusters,'A👩‍💻B');
  const accent=await field('Accent','string',all,clusters,'Cafe');
  const words='Meet Sam Lee today';
  const names=await field('Nested','string',all,clusters,'Sam');
  const namesReverse=await field('Nested reverse','string',all,clusters,'Sam');
  const envelope=await field('Surround','string',all,clusters,words);
  const envelopeReverse=await field('Surround reverse','string',all,clusters,words);
  const explicit=await field('Explicit review','string',{automatic:['Apply','Return']},clusters,'Sam');
  const sizeField=(name,maxLength,base='ab')=>field(name,'string',all,{...clusters,maxLength},base);
  const tight=await sizeField('One slot',3), roomy=await sizeField('Two slots',4);
  const mixedText=await sizeField('Mixed work',6,'Sam z'), full=await sizeField('Full',3);
  const zero=await sizeField('Settled with a remainder',4,'Sam');
  const zeroManual=await field('Review empty partial','string',{automatic:['Apply','Return']},{...clusters,maxLength:4},'Sam');
  const newer=await field('New base','string',all,clusters,'Sam');
  const pasted=await field('Paste','string',all,clusters,words);
  const edgeField=(label,policy=all,cfg=clusters)=>field(label,'string',policy,cfg,'Sam Lee');
  const edges=[];
  for (const [label,edit] of [['Start',change(0,3,'Sue')],['Inside',change(1,3,'ue')],['End',change(4,7,'Sue')]]) {
    edges.push({edit,first:await edgeField(label),last:await edgeField(label+' reverse')});
  }
  const suffix=await edgeField('Suffix'),suffixFirst=await edgeField('Suffix first');
  const noApply=await edgeField('Manual apply',{automatic:['Partial','Return']});
  const noApplyBang=await edgeField('Manual apply with append',{automatic:['Partial','Return']});
  const noSelection=await edgeField('No selection',all,{autoResolveConflicts:false});
  const equalRange=await edgeField('Equal range');
  const crossing=await field('Crossing','string',all,clusters,'Sam Lee!Z');
  const row=await call('POST','/rows',{values},201);
  const path=id=>'/rows/'+row.id+'/cells/'+id;
  const read=(id,token)=>call('GET',path(id),undefined,200,token);
  const submit=(id,p,code,token)=>call('POST',path(id)+'/proposals',p,code,token);
  const decide=(id,p,headVersion,action,extra={},code,token)=>call('POST',path(id)+'/decisions',{
    proposalId:p.proposalId,revision:p.revision,headVersion,action,...extra
  },code,token);

  await t.test('TYPE-04 reject unsupported policies and malformed unselected offers without a write',async()=>{
    const before=await snapshot();
    for (const approval of [{automatic:['NeedsReview']},{automatic:['Return','Return']},{automatic:['Apply'],actor:'reader'}]) {
      await call('POST','/fields',{name:'Bad',binding:{pin:pins.string,required:false,settings:{},approval}},400);
    }
    const run=types.run;
    try {
      types.run=(pin,op,...args)=>op!=='merge'?run(pin,op,...args):{
        selectedId:'ok',resolutions:[{id:'ok',kind:'Apply',label:'OK',effectiveEdits:[]},
          {id:'bad',kind:'Apply',label:'Bad',effectiveEdits:[append('!!!')]}]
      };
      await submit(auto,proposal(1,append('!')),400);
    } finally {types.run=run}
    assert.deepEqual(await snapshot(),before);
  });

  await t.test('STRING-05/12 REVIEW-08/09 resolved replacement preserves input and version, gap Return waits',async()=>{
    const inner=change(1,2,'i');
    await submit(name,proposal(1,change(0,3,'Alex')));
    const p=proposal(1,inner);
    const done=await submit(name,p);
    assert.equal(done.decision.outcome,'applied');
    assert.equal(done.decision.unresolvedIndices,undefined);
    assert.deepEqual(done.submission.edits,[inner]);
    assert.deepEqual(await submit(name,p),done);
    const unchanged=await read(name);
    assert.equal(unchanged.version,3);
    assert.deepEqual(unchanged.history.at(-1).effectiveEdits,[]);
    assert.equal(unchanged.state.value,'Alex');
    await submit(name,proposal(3,append('!')));
    const third=await submit(name,proposal(1,inner));
    assert.equal(third.decision.outcome,'applied');
    assert.equal((await read(name)).state.value,'Alex!');
    await submit(gap,proposal(1,remove(0,3),{kind:'insert',at:0,text:'Alex'}));
    const stale=proposal(1,inner),waiting=await submit(gap,stale);
    assert.equal(waiting.decision,null);
    assert.equal(waiting.preview.selectedId,'return');
    const alt=waiting.preview.resolutions.find(o=>o.kind==='Apply');
    assert.equal(alt.candidate.value,'Alexi');
    const before=await snapshot();
    await decide(gap,stale,2,'choose',{choiceId:alt.id},403,reader);
    await decide(gap,stale,1,'choose',{choiceId:alt.id},409);
    assert.deepEqual(await snapshot(),before);
    await decide(gap,stale,2,'choose',{choiceId:alt.id});
    assert.equal((await read(gap)).state.value,'Alexi');
    await submit(shifted,proposal(1,{kind:'insert',at:1,text:'-'},{kind:'prepend',text:'Dear '},append('!')));
    await submit(shifted,proposal(1,inner));
    assert.equal((await read(shifted)).state.value,'Dear S-im!');
  });
  await t.test('STRING-08/09 HISTORY-02 independent punctuation survives either order with original operations',async()=>{
    const ins=(at,text)=>({kind:'insert',at,text});
    const first=change(0,3,'Alex'), letter=change(1,2,'i'), bang=append('!');
    const wide=change(5,12,'Alex');
    for(const [id,reverse,outer,inner,expected] of [
      [names,namesReverse,first,[letter,bang],'Alex!'],
      [envelope,envelopeReverse,wide,[change(6,7,'i'),ins(12,')'),ins(5,'(')],'Meet (Alex) today']
    ]) {
      await submit(id,proposal(1,outer));
      const p=proposal(1,...inner);
      const done=await submit(id,p);
      assert.equal(done.decision.outcome,'applied');
      assert.equal(done.decision.unresolvedIndices,undefined);
      assert.deepEqual(done.submission.request,p);
      assert.deepEqual(done.submission.edits,inner);
      assert.deepEqual(done.decision.actor,done.author);
      assert.deepEqual(await submit(id,p),done);
      const cell=await read(id);
      assert.equal(cell.state.value,expected);
      assert.equal(cell.version,3);
      assert.equal(cell.history.at(-1).effectiveEdits.reduce(directString.apply,cell.history[1].state.value),expected);
      assert.ok(cell.history.at(-1).effectiveEdits.every(e=>e.kind!=='replace'));
      await submit(reverse,proposal(1,...inner));
      const other=await submit(reverse,proposal(1,outer));
      assert.equal(other.decision.outcome,'applied');
      assert.equal((await read(reverse)).state.value,expected);
    }
    await submit(newer,proposal(1,first));
    const live=await submit(newer,proposal(2,letter,bang));
    assert.equal(live.submission.base.value,'Alex');
    assert.equal(live.decision.outcome,'applied');
    assert.equal((await read(newer)).state.value,'Aiex!');
    await submit(pasted,proposal(1,wide));
    const paste=await submit(pasted,proposal(1,change(5,12,'(Sim Lee)')));
    assert.equal(paste.submission.edits.length,1);
    assert.equal((await read(pasted)).state.value,'Meet (Sim Lee) today');
  });

  await t.test('STRING-12 REVIEW-09 approval for Apply is sufficient for the surviving append',async()=>{
    await submit(explicit,proposal(1,change(0,3,'Alex')));
    const p=proposal(1,change(1,2,'i'),append('!'));
    const done=await submit(explicit,p);
    assert.equal(done.decision.outcome,'applied');
    assert.equal(done.decision.unresolvedIndices,undefined);
    assert.deepEqual(done.submission.request,p);
    const cell=await read(explicit);
    assert.equal(cell.state.value,'Alex!');
    assert.deepEqual(cell.history.at(-1).effectiveEdits,[append('!')]);
  });

  await t.test('STRING-12/13 signed replay keeps the precise original remainder and no extra work',async()=>{
    const ins=text=>({kind:'insert',at:2,text}), cap=change(0,1,'A');
    for(const [id,initial,ops,value,remaining] of [
      [tight,ins('!'),[cap,ins('?')],'Ab!',[1]],
      [roomy,ins('!'),[cap,ins('?')],'Ab!?',[]],
      [full,ins('!'),[ins('?')],'ab!',[0]],
      [mixedText,change(0,3,'Alex'),[change(1,2,'i'),change(4,5,'Z'),append('!')],'Alex Z',[2]]
    ]) {
      await submit(id,proposal(1,initial));
      const req=proposal(1,...ops);
      const done=await submit(id,req);
      const returned=remaining.length===ops.length;
      assert.equal(done.decision.outcome,returned?'return':remaining.length?'partial':'applied');
      assert.deepEqual(done.submission.request,req);
      assert.deepEqual(done.submission.edits,ops);
      if (!returned) assert.deepEqual(done.decision.unresolvedIndices,remaining.length?remaining:undefined);
      assert.deepEqual(await submit(id,req),done);
      const cell=await read(id);
      assert.equal(cell.state.value,value);
      assert.equal(cell.version,returned?2:3);
      if (!returned) assert.equal(cell.history.at(-1).effectiveEdits.reduce(directString.apply,cell.history[1].state.value),value);
    }
  });

  await t.test('REVIEW-12 HISTORY-02 an empty partial needs Partial approval, records a version and preserves revision rights',async()=>{
    for(const id of [zero,zeroManual]){
      await submit(id,proposal(1,change(0,3,'Alex')));
      const q=id===zero?{kind:'insert',at:3,text:'?'}:append('?');
      const work=proposal(1,change(1,2,'i'),q);
      let done=await submit(id,work);
      if(id===zeroManual){
        assert.equal(done.decision,null);
        const picked=done.preview.resolutions.find(r=>r.id===done.preview.selectedId);
        assert.equal(picked.kind,'Partial');
        assert.deepEqual(picked.effectiveEdits,[]);
        assert.deepEqual(picked.unresolvedIndices,[1]);
        assert.equal((await read(id)).version,2);
        const before=await snapshot();
        await decide(id,work,2,'choose',{choiceId:picked.id},403,reader);
        await decide(id,work,1,'choose',{choiceId:picked.id},409);
        await decide(id,work,2,'choose',{choiceId:'apply'},400);
        assert.deepEqual(await snapshot(),before);
        done=await decide(id,work,2,'choose',{choiceId:picked.id});
        assert.deepEqual(await decide(id,work,2,'choose',{choiceId:picked.id}),done);
      }
      assert.equal(done.decision.outcome,'partial');
      assert.equal(done.decision.request.action,id===zero?'automatic':'choose');
      assert.equal(done.decision.version,3);
      assert.deepEqual(done.decision.unresolvedIndices,[1]);
      assert.deepEqual(done.submission.request,work);
      assert.deepEqual(done.submission.edits,[change(1,2,'i'),q]);
      assert.deepEqual(await submit(id,work),done);
      const cell=await read(id);
      assert.equal(cell.state.value,'Alex');
      assert.equal(cell.version,3);
      assert.deepEqual(cell.history.at(-1).effectiveEdits,[]);
      assert.equal(cell.proposals.length,2);
      const next={...work,revision:2,baseVersion:3,inputs:[change(3,4,'?')]};
      const revised=await submit(id,next);
      assert.equal(revised.decision.outcome,'applied');
      assert.equal(revised.decision.version,4);
      assert.equal((await read(id)).state.value,'Ale?');
    }
  });

  await t.test('STRING-10/11 shared edges in either order, separate suffix, fresh and crossing edits',async()=>{
    const outer=change(0,7,'Alex'),start=change(0,3,'Sue');
    const run=async(id,committed,incoming,outcome,expected)=>{
      await submit(id,proposal(1,...committed));
      const done=await submit(id,proposal(1,...incoming));
      assert.equal(done.decision.outcome,outcome);
      assert.deepEqual(done.submission.edits,incoming);
      const cell=await read(id);
      assert.equal(cell.version,outcome==='return'?2:3);
      assert.equal(cell.state.value,expected);
      return done;
    };
    for (const {edit,first,last} of edges) {
      await run(first,[outer],[edit],'applied','Alex');
      await run(last,[edit],[outer],'applied','Alex');
    }
    const withBang=[start,append('!')];
    await run(suffix,[outer],withBang,'applied','Alex!');
    await run(suffixFirst,withBang,[outer],'applied','Alex!');
    await run(equalRange,[outer],[change(0,7,'Sue')],'applied','Sue');
    await run(crossing,[outer],[change(2,9,'Jim')],'applied','AlJim');
    const fresh=await submit(edges[0].first,proposal(3,start));
    assert.equal(fresh.submission.base.value,'Alex');
    assert.equal((await read(edges[0].first)).state.value,'Suex');
  });

  await t.test('STRING-11 REVIEW-09 a valid offset alternative never substitutes for a blocked or absent selection',async()=>{
    for(const [id,expected,ending] of [[noApply,'Apply',''],[noApplyBang,'Apply','!'],[noSelection,null,'']]) {
      const first=proposal(1,change(0,7,'Alex'));
      const opened=await submit(id,first);
      if (!opened.decision) await decide(id,first,1,'choose',{choiceId:opened.preview.selectedId});
      const p=proposal(1,change(0,3,'Sue'),...(ending?[append(ending)]:[]));
      const {decision,preview}=await submit(id,p);
      assert.equal(decision,null);
      const selected=preview.resolutions.find(r=>r.id===preview.selectedId);
      if (!expected) assert.equal(preview.selectedId,null);
      else assert.equal(selected.kind,expected);
      const alternative=preview.resolutions.find(r=>r.id==='offset');
      assert.equal(alternative.candidate.value,'Suex'+ending);
      assert.notEqual(preview.selectedId,alternative.id);
      if(ending) assert.equal(selected.candidate.value,'Alex!');
      assert.equal((await read(id)).state.value,'Alex');
      const before=await snapshot();
      await decide(id,p,1,'choose',{choiceId:alternative.id},409);
      await decide(id,p,2,'choose',{choiceId:alternative.id},403,reader);
      assert.deepEqual(await snapshot(),before);
      const chosen=ending?selected:alternative;
      const receipt=await decide(id,p,2,'choose',{choiceId:chosen.id});
      assert.equal(receipt.decision.resolutionId,chosen.id);
      assert.equal((await read(id)).state.value,ending?'Alex!':'Suex');
    }
  });

  await t.test('STRING-06 reject invalid settings and interior positions without a write, retain newly attached marks',async()=>{
    const before=await snapshot();
    await call('POST','/fields',{name:'Bad unit',binding:{pin:pins.string,required:false,
      settings:{useGraphemeClusters:'yes'},approval:'automatic'}},400);
    await submit(joined,proposal(1,remove(1,2)),400);
    await submit(joined,proposal(1,append('!'),remove(1,3)),400);
    assert.deepEqual(await snapshot(),before);
    await submit(joined,proposal(1,remove(1,4)));
    assert.equal((await read(joined)).state.value,'AB');
    await submit(accent,proposal(1,append('\u0301')));
    const receipt=await submit(accent,proposal(1,remove(3,4)));
    assert.equal(receipt.decision.outcome,'return');
    assert.match(receipt.decision.reason,/grapheme/);
    assert.equal((await read(accent)).version,2);
    assert.equal((await read(accent)).state.value,'Cafe\u0301');
  });

  await t.test('DURATION-02/03 REVIEW-09 null selection never defaults to the first offered option',async()=>{
    await submit(time,proposal(1,'20m'));
    const p=proposal(1,'+5m'), r=await submit(time,p);
    assert.equal(r.preview.selectedId,null);
    assert.equal(r.preview.kind,'NeedsReview');
    assert.equal(r.preview.resolutions[0].kind,'Return');
    assert.equal(r.decision,null);
    assert.deepEqual((await read(time)).state.value,min(20));
    const before=await snapshot();
    for (const [action,extra,code] of [['approve',{},409],['choose',{choiceId:'unknown'},400],
      ['choose',{choiceId:'apply',effectiveEdits:[]},400],['choose',{choiceId:'apply',target:0},400]]) {
      await decide(time,p,2,action,extra,code);
    }
    await decide(time,p,1,'choose',{choiceId:'apply'},409);
    await decide(time,p,2,'choose',{choiceId:'apply'},403,reader);
    await submit(time,proposal(2,'+1m'),403,reader);
    assert.deepEqual(await snapshot(),before);
    const receipt=await decide(time,p,2,'choose',{choiceId:'apply'});
    assert.equal(receipt.decision.resolutionId,'apply');
    assert.deepEqual(await decide(time,p,2,'choose',{choiceId:'apply'}),receipt);
    assert.deepEqual((await read(time)).state.value,min(15));
  });

  await t.test('DURATION-01 TYPE-04 precise inputs, invalid intent and out-of-range batches leave no write',async()=>{
    const before=await snapshot();
    for(const x of ['*2','/3','+20%','0.0001s','-2s','3s',{kind:'SecondsSet',seconds:1}]){
      await submit(millis,proposal(1,x),400);
    }
    await submit(millis,proposal(1,'+1.001s','-1s'),400);
    await submit(millis,proposal(1,'+1ms'),403,reader);
    await call('POST','/rows',{values:{[millis]:{seconds:1}}},400);
    await call('POST','/fields',{name:'Invalid',binding:{pin:pins.duration,required:false,
      settings:{maxSeconds:10},approval:'automatic'}},400);
    assert.deepEqual(await snapshot(),before);
    await submit(millis,proposal(1,'1.001s','+250ms','-0.5s'));
    assert.deepEqual((await read(millis)).state.value,ms(751));
  });

  await t.test('DURATION-02 HISTORY-02 ordered original inputs from v1 and effective target at v4',async()=>{
    await submit(delayed,proposal(1,'+15m'));
    await submit(delayed,proposal(2,'+15m'));
    const p=proposal(1,'add(15m)','-5m');
    const done=await submit(delayed,p);
    assert.deepEqual(done.submission.request,p);
    assert.deepEqual(done.submission.base.value,min(30));
    assert.deepEqual(done.submission.edits,[{kind:'adjust',milliseconds:900000},{kind:'adjust',milliseconds:-300000}]);
    assert.deepEqual(await submit(delayed,p),done);
    const cell=await read(delayed);
    assert.equal(cell.version,4);
    assert.deepEqual(cell.history.map(h=>h.state.value),[30,45,60,40].map(min));
    assert.deepEqual(cell.history.at(-1).effectiveEdits,[{kind:'set',milliseconds:2400000}]);
  });

  await t.test('DURATION-03 REVIEW-08 an empty Apply is a version even if it added no edits',async()=>{
    await submit(identical,proposal(1,'45m'));
    const same=await submit(identical,proposal(1,'+15m'));
    assert.equal(same.decision.outcome,'applied');
    assert.equal(same.decision.version,3);
    assert.deepEqual((await read(identical)).history.at(-1).effectiveEdits,[]);
    await submit(staleEmpty,proposal(1,'30m'));
    const old=proposal(1,'+10m');
    const back=await submit(staleEmpty,old);
    assert.equal(back.decision.outcome,'return');
    assert.deepEqual(await submit(staleEmpty,old),back);
    assert.equal((await read(staleEmpty)).version,2);
    await submit(staleEmpty,{...old,revision:2,baseVersion:2});
    assert.deepEqual((await read(staleEmpty)).state.value,min(40));
  });

  await t.test('DURATION-03 REVIEW-03/09 explicit revision and independent approval for stale proposals',async()=>{
    for(const id of [required,waitForReturn]){
      await submit(id,proposal(1,'+15m'));
      const p=proposal(1,'+10m');
      const response=await submit(id,p);
      if(id===required)assert.equal(response.decision.outcome,'return');
      else {
        assert.equal(response.decision,null);
        assert.equal(response.preview.selectedId,'return');
        assert.deepEqual(response.preview.resolutions.map(r=>r.kind),['Return']);
        const before=await snapshot();
        await decide(id,p,2,'choose',{choiceId:'apply'},400);
        await decide(id,p,2,'approve',{},403,reader);
        await decide(id,p,1,'approve',{},409);
        assert.deepEqual(await snapshot(),before);
        await decide(id,p,2,'approve');
      }
      const cell=await read(id);
      assert.equal(cell.version,2);
      assert.deepEqual(cell.state.value,min(45));
      await submit(id,{...p,revision:2,baseVersion:2,inputs:['40m']});
      assert.deepEqual((await read(id)).state.value,min(40));
    }
  });

  await t.test('REVIEW-11 DURATION-03 a strict return cannot be bypassed by the owner in either mode',async()=>{
    for (const id of [onlyReturn,selectedReturn]) {
      await submit(id,proposal(1,'+15m'));
      const p=proposal(1,'+10m');
      const {preview,submission,decision}=await submit(id,p);
      assert.equal(decision,null);
      assert.deepEqual(submission.proposed.value,min(40));
      assert.equal(preview.selectedId,id===onlyReturn?null:'return');
      assert.deepEqual(preview.resolutions.map(r=>[r.kind,r.id]),[['Return','return']]);
      const before=await snapshot();
      for(const action of ['acceptProposed','keep','return','automatic']) await decide(id,p,2,action,{},400);
      if(id===onlyReturn) await decide(id,p,2,'approve',{},409);
      for (const action of ['reject','withdraw','approve']) {
        await decide(id,p,2,action,{choiceId:'return'},400);
        await decide(id,p,2,action,{target:min(40)},400);
      }
      await decide(id,p,2,'choose',{choiceId:'apply'},400);
      await decide(id,p,2,'choose',{choiceId:'return'},403,reader);
      await decide(id,p,1,'choose',{choiceId:'return'},409);
      assert.deepEqual(await snapshot(),before);
      const choose=()=>decide(id,p,2,'choose',{choiceId:'return'});
      const receipt=await choose();
      assert.equal(receipt.decision.outcome,'return');
      assert.equal(receipt.decision.resolutionId,'return');
      assert.equal(receipt.decision.version,undefined);
      assert.deepEqual(receipt.submission.request,p);
      const after=await snapshot();
      assert.deepEqual(await choose(),receipt);
      await decide(id,p,2,'acceptProposed',{},409);
      assert.deepEqual(await snapshot(),after);
      const cell=await read(id);
      assert.equal(cell.version,2);
      assert.deepEqual(cell.state.value,min(45));
      await submit(id,{...p,revision:2,baseVersion:2,inputs:['40m']});
      assert.deepEqual((await read(id)).state.value,min(40));
    }
  });

  await t.test('REVIEW-11 presence changes cannot expose a legacy overwrite on a list field',async()=>{
    const id=recreated;
    const request=baseVersion=>({proposalId:randomUUID(),revision:1,baseVersion});
    await submit(id,{...request(1),clear:true});
    await submit(id,{...request(2),initialize:min(45)});
    const p=proposal(1,'+10m');
    const {preview}=await submit(id,p);
    assert.equal(preview.kind,'NeedsReview');
    assert.equal(preview.resolutions,undefined);
    const before=await snapshot();
    for (const action of ['acceptProposed','keep']) await decide(id,p,3,action,{},400);
    await decide(id,p,3,'approve',{},409);
    await decide(id,p,3,'choose',{choiceId:'apply'},400);
    assert.deepEqual(await snapshot(),before);
    assert.equal(preview.requiresFreshBase,true);
    // There is no type merge across absence. The host can request a revision.
    await decide(id,p,3,'return');
    assert.deepEqual((await read(id)).state.value,min(45));
    assert.equal((await read(id)).version,3);
  });

  await t.test('REVIEW-11 rejection and withdrawal close work without resolving or writing a value',async()=>{
    for (const action of ['reject','withdraw']) {
      const id=onlyReturn, p=proposal(1,'+5m');
      const before=await read(id);
      const {preview}=await submit(id,p);
      assert.deepEqual(preview.resolutions.map(r=>r.kind),['Return']);
      const {decision}=await decide(id,p,before.version,action);
      assert.equal(decision.outcome,action);
      assert.equal(decision.version,undefined);
      assert.equal(decision.resolutionId,undefined);
      const after=await read(id);
      assert.deepEqual(after.state,before.state);
      assert.deepEqual(after.history,before.history);
      const closed=await snapshot();
      await decide(id,p,before.version,'choose',{choiceId:'return'},409);
      await submit(id,{...p,revision:2,baseVersion:before.version},409);
      assert.deepEqual(await snapshot(),closed);
    }
  });

  await t.test('TAGSET-01 neutral changes satisfy without revival or outstanding edits, preserving history',async()=>{
    await submit(safe,proposal(1,batch([],['bug'])));
    const neutral=await submit(safe,proposal(1,batch([],['bug']),'bug'));
    assert.equal(neutral.decision.outcome,'applied');
    assert.equal(neutral.decision.version,3);
    assert.deepEqual((await read(safe)).state.value,[]);
    const result=await submit(safe,proposal(1,'bug','urgent'));
    assert.equal(result.decision.outcome,'applied');
    assert.equal(result.decision.unresolvedIndices,undefined);
    assert.deepEqual((await read(safe)).state.value,['urgent']);
    assert.deepEqual(result.submission.edits,[one('bug'),one('urgent')]);
  });

  await t.test('TAGSET-02/03 TYPE-06 invalid standalone and malformed batches leave all state unchanged',async()=>{
    const before=await snapshot();
    await submit(tags,proposal(1,batch(['z','a','b'])),400);
    await submit(tags,proposal(1,batch(['z','a'],['z'])),400);
    const run=types.run;
    try {
      for (const invalid of [[],{operations:[]},{operations:[one('bug')],hidden:true},{operations:[one('bug'),{}]}]) {
        types.run=(pin,op,...args)=>op==='interpret'?invalid:run(pin,op,...args);
        await submit(tags,proposal(1,'bug'),400);
      }
    } finally { types.run=run; }
    assert.deepEqual(await snapshot(),before);
  });

  await t.test('TAGSET-02/03 a single partial retains raw order, exact remainder and explicit revision',async()=>{
    await submit(tags,proposal(1,'work'));
    const p=proposal(1,batch(['z','a']));
    const r=await submit(tags,p);
    assert.equal(r.decision.outcome,'partial');
    assert.deepEqual(r.decision.unresolvedIndices,[1]);
    assert.match(r.decision.reason,/remove/i);
    assert.deepEqual(r.submission.request,p);
    assert.deepEqual(r.submission.edits,[one('z'),one('a')]);
    assert.deepEqual(r.submission.inputIndices,[0,0]);
    assert.deepEqual(await submit(tags,p),r);
    assert.deepEqual((await read(tags)).state.value,['work','z']);
    const next={...p,revision:2,baseVersion:3,inputs:[batch([],['work']),r.submission.edits[1]]};
    const done=await submit(tags,next);
    assert.equal(done.decision.outcome,'applied');
    assert.deepEqual(done.submission.inputIndices,[0,1]);
    const cell=await read(tags);
    assert.deepEqual(cell.state.value,['a','z']);
    assert.deepEqual(cell.proposals.find(x=>x.proposalId===p.proposalId && x.revision===1).submission,r.submission);
    assert.deepEqual(await submit(tags,p),r);
  });

  await t.test('A blocked Apply with both Partial and Return available waits for an exact reviewer choice',async()=>{
    const amount=text=>({kind:'replace',start:10,end:13,text});
    const first=proposal(1,amount('200'),append(' by Friday'));
    await submit(overlap,first);
    await decide(overlap,first,1,'approve');
    const p=proposal(1,amount('300'),{kind:'prepend',text:'Please '});
    const pending=await submit(overlap,p);
    const {resolutions,selectedId}=pending.preview;
    assert.equal(resolutions.find(r=>r.id===selectedId).kind,'Apply');
    assert.equal(pending.decision,null);
    assert.equal((await read(overlap)).version,2);
    const part=resolutions.find(r=>r.kind==='Partial');
    const chosen=await decide(overlap,p,2,'choose',{choiceId:part.id});
    assert.equal(chosen.decision.resolutionId,part.id);
    assert.equal(chosen.decision.outcome,'partial');
    assert.deepEqual(chosen.decision.unresolvedIndices,[0]);
    assert.deepEqual(chosen.submission.edits[0],amount('300'));
    assert.equal((await read(overlap)).state.value,'Please Pay Alex $200 by Friday');
  });

  await t.test('TAGSET-02 REVIEW-09 selected Partial waits when blocked, stale and denied choices cannot write',async()=>{
    await submit(pairs,proposal(1,'work'));
    const p=proposal(1,batch(['bug','docs']),'urgent');
    const {preview,decision,submission}=await submit(pairs,p);
    assert.deepEqual(submission.inputIndices,[0,0,1]);
    assert.equal(decision,null);
    assert.equal(preview.resolutions.length,1);
    const [choice]=preview.resolutions;
    assert.equal(choice.id,preview.selectedId);
    assert.deepEqual(choice.unresolvedIndices,[2]);
    const before=await snapshot();
    await decide(pairs,p,1,'choose',{choiceId:choice.id},409);
    await decide(pairs,p,2,'choose',{choiceId:choice.id},403,reader);
    await decide(pairs,p,2,'choose',{choiceId:'unoffered'},400);
    await decide(pairs,p,2,'return',{},400);
    await decide(pairs,p,2,'choose',{choiceId:'return'},400);
    assert.deepEqual(await snapshot(),before);
    const receipt=await decide(pairs,p,2,'choose',{choiceId:choice.id});
    assert.deepEqual(receipt.decision.unresolvedIndices,[2]);
    assert.deepEqual(receipt.submission.edits[2],one('urgent'));
    assert.deepEqual((await read(pairs)).state.value,['bug','docs','work']);
  });

  await t.test('TAGSET-01 REVIEW-08 full Return keeps raw history without a neutral retry reviving a tag',async()=>{
    await submit(mixed,proposal(1,batch(['work','home'],['bug'])));
    const p=proposal(1,batch(['bug','urgent']));
    const result=await submit(mixed,p);
    assert.equal(result.decision.outcome,'return');
    assert.deepEqual(result.submission.request,p);
    assert.deepEqual(result.submission.edits,[one('bug'),one('urgent')]);
    assert.deepEqual(result.submission.returnDraft,[one('urgent')]);
    assert.deepEqual(await submit(mixed,p),result);
    const cell=await read(mixed);
    assert.equal(cell.version,2);
    assert.deepEqual(cell.proposals.find(x=>x.proposalId===p.proposalId).submission,result.submission);
    await submit(mixed,{...p,revision:2,baseVersion:2,inputs:[batch([],['home']),...result.submission.returnDraft]});
    assert.deepEqual((await read(mixed)).state.value,['urgent','work']);
  });

  await t.test('TAGSET-02 disabled reconciliation and all-or-none preserve review and no-bump Return',async()=>{
    await submit(pausedTags,proposal(1,'work'));
    const p=proposal(1,'bug');
    const waiting=await submit(pausedTags,p);
    assert.equal(waiting.preview.selectedId,null);
    assert.equal(waiting.decision,null);
    assert.deepEqual(waiting.preview.resolutions.map(o=>o.kind).sort(),['Apply','Return']);
    await decide(pausedTags,p,2,'choose',{choiceId:'apply'});
    await submit(atomicTags,proposal(1,'work'));
    const returned=await submit(atomicTags,proposal(1,batch([],['old']),batch(['bug','urgent'])));
    assert.equal(returned.decision.outcome,'return');
    assert.deepEqual(returned.submission.inputIndices,[0,1,1]);
    const kept=await read(atomicTags);
    assert.equal(kept.version,2);
    assert.deepEqual(kept.state.value,['old','work']);
  });

  await t.test('Return changes only the private cursor and receipt, exact retry is idempotent, revision is explicit',async()=>{
    await submit(auto,proposal(1,append('!')));
    const old=await read(auto);
    let cursor='0';
    for (;;) {
      const page=await call('GET','/changes?after='+cursor);
      if (!page.changes.length) break;
      assert.notEqual(page.nextCursor,cursor);
      cursor=page.nextCursor;
    }
    const p=proposal(1,append('?')), receipt=await submit(auto,p);
    assert.equal(receipt.decision.outcome,'return');
    assert.equal(receipt.decision.resolutionId,'return');
    assert.equal(receipt.decision.request.action,'automatic');
    assert.equal(receipt.decision.version,undefined);
    assert.equal(receipt.decision.headVersion,2);
    assert.ok(receipt.decision.reason);
    assert.deepEqual(receipt.submission.request,p);
    assert.deepEqual(receipt.decision.actor,receipt.author);
    assert.deepEqual(await submit(auto,p),receipt);
    const next=await read(auto);
    assert.deepEqual(next.history,old.history);
    assert.equal(next.version,old.version);
    assert.deepEqual(next.state,old.state);
    assert.equal(next.proposals.length,2);
    const after='/changes?after='+cursor;
    const changes=await call('GET',after);
    assert.deepEqual(changes.changes.map(c=>c.kind),['submitted','return']);
    assert.notEqual(changes.nextCursor,cursor);
    assert.deepEqual((await call('GET',after,undefined,200,reader)).changes,[]);
    assert.deepEqual((await read(auto,reader)).proposals,[]);
    await submit(auto,{...p,revision:2,baseVersion:next.version,inputs:[cap]});
    assert.equal((await read(auto)).state.value,'Ab!');
  });

  await t.test('Manual Return waits, a blocked Partial cannot fall through, a single suggestion can require review',async()=>{
    for (const id of [manual,blocked,waiting,split]) {
      const first=proposal(1,append('!'));
      await submit(id,first);
      if(id===manual) await decide(id,first,1,'approve');
    }
    const p=proposal(1,append('?')), awaiting=await submit(manual,p);
    assert.equal(awaiting.preview.kind,'Return');
    assert.equal(awaiting.decision,null);
    assert.equal((await read(manual)).version,2);
    const r=await decide(manual,p,2,'approve');
    assert.equal(r.decision.outcome,'return');
    assert.equal((await read(manual)).version,2);
    const splitWork=proposal(1,cap,append('?'));
    const held=await submit(blocked,splitWork);
    assert.equal(held.preview.kind,'Partial');
    assert.equal(held.decision,null);
    assert.equal((await read(blocked)).state.value,'ab!');
    const other=await decide(blocked,splitWork,2,'choose',{choiceId:'return'});
    assert.equal(other.decision.outcome,'return');
    assert.equal((await read(blocked)).version,2);
    const ask=await submit(waiting,proposal(1,append('?')));
    assert.equal(ask.preview.resolutions.length,1);
    assert.equal(ask.preview.selectedId,null);
    assert.equal(ask.decision,null);
    const accepted=await submit(split,proposal(1,cap,append('?')));
    assert.deepEqual(accepted.decision.unresolvedIndices,[1]);
    assert.deepEqual(accepted.submission.edits[1],append('?'));
    assert.equal((await read(split)).state.value,'Ab!');
  });

  await t.test('ACCESS-01 HISTORY-01/02 replay verifies chosen IDs, actor, reason, history, no imported grants',async()=>{
    await call('DELETE','/grants/'+grant.id,undefined,204);
    const copy=await snapshot();
    await submit(time,proposal(3,'+1m'),404,reader);
    assert.deepEqual(await snapshot(),copy);
    const replacement=await start(workspace,'owner',await reopen());
    assert.deepEqual(await request(replacement.app,'GET','/v1/workspace/export',owner),copy);
    const dest=await (await isolatedStore(t))(workspace,'destination',await reopen());
    const account=await session(dest.app,'destination');
    const save=(body,code)=>request(dest.app,'POST','/v1/workspace/import',account,body,code);
    const readCopy=()=>request(dest.app,'GET','/v1/workspace/export',account);
    const empty=await readCopy();
    for(const tamper of [{resolutionId:'missing'},{version:3},{reason:'altered'},
      {actor:{issuer:'other',subject:'other'}}]) {
      const corrupt=structuredClone(copy);
      const cell=corrupt.tables[0].rows[0].histories.find(h=>h.fieldId===auto);
      Object.assign(cell.proposals.find(p=>p.decision?.outcome==='return').decision,tamper);
      await save(corrupt,400);
      assert.deepEqual(await readCopy(),empty);
    }
    for (const alter of [s=>delete s.inputIndices,s=>s.inputIndices=[0,1],s=>s.edits.reverse(),
        s=>s.request.inputs[0].add.reverse()]) {
      const corrupt=structuredClone(copy);
      const cell=corrupt.tables[0].rows[0].histories.find(h=>h.fieldId===tags);
      alter(cell.proposals.find(p=>p.decision?.outcome==='partial').submission);
      await save(corrupt,400);
      assert.deepEqual(await readCopy(),empty);
    }
    // A no-op replay alone cannot authenticate the settled portion or version.
    for(const alter of [d=>d.unresolvedIndices=[0],d=>d.unresolvedIndices=[0,1],d=>delete d.version,
        d=>d.outcome='return',d=>d.resolutionId='return']){
      const corrupt=structuredClone(copy);
      const cell=corrupt.tables[0].rows[0].histories.find(h=>h.fieldId===zero);
      alter(cell.proposals.find(p=>p.decision?.outcome==='partial').decision);
      await save(corrupt,400);
      assert.deepEqual(await readCopy(),empty);
    }
    // Changing v1 to v2 cannot be detected from value equality alone.
    // It would turn an automatic Return into an Apply on a fresh base.
    for(const alter of [
      s=>s.request.baseVersion=2,
      s=>s.edits[0]={kind:'MinutesAdded',minutes:10},
      s=>s.request.inputs[0]='*2'
    ]){
      const corrupt=structuredClone(copy);
      const cell=corrupt.tables[0].rows[0].histories.find(h=>h.fieldId===staleEmpty);
      alter(cell.proposals.find(p=>p.decision?.outcome==='return').submission);
      await save(corrupt,400);
      assert.deepEqual(await readCopy(),empty);
    }
    // HISTORY-01 REVIEW-11. Replay a closed receipt from before list aliases
    // were retired. The original target and effective edits must still agree.
    const archived=structuredClone(copy);
    const old=archived.tables[0].rows[0].histories.find(h=>h.fieldId===time);
    const accepted=old.proposals.find(p=>p.decision?.version===3).decision;
    assert.equal(accepted.resolutionId,'apply');
    accepted.request.action='acceptProposed';
    delete accepted.request.choiceId;
    delete accepted.resolutionId;
    const mismatch=structuredClone(archived);
    mismatch.tables[0].rows[0].histories.find(h=>h.fieldId===time)
      .proposals.find(p=>p.decision?.version===3).decision.request.action='keep';
    await save(mismatch,400);
    assert.deepEqual(await readCopy(),empty);
    const previous=await (await isolatedStore(t))(workspace,'previous',await reopen());
    const previousOwner=await session(previous.app,'previous');
    await request(previous.app,'POST','/v1/workspace/import',previousOwner,archived,201);
    assert.deepEqual(await request(previous.app,'GET','/v1/workspace/export',previousOwner),archived);

    await save(copy,201);
    assert.deepEqual(await readCopy(),copy);
    assert.deepEqual((await request(dest.app,'GET',root+'/grants',account)).grants,[]);
    const restored=await request(dest.app,'GET',root+path(mixed),account);
    const returned=restored.proposals.find(x=>x.decision?.outcome==='return');
    assert.deepEqual(returned.submission.returnDraft,[one('urgent')]);
  });
});
