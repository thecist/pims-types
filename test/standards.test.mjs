import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';

const read = path => JSON.parse(readFileSync(path,'utf8'));
const profiles = { string:'text', markdown:'text', duration:'duration', 'tag-set':'tags' };
const validator = new Ajv({strict:true}).addKeyword('x-pims-graphemeLength');
// Each type keeps this configuration for every claim and sequence.
const suiteSettings = {string:Object.freeze({}),markdown:Object.freeze({}),duration:Object.freeze({}),'tag-set':Object.freeze({})};

for (const [name, ns] of Object.entries(profiles)) {
  test('INPUT-01–05 ' + name + ' published input shapes and observable effects', async () => {
    const base = '../dist/next/' + name + '/';
    const machine = (await import(base + 'index.js')).default;
    const pkg = read(new URL(base + 'package.json',import.meta.url));
    assert.equal(Object.hasOwn(pkg,'pimsStandards'),false,'no release claim without signing');
    const source = read('standards/' + ns + '.json');
    assert.deepEqual(source.groups.flatMap(g => g.members).concat(
      source.standards.filter(s => !source.groups.some(g => g.id === s))).sort(),
    source.operations.map(op => op.id).sort());
    const settings=suiteSettings[name];
    for (const op of source.operations) {
      const shape = validator.compile(op.inputSchema);
      if (ns === 'tags') {
        for (const tag of ['', '  ', '  x ']) {
          assert.equal(shape({kind:'TagsChanged',add:[tag],remove:[tag]}),true);
        }
      }
      assert.ok(op.cases.some(c => c.reject) && op.cases.some(c => !c.reject));
      for (const c of op.cases) {
        assert.equal(Object.hasOwn(c,'settings'),false,'the type owns configuration');
        const {before, input} = structuredClone(c);
        const call = () => machine.interpret(before,input,settings);
        assert.equal(machine.validate(before,settings),true);
        if (c.reject) {
          if (pkg.pimsRejections) assert.throws(call,e=>e.kind===pkg.pimsRejections && !!e.message);
          else assert.throws(call);
        }
        else {
          assert.ok(shape(input));
          const edits = pkg.pimsInterpret ? call().operations : [call()];
          if (c.edits) assert.deepEqual(edits,c.edits);
          assert.deepEqual(edits.reduce((value,e) => machine.apply(value,e),before), c.after);
          assert.equal(machine.validate(c.after,settings),true);
        }
        assert.deepEqual({before,input,settings}, {before:c.before,input:c.input,settings:{}});
      }
    }
  });
}

test('INPUT-08 configured examples exercise the type independently of the portable operation',async () => {
  for (const {operation,before,input,settings,after,reject,message} of read('test/configured-inputs.json')) {
    const ns = operation.split('.')[1];
    const name = Object.keys(profiles).find(key=>profiles[key]===ns);
    const base = '../dist/next/'+name+'/';
    const machine = (await import(base+'index.js')).default;
    const op = read('standards/'+ns+'.json').operations.find(o=>o.id===operation);
    assert.equal(validator.compile(op.inputSchema)(input),true,operation);
    const shape = validator.compile(machine.describe(settings));
    assert.ok(shape(before));
    assert.ok(machine.validate(before,settings));
    const call=()=>machine.interpret(before,input,settings);
    if (message) assert.throws(call,e=>e.kind==='pims.rejection.v1' && e.message===message);
    else if (reject) assert.throws(call);
    else {
      const edit=call();
      assert.deepEqual((edit.operations??[edit]).reduce(machine.apply,before),after);
      assert.ok(shape(after) && machine.validate(after,settings));
    }
  }
});

test('INPUT-02 text group sequences use each intermediate value and preserve the base on rejection',async () => {
  const {default:machine} = await import('../dist/next/string/index.js');
  const settings=suiteSettings.string;
  for (const sequence of read('standards/text-sequences.json')) {
    assert.equal(Object.hasOwn(sequence,'settings'),false);
    const {before,inputs,expected}=sequence;
    let value = before;
    const call = () => {
      const edits = [];
      const next = inputs.reduce((draft,input) => {
        const edit = machine.interpret(draft,input,settings);
        edits.push(edit);
        return machine.apply(draft,edit);
      },before);
      value = next;
      return edits;
    };
    if (expected.accepted) call();
    else assert.throws(call,e=>e.kind==='pims.rejection.v1');
    assert.equal(value,expected.accepted ? expected.value : before);
  }
});
