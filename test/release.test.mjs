import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const expected = {
  duration: {pimsMerge:'pims.resolutions.v2'},
  'tag-set': {pimsMerge:'pims.resolutions.v1', pimsInterpret:'pims.operations.v1'},
  string: {pimsMerge:'pims.resolutions.v1'}
};

for (const [name, markers] of Object.entries(expected)) {
  test('TYPE-01/02/06/07 release contains the reviewed ' + name + ' code and declarations', async () => {
    const path = 'dist/packages/' + name + '/';
    const metadata = JSON.parse(read(path + 'package.json'));
    assert.deepEqual(metadata, {name:'@thecist/' + name, version:'3.0.0', type:'module',
      private:true, exports:'./index.js', types:'./index.d.ts', ...markers});
    const files = readdirSync(path);
    for (const file of files) {
      if (file === 'package.json') continue;
      assert.match(file, /^[\w-]+\.(js|d\.ts)$/);
      if (file.endsWith('.js')) {
        assert.equal(read(path + file), read('dist/resolutions/' + name + '/' + file));
        assert.ok(existsSync(path + file.replace(/\.js$/, '.d.ts')));
      }
      for (const [, dep] of read(path + file).matchAll(/from ['"]([^'"]+)['"]/g)) {
        assert.match(dep, /^\.\/[\w-]+\.js$/);
        assert.ok(files.includes(dep.slice(2).replace(/\.js$/, file.endsWith('.js') ? '.js' : '.d.ts')), dep);
      }
    }
    const { default: machine } = await import('../' + path + 'index.js');
    const base = {duration:{milliseconds:30},'tag-set':[],string:'A'}[name];
    const input = {duration:'+15ms','tag-set':{kind:'TagsChanged',add:['b','a'],remove:[]},
      string:{kind:'append', text:'!'}}[name];
    const edit = machine.interpret(base,input,{});
    const edits = markers.pimsInterpret ? edit.operations : [edit];
    if (markers.pimsInterpret) assert.equal(edits.length,2);
    const plan = machine.merge(base,[],edits,{},...(name==='duration' ? [{baseIsCurrent:true}] : []));
    const selected = plan.resolutions.find(r => r.id === plan.selectedId);
    assert.equal(selected.kind,'Apply');
    const value = selected.effectiveEdits.reduce(machine.apply,base);
    assert.deepEqual(value,{duration:{milliseconds:45},'tag-set':['a','b'],string:'A!'}[name]);
    assert.ok(machine.validate(value,{}));
    assert.deepEqual(machine.apply(base,machine.diff(base,value)), value);
    assert.ok(machine.describe({}).type);
  });
}
