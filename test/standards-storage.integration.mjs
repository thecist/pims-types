import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture, isolatedStore, request, session, grantRead } from './fixture.mjs';

test('INPUT-05 read-only discovery, atomic rejection, ordered interpretation and persisted history', async t => {
  assert.ok(process.env.PIMS_TEST_DATABASE_URL,'Supply an isolated PostgreSQL test database.');
  const cli = resolve(process.env.PIMS_TEST_CLI || '../pims-cli','dist/author/standards.js');
  const {compileStandards} = await import(pathToFileURL(cli).href);
  const source = JSON.parse(readFileSync('standards/text.json','utf8'));
  const bundle = compileStandards(source,generateKeyPairSync('ed25519').privateKey);
  const {types,pin,reopen} = await fixture(t,['string'],'pims.resolutions.v1',{string:bundle});
  const workspace = randomUUID(), start = await isolatedStore(t);
  const {app} = await start(workspace,'owner',types);
  const owner = await session(app,'owner'), reader = await session(app,'reader');
  const table = await request(app,'POST','/v1/tables',owner,{name:'Drafts'},201);
  const root = '/v1/tables/' + table.id;
  await grantRead(app,root,owner,'reader');
  const field = await request(app,'POST',root+'/fields',owner,{name:'Body',
    binding:{pin,settings:{},required:false,approval:'automatic'}},201);
  const row = await request(app,'POST',root+'/rows',owner,{values:{[field.id]:'aaa'}},201);
  const cell = root+'/rows/'+row.id+'/cells/'+field.id;
  const propose = (token,inputs,status) => request(app,'POST',cell+'/proposals',token,
    {baseVersion:1,proposalId:randomUUID(),revision:1,inputs},status);
  const first = {start:0,end:1,kind:'delete'};
  const snapshot = app => request(app,'GET','/v1/workspace/export',owner);
  const before = await snapshot(app);
  assert.deepEqual(await request(app,'POST','/v1/types/standards',reader,{pin}),{bundle});
  await propose(reader,[first],403);
  await propose(owner,[first,{kind:'append',text:'!',other:true}],400);
  await propose(owner,[first,{kind:'delete',start:0,end:3}],400);
  assert.deepEqual(await snapshot(app),before);
  await propose(owner,[first,{kind:'insert',text:'!',at:0}],200);
  const saved = await request(app,'GET',cell,owner);
  assert.deepEqual(saved.state,{present:true,value:'!aa'});
  const emoji = await request(app,'POST',root+'/rows',owner,{values:{[field.id]:'A👩‍💻B'}},201);
  const path = root+'/rows/'+emoji.id+'/cells/'+field.id;
  const gesture = {kind:'delete',start:1,end:2};
  const edit = {baseVersion:1,proposalId:randomUUID(),revision:1,inputs:[gesture]};
  await request(app,'POST',path+'/proposals',owner,edit,200);
  const current = await request(app,'GET',path,owner);
  assert.equal(current.state.value,'AB');
  assert.deepEqual(current.proposals[0].submission.request.inputs,[gesture]);
  assert.deepEqual(current.proposals[0].submission.edits,[{...gesture,end:4}]);
  const fieldPath = root+'/fields/'+field.id+'/settings';
  const expected={pin,settings:{},required:false,approval:'automatic'};
  const update=(settings,code,token=owner)=>request(app,'PUT',fieldPath,token,
    {expected,settings,required:false,approval:'automatic'},code);
  const stable=await snapshot(app);
  await update({minLength:1},403,reader);
  await update({useGraphemeClusters:true},400);
  assert.deepEqual(await snapshot(app),stable);
  await update({minLength:2},200);
  const after = await snapshot(app);
  await request(app,'POST',path+'/proposals',owner,{...edit,baseVersion:2,proposalId:randomUUID()},400);
  assert.deepEqual(await snapshot(app),after);
  const restarted = await start(workspace,'owner',await reopen());
  assert.deepEqual(await snapshot(restarted.app),after);
  assert.deepEqual(await request(restarted.app,'POST','/v1/types/standards',owner,{pin}),{bundle});
  const destination=await (await isolatedStore(t))(workspace,'new-owner',await reopen());
  const receiver=await session(destination.app,'new-owner');
  await request(destination.app,'POST','/v1/workspace/import',receiver,after,201);
  assert.deepEqual(await request(destination.app,'GET','/v1/workspace/export',receiver),after);
});

test('STRING-15 INPUT-12 configured writes, rejected joins, permissions and history stay consistent',async t=>{
  assert.ok(process.env.PIMS_TEST_DATABASE_URL);
  const cli=resolve(process.env.PIMS_TEST_CLI || '../pims-cli','dist/author/standards.js');
  const {compileStandards}=await import(pathToFileURL(cli).href);
  const source=JSON.parse(readFileSync('standards/text.json','utf8'));
  const bundle=compileStandards(source,generateKeyPairSync('ed25519').privateKey);
  const {types,pin,reopen}=await fixture(t,['string'],'pims.resolutions.v1',{string:bundle});
  const workspace=randomUUID(), start=await isolatedStore(t);
  const {app}=await start(workspace,'owner',types);
  const owner=await session(app,'owner'), reader=await session(app,'reader');
  const table=await request(app,'POST','/v1/tables',owner,{name:'Names'},201);
  const root='/v1/tables/'+table.id;
  await grantRead(app,root,owner,'reader');
  const create=(name,settings)=>request(app,'POST',root+'/fields',owner,{name,
    binding:{pin,settings,required:false,approval:'automatic'}},201);
  const tiny=await create('Icon',{maxLength:1});
  const pair=await create('Pair',{minLength:2});
  const row=await request(app,'POST',root+'/rows',owner,
    {values:{[tiny.id]:'👩‍💻',[pair.id]:'👩💻'}},201);
  const cell=id=>root+'/rows/'+row.id+'/cells/'+id;
  const submit=(id,inputs,status,token=owner)=>request(app,'POST',cell(id)+'/proposals',token,
    {baseVersion:1,inputs,proposalId:randomUUID(),revision:1},status);
  const snapshot=target=>request(target,'GET','/v1/workspace/export',owner);
  const before=await snapshot(app);
  const joiner={kind:'insert',at:1,text:'\u200d'};
  const denied=await submit(pair.id,[joiner],403,reader);
  assert.notEqual(denied.error,'type_rejected');
  const rejected=await submit(pair.id,[joiner],400);
  assert.deepEqual(rejected,{error:'type_rejected',error_description:'This edit would leave 1 character. This field requires at least 2.'});
  const full=await submit(tiny.id,[{kind:'replace',start:0,end:1,text:'x'},{kind:'append',text:'y'}],400);
  assert.deepEqual(full,{error:'type_rejected',error_description:'This edit would leave 2 characters. This field allows at most 1.'});
  const raw=await request(app,'POST',root+'/rows',owner,{values:{[tiny.id]:'👩💻'}},400);
  assert.equal(raw.error,'type_rejected');
  assert.match(raw.error_description,/2 characters.*at most 1/);
  assert.deepEqual(await snapshot(app),before);
  assert.equal((await request(app,'GET',cell(pair.id),owner)).state.value,'👩💻');
  await submit(tiny.id,[{kind:'replace',start:0,end:1,text:'e\u0301'}],200);
  const saved=await request(app,'GET',cell(tiny.id),owner);
  assert.equal(saved.state.value,'e\u0301');
  assert.deepEqual(saved.proposals[0].submission.edits,[{kind:'replace',start:0,end:3,text:'e\u0301'}]);
  const after=await snapshot(app);
  const again=await start(workspace,'owner',await reopen());
  assert.deepEqual(await snapshot(again.app),after);
});

test('TAGSET-01–04 INPUT-10 retain ordered edits and a neutral overlap across concurrent removal',async t=>{
  assert.ok(process.env.PIMS_TEST_DATABASE_URL,'Supply an isolated PostgreSQL database.');
  const cli=resolve(process.env.PIMS_TEST_CLI || '../pims-cli','dist/author/standards.js');
  const {compileStandards}=await import(pathToFileURL(cli).href);
  const source=JSON.parse(readFileSync('standards/tags.json','utf8'));
  const bundle=compileStandards(source,generateKeyPairSync('ed25519').privateKey);
  const {types,pins}=await fixture(t,['tag-set'],'pims.resolutions.v1',{'tag-set':bundle});
  const {app}=await (await isolatedStore(t))(randomUUID(),'owner',types);
  const owner=await session(app,'owner');
  const table=await request(app,'POST','/v1/tables',owner,{name:'Tags'},201);
  const root='/v1/tables/'+table.id;
  const field=await request(app,'POST',root+'/fields',owner,{name:'Topics',
    binding:{pin:pins['tag-set'],settings:{maxTags:1},required:false,approval:'automatic'}},201);
  const row=await request(app,'POST',root+'/rows',owner,{values:{[field.id]:['x']}},201);
  const path=root+'/rows/'+row.id+'/cells/'+field.id;
  const change=(add,remove)=>({kind:'TagsChanged',add,remove});
  const drop=change([],['x']), add=change(['x'],[]), both=change(['x'],['x']);
  const submit=(baseVersion,inputs,code=200)=>request(app,'POST',path+'/proposals',owner,
    {baseVersion,inputs,proposalId:randomUUID(),revision:1},code);
  const cell=()=>request(app,'GET',path,owner);
  await submit(1,[drop]);
  await submit(1,[both]);
  const saved=await cell();
  assert.deepEqual(saved.state.value,[]);
  const stored=saved.proposals.find(p=>p.submission.edits.length===2).submission;
  assert.deepEqual(stored.request.inputs,[both]);
  assert.deepEqual(stored.edits,[drop,add]);
  assert.deepEqual(stored.inputIndices,[0,0]);
  await submit(saved.version,[change(['  '],[])],400);
  await submit(saved.version,[change(['x','y'],['x'])],400);
  assert.deepEqual(await cell(),saved);
  await submit(saved.version,[both]);
  assert.deepEqual((await cell()).state.value,['x']);
});
