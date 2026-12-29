// Produce the flat npm inputs for this release without signing or publishing.
import {readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync} from 'node:fs';
import {mergeFormat, versionedMergeFormat, interpretFormat} from '../dist/contracts/v2/resolutions/contract.js';

const read = path => readFileSync(path, 'utf8');
const {names, scope} = JSON.parse(read('pims-types.json'));
const formats = {
  duration: {pimsMerge: versionedMergeFormat},
  'tag-set': {pimsMerge: mergeFormat, pimsInterpret: interpretFormat},
  string: {pimsMerge: mergeFormat}
};

for (const name of names) {
  if (!Object.hasOwn(formats, name)) throw new Error('Unknown release profile.');
  const dest = 'dist/packages/' + name + '/';
  mkdirSync(dest, {recursive: true});
  const metadata = {name:'@' + scope + '/' + name, version:'3.0.0', type:'module',
    private:true, exports:'./index.js', types:'./index.d.ts', ...formats[name]};
  const files = new Map([['package.json', JSON.stringify(metadata, null, 2) + '\n']]);
  const modules = ['index', 'contract', 'offers'];
  if (name !== 'duration') modules.push('base', 'value', 'value-contract');
  if (name === 'string') modules.push('graphemes', 'unicode-grapheme-data');
  for (const file of modules) {
    files.set(file + '.js', read('dist/resolutions/' + name + '/' + file + '.js'));
    const source = ['base','contract','value','value-contract'].includes(file)
      ? 'api2/' + name + '/' + (file === 'base' ? 'index' : file)
      : 'experiments/resolutions/' + (file === 'index' ? name : file);
    files.set(file + '.d.ts', read('dist/' + source + '.d.ts')
      .replaceAll('../../contracts/v2/resolutions/contract.js', './resolution.js')
      .replaceAll('../../contracts/v2/contract.js', './contract.js')
      .replaceAll('../../types/' + name + '.js', './value.js')
      .replaceAll('../v2/' + name + '.js', './base.js'));
  }
  files.set('resolution.d.ts', read('dist/contracts/v2/resolutions/contract.d.ts')
    .replaceAll('../contract.js','./contract.js'));
  for (const file of readdirSync(dest, {withFileTypes:true})) {
    if (!file.isFile() || !files.has(file.name)) throw new Error('Unexpected entry in ' + dest + file.name);
  }
  for (const [file, content] of files) writeFileSync(dest + file, content);

  // A distinct unsigned fixture, never a replacement for the 3.0.0 package.
  const next = 'dist/next/' + name + '/';
  mkdirSync(next,{recursive:true});
  const extra = {pimsRejections:'pims.rejection.v1'};
  files.set('package.json',JSON.stringify({...metadata,version:'0.0.0',...extra},null,2)+'\n');
  for (const ext of ['.js','.d.ts']) {
    if (name==='string') {
      // Bind every candidate and both branches of the existing range engine
      // to the next validator without modifying the signed release sources.
      files.set('visible'+ext,read('dist/experiments/next/visible'+ext)
        .replaceAll('../../types/string.js','./value.js')
        .replaceAll('../resolutions/','./'));
      files.set('base'+ext,files.get('base'+ext).replaceAll('./value.js','./visible.js'));
      files.set('reconcile'+ext,read('dist/experiments/next/reconcile'+ext)
        .replaceAll('../../types/string.js','./value.js')
        .replaceAll('../resolutions/','./')
        .replaceAll('../v2/string.js','./base.js')
        .replaceAll('../../contracts/v2/resolutions/contract.js','./resolution.js'));
    }
    if (name!=='string') files.set('previous'+ext,files.get('index'+ext));
    files.set('index'+ext,read('dist/experiments/next/'+name+ext)
      .replaceAll('../../contracts/v2/contract.js','./contract.js')
      .replaceAll('../resolutions/'+name+'.js','./previous.js')
      .replaceAll('../resolutions/graphemes.js','./graphemes.js')
      .replaceAll('../v2/'+name+'.js','./base.js')
      .replaceAll('../../types/'+name+'.js','./value.js')
      .replaceAll('../../contracts/v2/resolutions/contract.js','./resolution.js'));
  }
  for (const file of readdirSync(next)) {
    if (files.has(file)) continue;
    // Incremental upgrades can leave two obsolete copies of the 3.0.0
    // entry point. Retire only exact generated copies, never unknown files.
    if (name==='string' && ['previous.js','previous.d.ts'].includes(file) &&
        read(next+file)===read(dest+file.replace('previous','index'))) {
      unlinkSync(next+file);
    } else throw Error('Unexpected next type file '+file);
  }
  for (const [file,content] of files) writeFileSync(next+file,content);
}

// Offline interop example. Keep it out of the published collection and use
// the same private, flat text engine already staged for the String candidate.
const source='dist/next/string/', markdown='dist/next/markdown/';
mkdirSync(markdown,{recursive:true});
const content=new Map();
for (const file of readdirSync(source)) {
  if (file==='package.json') {
    content.set(file,JSON.stringify({...JSON.parse(read(source+file)),name:'@'+scope+'/markdown'},null,2)+'\n');
  } else content.set(file.replace(/^index\./,'string.'),read(source+file));
}
for (const ext of ['.js','.d.ts']) {
  content.set('index'+ext,read('dist/experiments/next/markdown'+ext)
    .replaceAll('../../contracts/v2/contract.js','./contract.js')
    .replaceAll('../../contracts/v2/resolutions/contract.js','./resolution.js')
    .replaceAll('../../types/string.js','./value.js'));
}
for (const file of readdirSync(markdown)) {
  if (!content.has(file)) throw Error('Unexpected Markdown fixture file '+file);
}
for (const [file,value] of content) writeFileSync(markdown+file,value);
