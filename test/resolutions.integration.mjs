// Opt-in exercise against disposable sibling checkouts. Never register any
// fixture identities with an interactive client or a production installation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture,isolatedStore,request,session } from './fixture.mjs';
import { mergeFormat } from '../dist/contracts/v2/resolutions/contract.js';
import directString from '../dist/resolutions/string/index.js';

const proposal = (baseVersion,...inputs)=>({proposalId:randomUUID(),revision:1,baseVersion,inputs});
const append = text=>({kind:'append',text});
const cap = {kind:'replace',start:0,end:1,text:'A'};
const all = {automatic:['Return','Apply','Partial']};

test('TYPE-02/04 only marked packages use the local draft and both schemas agree',async t=>{
  const schema = file=>JSON.parse(readFileSync(file,'utf8'));
  assert.deepEqual(schema('contracts/v2/resolutions/result.schema.json'),
    schema(resolve(process.env.PIMS_TEST_HOST || '../PIMS','host/types/resolutions.schema.json')));
  await assert.rejects(fixture(t,['duration'],'unknown-format'),/merge format/);
});

test('REVIEW-08/09 real resolution lists through signed fixtures, owner policies and restore',async t=>{
  assert.ok(process.env.PIMS_TEST_DATABASE_URL,'Supply a disposable test database');
  const {pins,types,reopen}=await fixture(t,['duration','tag-set','string'],mergeFormat);
  assert.ok(types.receipt.packages.every(p=>p.mergeFormat===mergeFormat));
  await t.test('RENDER-01 the actual catalog still requires exact operator pins for known editors',async()=>{
    const {editableReleases}=await import(pathToFileURL(resolve(
      process.env.PIMS_TEST_RENDERERS || '../pims-renderers','table/editors.js')).href);
    const catalog=types.receipt.packages;
    assert.deepEqual(editableReleases(catalog),[]);
    const registered=['duration','tag-set'].map(editor=>({...pins[editor],editor}));
    const editable=editableReleases(catalog,registered);
    assert.deepEqual(editable.map(p=>p.name).sort(),['duration','tag-set']);
    assert.ok(editable.every(p=>p.mergeFormat===mergeFormat));
    assert.deepEqual(editableReleases(catalog.map(p=>({...p,digest:'sha256:'+'0'.repeat(64)})),registered),[]);
  });
  await t.test('TYPE-04 bounded TagSet search finishes inside the guest budget even with a large final group',()=>{
    const group=(prefix,n)=>({kind:'TagsChanged',add:Array.from({length:n},(_,i)=>prefix+i).sort(),remove:[]});
    const n=24;
    const singles=Array.from({length:n},(_,i)=>group('tag'+i+'-',1));
    const run=extra=>types.run(pins['tag-set'],'merge',[],[group('work',n+1)],
      [...singles,group('other',extra)],{maxTags:2*n+1});
    for (const size of [n+1,n]) {
      const {resolutions,selectedId}=run(size);
      assert.equal(selectedId,null);
      const choices=resolutions.filter(o=>o.kind==='Partial');
      assert.equal(choices.length,size===n ? 2 : 1);
      assert.deepEqual(choices.find(o=>o.unresolvedIndices.length===1).effectiveEdits,singles);
      if (size===n) assert.deepEqual(choices.find(o=>o.unresolvedIndices.length===n).effectiveEdits,[group('other',n)]);
    }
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
  const time=await field('Minutes','duration',all,{}, {seconds:600});
  const tags=await field('Tags','tag-set',all,{maxTags:2},[]);
  const safe=await field('Independent','tag-set','allowPartial',{},['bug']);
  const auto=await field('Automatic','string',all,text,'ab');
  const manual=await field('Manual','string','manual',text,'ab');
  const blocked=await field('Blocked','string',{automatic:['Apply','Return']},text,'ab');
  const waiting=await field('Only one offer','string',all,{maxLength:3},'ab');
  const split=await field('Split','string',all,text,'ab');
  const overlap=await field('Amount','string',{automatic:['Partial','Return']},{autoResolveConflicts:true},'Pay Alex $100');
  const pairs=await field('Pairs','tag-set',all,{maxTags:3},[]);
  const name=await field('Name','string',all,clusters,'Sam');
  const gap=await field('Gap','string','automatic',clusters,'Sam');
  const shifted=await field('Shift','string',all,clusters,'Sam');
  const joined=await field('Joined','string',all,clusters,'A👩‍💻B');
  const accent=await field('Accent','string',all,clusters,'Cafe');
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

  await t.test('STRING-05 REVIEW-08/09 preserve a vanished target, retain exact work and honor a withheld Return',async()=>{
    const inner=change(1,2,'i');
    await submit(name,proposal(1,change(0,3,'Alex')));
    const p=proposal(1,inner);
    const returned=await submit(name,p);
    assert.equal(returned.decision.outcome,'return');
    assert.match(returned.decision.reason,/replaced/);
    assert.deepEqual(returned.submission.edits,[inner]);
    assert.deepEqual(await submit(name,p),returned);
    assert.equal((await read(name)).version,2);
    assert.equal((await read(name)).state.value,'Alex');
    await submit(name,proposal(2,append('!')));
    const third=await submit(name,proposal(1,inner));
    assert.equal(third.decision.outcome,'return');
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

  await t.test('Duration null selection never defaults to the first offered option',async()=>{
    await submit(time,proposal(1,'*2'));
    const p=proposal(1,'+5m'), r=await submit(time,p);
    assert.equal(r.preview.selectedId,null);
    assert.equal(r.preview.kind,'NeedsReview');
    assert.equal(r.preview.resolutions[0].kind,'Return');
    assert.equal(r.decision,null);
    assert.equal((await read(time)).state.value.seconds,1200);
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
    assert.equal((await read(time)).state.value.seconds,1500);
  });

  await t.test('TagSet two partials with distinct remainders require a choice, while safe changes can run',async()=>{
    await submit(tags,proposal(1,'work'));
    const p=proposal(1,'bug','urgent');
    const r=await submit(tags,p);
    assert.equal(r.preview.selectedId,null);
    assert.equal(r.preview.resolutions.filter(o=>o.kind==='Partial').length,2);
    const choice=r.preview.resolutions.find(o=>o.candidate?.value.includes('urgent'));
    const chosen=await decide(tags,p,2,'choose',{choiceId:choice.id});
    assert.equal(chosen.decision.outcome,'partial');
    assert.deepEqual(chosen.decision.unresolvedIndices,[0]);
    assert.deepEqual((await read(tags)).state.value,['urgent','work']);
    await submit(safe,proposal(1,{kind:'TagsChanged',add:[],remove:['bug']}));
    const autoSplit=await submit(safe,proposal(1,'bug','urgent'));
    assert.equal(autoSplit.decision.outcome,'partial');
    assert.deepEqual(autoSplit.decision.unresolvedIndices,[0]);
    assert.deepEqual((await read(safe)).state.value,['urgent']);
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

  await t.test('TagSet capacity offers each maximal pair and returns exactly the unchosen addition',async()=>{
    await submit(pairs,proposal(1,'work'));
    const p=proposal(1,'bug','docs','urgent');
    const {preview,decision}=await submit(pairs,p);
    assert.equal(preview.selectedId,null);
    assert.equal(decision,null);
    const choices=preview.resolutions.filter(o=>o.kind==='Partial');
    assert.equal(choices.length,3);
    const choice=choices.find(o=>o.unresolvedIndices[0]===1);
    const receipt=await decide(pairs,p,2,'choose',{choiceId:choice.id});
    assert.deepEqual(receipt.decision.unresolvedIndices,[1]);
    assert.equal(receipt.submission.request.inputs[1],'docs');
    assert.deepEqual((await read(pairs)).state.value,['bug','urgent','work']);
  });

  await t.test('Return changes only the private cursor and receipt, exact retry is idempotent, revision is explicit',async()=>{
    await submit(auto,proposal(1,append('!')));
    const old=await read(auto), cursor=(await call('GET','/changes')).nextCursor;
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
    await save(copy,201);
    assert.deepEqual(await readCopy(),copy);
    assert.deepEqual((await request(dest.app,'GET',root+'/grants',account)).grants,[]);
  });
});
