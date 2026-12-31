// Run only against a disposable test database. The renderer starts before
// the new package exists. Signing keys and test sessions never leave the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixture,grantRead,host,isolatedStore,request,session} from './fixture.mjs';

const load=(repo,path)=>import(pathToFileURL(resolve(repo,path)).href);
const renderer=process.env.PIMS_TEST_RENDERERS||'../pims-renderers';
const {createServer}=await load(renderer,'table/server.js');
const {cellPanel}=await load(renderer,'table/cells.js');
const {requestError}=await load(renderer,'table/operations.js');
const {editableReleases,editorFor,releaseFor,supportsOperation}=await load(renderer,'table/editors.js');
const {inspectStandards}=await load(host,'host/types/tooling.js');
const {compileStandards}=await load(process.env.PIMS_TEST_CLI||'../pims-cli','dist/author/standards.js');

// A small document adapter drives the actual Console panel, including its
// operation selector, draft state, event callbacks and submission code.
function node(tag,textContent='',className='') {
  return {tag,textContent,className,children:[],classList:{remove(){}},
    setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
    showModal(){this.open=true;},close(){this.open=false;},
    append(...items){this.children.push(...items);},
    replaceChildren(...items){this.children=items;}
  };
}
const descendants=el=>[el,...el.children.flatMap(descendants)];
const proposal=(baseVersion,...inputs)=>({baseVersion,proposalId:randomUUID(),revision:1,inputs});

test('RENDER-14 INPUT-12 INPUT-13 unchanged Console edits an unfamiliar type through the host',async t=>{
  assert.ok(process.env.PIMS_TEST_DATABASE_URL,'Supply an isolated PostgreSQL test database.');
  const key=generateKeyPairSync('ed25519').privateKey;
  const sign=name=>compileStandards(JSON.parse(readFileSync('standards/'+name+'.json','utf8')),key);
  const text=sign('text'), tags=sign('tags'), duration=sign('duration');
  const reviewed=[text,tags,duration].flatMap(b=>inspectStandards(b).operations);
  const server=createServer(null,[],reviewed);
  await new Promise((yes,no)=>server.on('error',no).listen(0,'127.0.0.1',yes));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const asset=async path=>{
    const result=await fetch(origin+'/'+path);
    assert.ok(result.ok,path);
    return result.text();
  };
  const fingerprint=async()=>{
    const hash=createHash('sha256');
    for (const file of ['app.js','cells.js','editors.js','operations.js','common/length.js','common/graphemes.js','editors.json','operations.json']) {
      hash.update(await asset(file));
    }
    return hash.digest('hex');
  };
  const initialHash=await fingerprint();
  console.log('Renderer and configuration before fixture installation',initialHash);
  const approvals=JSON.parse(await asset('operations.json'));
  assert.deepEqual(approvals,reviewed);
  assert.deepEqual(JSON.parse(await asset('editors.json')),[]);
  const replace=approvals.find(op=>op.kind==='replace');
  const names=['string','markdown','tag-set','duration'];
  const formats=Object.fromEntries(names.map(n=>[n,n==='duration'?'pims.resolutions.v2':'pims.resolutions.v1']));
  const {types,pins,reopen}=await fixture(t,names,formats,{string:text,markdown:text,'tag-set':tags,duration});
  assert.notEqual(pins.markdown.id,pins.string.id);
  const start=await isolatedStore(t), workspace=randomUUID();
  const {app}=await start(workspace,'owner',types);
  const owner=await session(app,'owner'), reader=await session(app,'reader');
  const get=path=>request(app,'GET',path,owner);
  const snapshot=()=>get('/v1/workspace/export');
  const {packages}=await get('/v1/types');
  const releases=editableReleases(packages,[],approvals);
  assert.equal(releases.length,4);
  assert.deepEqual(editableReleases(packages),[]);
  const {id}=await request(app,'POST','/v1/tables',owner,{name:'Drafts'},201);
  const root='/v1/tables/'+id;
  await grantRead(app,root,owner,'reader');
  const settings={string:{maxLength:10},markdown:{characterLimit:10},'tag-set':{maxTags:1},duration:{maxMilliseconds:60000}};
  for (const name of names) {
    await request(app,'POST',root+'/fields',owner,{name,binding:{
      pin:pins[name],settings:settings[name],approval:'automatic',required:false}},201);
  }
  const table=await get(root);
  const fields=Object.fromEntries(table.fields.map(f=>[f.name,f]));
  const before='**tea**', initial={string:before,markdown:before,'tag-set':[],duration:{milliseconds:50}};
  const row=await request(app,'POST',root+'/rows',owner,
    {values:Object.fromEntries(names.map(n=>[fields[n].id,initial[n]]))},201);
  const cell=name=>root+'/rows/'+row.id+'/cells/'+fields[name].id;
  const current=name=>get(cell(name));
  const md=fields.markdown;
  assert.deepEqual(md.valueSchema['x-pims-length'],{minimum:0,maximum:10,unit:'source characters',measurement:'unicode-grapheme-17.0.0'});
  for (const f of [fields.string,md]) assert.ok(supportsOperation(f,packages,replace));
  const wrong={...replace,digest:'sha256:'+'0'.repeat(64)};
  assert.equal(supportsOperation(md,packages,wrong),false);
  assert.equal(editorFor(md,editableReleases(packages,[],[wrong])),null);
  assert.equal(supportsOperation(md,packages,approvals.find(op=>op.kind==='set')),false);
  assert.equal(supportsOperation({...md,typeRef:{...md.typeRef,pin:{...pins.markdown,digest:pins.string.digest}}},packages,replace),false);

  let token=owner, last;
  const dialog=node('dialog');
  const panel=cellPanel(dialog,{
    node, action(el,event,fn){el[event]=fn;},
    supported:f=>editorFor(f,releases),shared:f=>releaseFor(f,releases)?.shared,
    status(){},refreshAfterWrite(){panel.close();},
    api:async (url,method='GET',payload)=>{
      assert.ok(url.startsWith(root+'/rows/'),'no definition or package downloads');
      const response=await app.inject({url,method,payload,headers:{authorization:'Bearer '+token}});
      const body=response.json();
      last={status:response.statusCode,body,payload};
      if (last.status>=400) throw requestError(last.status,body);
      return body;
    }
  });
  const find=predicate=>descendants(dialog).find(predicate);
  const control=name=>find(el=>el.name===name);
  const feedback=()=>find(el=>el.role==='status').textContent;
  const submit=()=>find(el=>el.textContent==='Submit').click();
  function fill(values) {
    for (const [name,value] of Object.entries(values)) {
      const box=control(name);
      assert.ok(box,name);
      box.value=value;
      box.oninput();
    }
  }
  async function open(name,kind,values,skipHint=false) {
    const f=structuredClone(fields[name]);
    if (skipHint) delete f.valueSchema['x-pims-length'];
    await panel.show(table,row.id,f);
    const select=find(el=>el.tag==='select');
    assert.ok(select.children.some(option=>option.value===kind));
    select.value=kind;
    select.onchange();
    fill(values);
  }
  const counters=()=>descendants(dialog).filter(el=>el.className==='length-hint' && !el.hidden).map(el=>el.textContent);
  const visible=await request(app,'GET',cell('markdown'),reader);
  assert.equal(visible.valueLength,7);
  assert.equal((await current('tag-set')).valueLength,0);
  assert.equal((await current('duration')).valueLength,undefined);
  await panel.show({...table,access:'read'},row.id,md);
  assert.deepEqual(counters(),['7 / 10 source characters']);
  const unfamiliar=structuredClone(md);
  unfamiliar.valueSchema['x-pims-length'].measurement='unknown-by-this-renderer';
  await panel.show(table,row.id,unfamiliar);
  assert.deepEqual(counters(),['7 / 10 source characters']);
  const replaceTea={kind:'replace',start:2,end:5,text:'coffee'};
  for (const name of ['string','markdown']) {
    await open(name,'replace',{start:'2',end:'5',text:'coffee'},name==='markdown');
    assert.deepEqual(counters(),name==='string'?['7 / 10 characters','After edit · 10 / 10 characters']:[]);
    if (name==='string') {
      fill({text:'coffee!'});
      assert.equal(counters()[1],'After edit · 11 / 10 characters · 1 over');
      fill({text:'coffee'});
    }
    await submit();
    assert.equal(last.status,200,JSON.stringify(last.body));
    assert.equal(last.body.proposedLength,10);
    assert.equal(last.body.submission.proposed.value,'**coffee**');
    const saved=await current(name);
    assert.equal(saved.valueLength,10);
    assert.equal(saved.version,2);
    assert.equal(saved.state.value,'**coffee**');
    assert.deepEqual(saved.proposals[0].submission.request.inputs,[replaceTea]);
    console.log(name,'field pin',JSON.stringify(fields[name].typeRef.pin));
    console.log('Matched',JSON.stringify(replace));
    console.log(name,JSON.stringify(before),'→',JSON.stringify(saved.state.value),'v1 → v2',JSON.stringify(replaceTea));
  }
  await open('markdown','replace',{start:'2',end:'8',text:'👩‍💻'});
  await submit();
  assert.equal(last.body.proposedLength,5);
  assert.equal((await current('markdown')).valueLength,5);
  assert.equal((await current('markdown')).state.value,'**👩‍💻**');
  await open('markdown','delete',{start:'2',end:'3'});
  await submit();
  const removed=await current('markdown');
  assert.equal(removed.state.value,'****');
  assert.equal(removed.valueLength,4);
  console.log('Type counts on Markdown',visible.valueLength,'→ 10 → 5 →',removed.valueLength);
  assert.deepEqual(removed.proposals.find(p=>p.submission.request.baseVersion===3).submission.edits,
    [{kind:'delete',start:2,end:5}]);
  const stable=await snapshot();
  await open('markdown','append',{text:'1234567'},true);
  await submit();
  assert.equal(last.body.error,'type_rejected');
  assert.match(feedback(),/11 characters.*at most 10/);
  assert.equal(control('text').value,'1234567');
  const invalid=await request(app,'POST',cell('markdown')+'/proposals',owner,proposal(4,{kind:'replace',start:0}),400);
  assert.notEqual(invalid.error,'type_rejected');
  for (const [name,value,pattern] of [['tag-set',[' '],/blank/],['duration',{milliseconds:60001},/60000/]]) {
    const error=await request(app,'POST',root+'/rows',owner,{values:{[fields[name].id]:value}},400);
    assert.equal(error.error,'type_rejected');
    assert.match(error.error_description,pattern);
  }
  await panel.show({...table,access:'read'},row.id,md);
  assert.equal(find(el=>el.textContent==='Submit'),undefined);
  await open('markdown','append',{text:'!'});
  token=reader; // access changed after opening the editor
  await submit();
  assert.equal(last.status,403);
  assert.notEqual(last.body.error,'type_rejected');
  assert.match(feedback(),/permission/);
  assert.equal(control('text').value,'!');
  token=owner;
  assert.deepEqual(await snapshot(),stable);
  console.log('Markdown v4 stayed unchanged after an over-limit edit, malformed input and HTTP 403.');

  for (const [name,kind,prop,value,expected,valid] of [
    ['tag-set','TagsChanged','tag','   ','Tag names cannot be blank.','work'],
    ['duration','set','milliseconds','60001','This field allows at most 60000 milliseconds.','60000']
  ]) {
    const prior=await snapshot();
    await open(name,kind,{[prop]:value});
    await submit();
    assert.equal(last.status,400);
    assert.deepEqual(last.body,{error:'type_rejected',error_description:expected});
    assert.equal(feedback(),expected);
    assert.equal(control(prop).value,value);
    assert.deepEqual(await snapshot(),prior);
    console.log(name,JSON.stringify(last.payload.inputs[0]),'→',feedback(),'Draft retained, export unchanged.');
    panel.close();
    await panel.show(table,row.id,fields[name]);
    assert.equal(control(prop).value,value);
    fill({[prop]:valid});
    await submit();
    assert.equal(last.status,200);
    assert.equal(last.body.proposedLength,name==='duration'?undefined:1);
    assert.deepEqual((await current(name)).state.value,name==='duration'?{milliseconds:60000}:['work']);
  }
  // A pending proposal measures its own result. It cannot change the
  // authoritative count of the cell, even on an idempotent retry.
  const pendingField=await request(app,'POST',root+'/fields',owner,{name:'Under review',
    binding:{pin:pins.string,settings:{maxLength:10},approval:'manual',required:false}},201);
  const pendingPath=root+'/rows/'+row.id+'/cells/'+pendingField.id;
  assert.equal((await get(pendingPath)).valueLength,undefined);
  const initialize={proposalId:randomUUID(),revision:1,baseVersion:0,initialize:''};
  const post=()=>request(app,'POST',pendingPath+'/proposals',owner,initialize);
  const pending=await post();
  assert.equal(pending.proposedLength,0);
  assert.equal(pending.decision,null);
  assert.equal((await post()).proposedLength,0);
  assert.equal((await get(pendingPath)).valueLength,undefined);
  assert.ok(!JSON.stringify(await snapshot()).includes('"proposedLength"'));
  const finalHash=await fingerprint();
  assert.equal(finalHash,initialHash);
  console.log('Renderer and configuration after edits',finalHash);
  const committed=await snapshot();
  const again=await start(workspace,'owner',await reopen());
  assert.deepEqual(await request(again.app,'GET','/v1/workspace/export',owner),committed);
  console.log('Renderer assets and reviewed operations unchanged. Workspace history identical after restart.');
});
