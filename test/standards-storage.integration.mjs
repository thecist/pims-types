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
  const after = await snapshot(app);
  const restarted = await start(workspace,'owner',await reopen());
  assert.deepEqual(await snapshot(restarted.app),after);
  assert.deepEqual(await request(restarted.app,'POST','/v1/types/standards',owner,{pin}),{bundle});
});
