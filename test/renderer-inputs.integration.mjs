// No browser, external identity, deployed database or approved key is used here.
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {resolve} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {fixture,host} from './fixture.mjs';
import {vectors} from '../dist/test/grapheme-vectors.js';

const moduleAt=(root,path)=>pathToFileURL(resolve(root,path)).href;
const client=process.env.PIMS_TEST_RENDERERS || '../pims-renderers';
const renderer=path=>moduleAt(client,path);
const {compileStandards}=await import(moduleAt(process.env.PIMS_TEST_CLI || '../pims-cli','dist/author/standards.js'));
const {interpret,present}=await import(moduleAt(host,'host/types/fields.js'));
const {editableReleases,editorFor}=await import(renderer('table/editors.js'));
const {initial,advancedControl}=await import(renderer('table/advanced.js'));
const {changedTags,describeEdit}=await import(renderer('table/values.js'));
const {activeLength}=await import(renderer('common/length.js'));
const {stops}=await import(renderer('common/graphemes.js'));
const {inspectStandards}=await import(moduleAt(host,'host/types/tooling.js'));
const source = name=>JSON.parse(readFileSync('standards/'+name+'.json','utf8'));
const data = code=>'data:text/javascript,'+encodeURIComponent(code);
const element = tag => ({tag,children:[],append(...xs){this.children.push(...xs);},
  replaceChildren(...xs){this.children=xs;},setAttribute(){},focus(){},remove(){}});

test('INPUT-10 STRING-14 TAGSET-04 renderer → signed fixture → interpreter → replay',async t=>{
  const signer=generateKeyPairSync('ed25519').privateKey;
  const bundles={string:compileStandards(source('text'),signer),'tag-set':compileStandards(source('tags'),signer)};
  const {pins,types}=await fixture(t,['string','markdown','tag-set'],'pims.resolutions.v1',
    {...bundles,markdown:bundles.string});
  const reviewed=Object.values(bundles).flatMap(b=>inspectStandards(b).operations);
  const catalog=types.receipt.packages;
  assert.deepEqual(editableReleases(catalog),[]);
  const releases=editableReleases(catalog,[],reviewed);
  assert.equal(releases.length,3);
  const binding=pin=>({pin,settings:{},approval:'manual',required:false});
  const field={name:'Body',id:'body',typeRef:binding(pins.string)};
  assert.equal(editorFor(field,releases),'string');
  assert.equal(editorFor({typeRef:binding(pins['tag-set'])},releases),'tag-set');
  for(const [codes,expected] of vectors)assert.deepEqual(stops(String.fromCodePoint(...codes)),expected);
  let start='A👩‍💻B';
  const gesture={kind:'delete',start:1,end:2};
  const check=inputs=>{
    assert.deepEqual(inputs,[gesture]);
    const result=interpret(types,field.typeRef,present(start),{inputs});
    assert.equal(result.proposed.value,'AB');
    assert.deepEqual(result.edits,[{...gesture,end:4}]);
  };
  const tag={kind:'TagsChanged',remove:['x'],add:['x']};
  const edited=interpret(types,binding(pins['tag-set']),present([]),{inputs:[tag]});
  assert.deepEqual(edited.proposed.value,changedTags([],[tag]));
  assert.deepEqual(edited.inputIndices,[0,0]);
  assert.match(describeEdit('tag-set',tag,true),/^Remove .*Add /);
  const table={id:'notes',name:'Notes',access:'write',fields:[field]};
  const panel=element('section'), sent=[], errors=[];
  let delay;
  const actual=value=>types.measureLength(field.typeRef.pin,value,field.typeRef.settings);
  const api=async (path,method='GET',body)=>{
    if (path==='/v1/types')return {packages:catalog};
    if (path==='/v1/tables')return {tables:[table]};
    if (path==='/v1/tables/notes')return table;
    if (path==='/v1/tables/notes/rows')return {rows:[{id:'row',values:{body:start}}]};
    if (method==='GET')return {version:1,state:present(start),valueLength:actual(start)};
    assert.match(path,/\/proposals$/);
    sent.push(body.inputs);
    // Use the actual host field pathway, including the sandbox, on every save.
    const submission=interpret(types,field.typeRef,present(start),body);
    if (delay) await delay.promise;
    return {decision:null,submission,proposedLength:actual(submission.proposed.value)};
  };
  let expire;
  const globals={onExpiry:fn=>{expire=fn;},fetch:async path=>{
    assert.equal(path,'/operations.json');
    return {ok:true,json:async()=>reviewed};
  },addEventListener(){},localStorage:{length:0,getItem:()=> 'light'},fixtureApi:api,
    document:{documentElement:{dataset:{}},addEventListener(){},querySelector(){return null;},createElement:element,getElementById:()=>panel}};
  for (const [k,v] of Object.entries(globals)) {
    const prior=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{value:v,configurable:true});
    t.after(()=>prior?Object.defineProperty(globalThis,k,prior):Reflect.deleteProperty(globalThis,k));
  }
  // Supply the renderer's operation configuration separately from host discovery.
  const writerUrl=renderer('common/writer.js');
  const hooks=registerHooks({resolve(name,context,next){
    if (context.parentURL===writerUrl) {
      const mocks={
        './client.js':'export const client=fn=>(globalThis.onExpiry(fn),{api:globalThis.fixtureApi,identity:true,setup:()=>globalThis.fixtureApi("/v1/tables")})',
        '/common/editor.js':'throw Error("plain editor")'
      };
      if (mocks[name])return {url:data(mocks[name]),shortCircuit:true};
    }
    return next(name,context);
  }});
  t.after(()=>hooks.deregister());
  const {writer}=await import(writerUrl);
  function backspace(input) {
    input.selectionStart=input.selectionEnd=6;
    input.onbeforeinput({inputType:'deleteContentBackward',data:null});
    input.value='AB';
    input.oninput();
  }
  const m=initial('string',present(start),undefined,true);
  const consoleControl=advancedControl('string','Body',m,field,start,()=>{});
  backspace(consoleControl.element.children[0]);
  check(consoleControl.read());
  for (const pin of [pins.string,pins.markdown]) for (const pages of [true,false]) {
    field.typeRef=binding(pin);
    if (pin===pins.markdown) field.typeRef.settings={characterLimit:3};
    field.valueSchema=types.run(pin,'describe',field.typeRef.settings);
    const app=writer({pages,render(){},changed(){},list(){},notice(msg,bad){if(bad)errors.push(msg);}});
    await app.start();
    if (!pages) await app.open(app.notes[0],false);
    assert.deepEqual(errors,[]);
    assert.equal(app.management(),undefined);
    assert.equal(activeLength(app.active).count,3);
    backspace(panel.children[0]);
    assert.equal(activeLength(app.active).count,2);
    await app.save();
    assert.equal(app.active.measurement.count,2);
    assert.deepEqual(errors,[]);
    assert.equal(sent.length,1);
    check(sent.shift());
  }

  // The type returns 2 for the submitted AB while Pages already shows AB!.
  // An unknown measurement can still show bounds and a matching saved count.
  field.valueSchema['x-pims-length'].measurement='unknown-to-pages';
  delay=Promise.withResolvers();
  const delayed=writer({pages:true,render(){},changed(){},list(){},notice(msg,bad){if(bad)errors.push(msg);}});
  await delayed.start();
  assert.equal(activeLength(delayed.active).count,3);
  const input=panel.children[0];
  backspace(input);
  assert.equal(activeLength(delayed.active).label,'Maximum 3 source characters');
  const saving=delayed.save('auto');
  assert.equal(sent.length,1);
  input.selectionStart=input.selectionEnd=2;
  input.onbeforeinput({inputType:'insertText',data:'!'});
  input.value='AB!';
  input.oninput();
  delay.resolve();
  await saving;
  assert.deepEqual(errors,[]);
  assert.equal(delayed.active.measurement.count,2);
  assert.equal(delayed.active.m.value,'AB!');
  assert.equal(activeLength(delayed.active).label,'Maximum 3 source characters');
  check(sent.shift());
  expire();
  assert.equal(delayed.active.measurement,undefined);
  assert.equal(activeLength(delayed.active).label,'');
  assert.equal(delayed.active.m.value,'AB!');
  errors.length=0;
  delay=undefined;

  start='👩💻';
  field.typeRef={...binding(pins.string),settings:{minLength:2}};
  field.valueSchema=types.run(pins.string,'describe',field.typeRef.settings);
  const join={kind:'insert',at:1,text:'\u200d'};
  const message='This edit would leave 1 character. This field requires at least 2.';
  function typeJoiner(input) {
    input.selectionStart=input.selectionEnd=2;
    input.onbeforeinput({inputType:'insertText',data:'\u200d'});
    input.value='👩‍💻';
    input.oninput();
  }
  const editor=initial('string',present(start),undefined,true);
  const control=advancedControl('string','Body',editor,field,start,()=>{});
  typeJoiner(control.element.children[0]);
  assert.deepEqual(control.read(),[join]);
  assert.throws(()=>interpret(types,field.typeRef,present(start),{inputs:control.read()}),
    e=>e.message===message && e.code==='type_rejected' && e.status===400);
  for(const pages of [true,false]){
    const app=writer({pages,render(){},changed(){},list(){},notice(msg,bad){if(bad)errors.push(msg);}});
    await app.start();
    if (!pages) await app.open(app.notes[0],false);
    typeJoiner(panel.children[0]);
    assert.equal(activeLength(app.active).outside,true);
    assert.equal(activeLength(app.active).count,1);
    await app.save();
    assert.deepEqual(sent.splice(0),[[join]]);
    assert.deepEqual(errors.splice(0),[message]);
    assert.equal(app.active.m.base,start);
    assert.equal(app.active.m.value,'👩‍💻');
    assert.ok(app.active.dirty && !app.active.locked && !app.active.m.pending);
  }
});
