// Disposable identities only. These signatures never leave this test directory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { bundleFor, host } from './fixture.mjs';

const cli = resolve(process.env.PIMS_TEST_CLI || '../pims-cli');
const load = (root,path) => import(pathToFileURL(join(root,path)).href);
const { compileStandards } = await load(cli,'dist/author/standards.js');
const { install } = await load(cli,'dist/installer.js');
const { inspectStandards, loadTypes, verifyCandidate } = await load(host,'host/types/tooling.js');
const { interpret, present } = await load(host,'host/types/fields.js');
const read = file => JSON.parse(readFileSync(file,'utf8'));
const write = (file,data) => writeFileSync(file,JSON.stringify(data,null,2));
const run = (...args) => JSON.parse(execFileSync(process.execPath,
  [join(cli,'dist/cli.js'),args[0],host,...args.slice(1)], {encoding:'utf8',windowsHide:true,stdio:'pipe'}));
const profiles = { string:'text',duration:'duration','tag-set':'tags' };

test('INPUT-05–07 install, lose the publishing site, move the installation and recover definitions',async t => {
  const root = mkdtempSync(join(tmpdir(),'pims-standard-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const publisher = generateKeyPairSync('ed25519').privateKey;
  const source = mkdtempSync(join(root,'source-'));
  const dir = join(root,'installed');
  const signed = {}, pins = {}, pairs = [];
  for (const [type,ns] of Object.entries(profiles)) {
    const def = compileStandards(read('standards/'+ns+'.json'),publisher);
    signed[type] = def;
    const stage = mkdtempSync(join(source,'type-'));
    const {pin,file} = await bundleFor(stage,type,
      type === 'duration' ? 'pims.resolutions.v2' : 'pims.resolutions.v1',def);
    pins[type] = pin;
    pairs.push([file,stage]);
  }
  const receipt = await install(dir,pairs,verifyCandidate);
  assert.equal(receipt.packages.flatMap(p => p.operations).length,8);
  const move = join(root,'moved');
  renameSync(dir,move);
  rmSync(source,{recursive:true});
  const types = await loadTypes(move,receipt.fingerprint);
  for (const [name, pin] of Object.entries(pins)) {
    assert.deepEqual(types.standards(pin),signed[name]);
    assert.deepEqual(receipt.packages.find(p => p.id === pin.id).standards,signed[name].standards);
  }
  assert.equal(types.run(pins.duration,'interpret',{milliseconds:0},'+15m',{}).milliseconds,900000);
  for (const unit of ['a','👩','e\u0301']) {
    const full = unit.repeat(65536 / [...unit].length);
    const end = 65536 / [...unit].length;
    const edit = types.run(pins.string,'interpret',full,{kind:'delete',start:end-1,end},{});
    assert.equal(types.run(pins.string,'apply',full,edit),full.slice(0,-unit.length));
  }
  const full='e\u0301'.repeat(65536);
  const binding={pin:pins.string,settings:{maxLength:65536}};
  const last={kind:'delete',start:65535,end:65536};
  assert.equal(interpret(types,binding,present(full),{inputs:[last]}).proposed.value,full.slice(0,-2));
  assert.equal(interpret(types,{pin:pins.string,settings:{}},present('abc'),
    {inputs:[{kind:'replace',start:1,end:2,text:'!'}]}).proposed.value,'a!c');
  const pin = join(root,'pin.json'), out = join(root,'export.json');
  write(pin,pins.string);
  const {standardsDigest:hash} = run('standards:export',move,pin,out);
  assert.deepEqual(read(out),signed.string);
  const mirror = join(root,'mirror.json');
  write(mirror,read(out));
  assert.equal(run('standards:verify',mirror,hash).standardsDigest,hash);
  const report=run('standards:check',mirror,hash,move,pin);
  assert.equal(report.operations.length,5);
  assert.deepEqual(report.settings,{});
  const settingsFile=join(root,'suite.json');
  write(settingsFile,{maxLength:200});
  assert.deepEqual(run('standards:check',mirror,hash,move,pin,settingsFile).settings,{maxLength:200});
  write(settingsFile,{minLength:1});
  assert.throws(()=>run('standards:check',mirror,hash,move,pin,settingsFile),/example/);
  const request = join(root,'request.json'), subset = join(root,'lock.json');
  write(request,{standards:['pims.text.replace@1']});
  const subsetHash = run('standards:lock',request,subset,mirror,hash).standardsDigest;
  assert.deepEqual(read(subset).definitions,signed.string.definitions.filter(x =>
    x.record.id === 'pims.text.replace@1'));
  const staged = join(root,'package.json');
  run('standards:embed',subset,subsetHash,'dist/next/string/package.json',staged);
  assert.deepEqual(read(staged).pimsStandards,read(subset));
  const configured=join(root,'configured.json');
  run('standards:embed',mirror,hash,'dist/next/string/package.json',configured,settingsFile);
  assert.deepEqual(read(configured).pimsStandardSettings,{minLength:1});
  assert.deepEqual(read(configured).pimsStandards,signed.string);
  const spoof = compileStandards(read('standards/text.json'),generateKeyPairSync('ed25519').privateKey);
  write(mirror,spoof);
  assert.throws(() => run('standards:verify',mirror,hash),/Unexpected bundle digest/);
  assert.throws(() => run('standards:lock',request,join(root,'bad.json'),mirror,hash),/Unexpected bundle digest/);
  assert.equal(existsSync(join(root,'bad.json')),false);
  assert.deepEqual(types.standards(pins.string),signed.string);

  const lock = join(move,'types.lock.json');
  const original = readFileSync(lock);
  const bad = read('standards/text.json');
  bad.operations[0].cases[0].after = 'incorrect but signed';
  const changed = compileStandards(bad,publisher);
  assert.ok(inspectStandards(changed));
  const badDir = mkdtempSync(join(root,'broken-'));
  const {file} = await bundleFor(badDir,'string','pims.resolutions.v1',changed);
  await assert.rejects(install(move,[[file,badDir]],verifyCandidate),/Input standard failed/);
  assert.deepEqual(readFileSync(lock),original);
  assert.equal(existsSync(lock+'.pending'),false);
  assert.deepEqual((await loadTypes(move,receipt.fingerprint)).receipt,receipt);
});
