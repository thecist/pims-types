// Flat, self-contained API 2 modules, sharing the original value semantics.
import { mkdirSync, readFileSync, unlinkSync, existsSync, writeFileSync } from 'node:fs';
for (const name of ['duration', 'tag-set', 'string']) {
  const dest = 'dist/api2/' + name;
  mkdirSync(dest, { recursive: true });
  for (const ext of ['.js', '.d.ts']) {
    for (const [source, output] of [
      ['experiments/v2/' + name, 'index'], ['contracts/v2/contract', 'contract'],
      ['types/' + name, 'value'], ['types/contract', 'value-contract']
    ]) {
      const file = readFileSync('dist/' + source + ext, 'utf8');
      const local = source.startsWith('types/')
        ? file.replaceAll('./contract.js', './value-contract.js')
        : file.replaceAll('../../types/' + name + '.js', './value.js')
          .replaceAll('../../contracts/v2/contract.js', './contract.js');
      writeFileSync(dest + '/' + output + ext, local);
    }
  }
  // Separate fixture entry points leave the release build byte-for-byte intact.
  const draft = 'dist/resolutions/' + name;
  mkdirSync(draft, { recursive:true });
  for (const file of ['index', 'contract', 'value', 'value-contract']) {
    const target = file === 'index' ? 'base' : file;
    // Do not ship a second, seconds-based implementation in the new draft.
    if (name === 'duration' && file !== 'contract') {
      const legacy = draft + '/' + target + '.js';
      if (existsSync(legacy)) unlinkSync(legacy);
      continue;
    }
    writeFileSync(draft + '/' + target + '.js',readFileSync(dest + '/' + file + '.js'));
  }
  const extra = name === 'string' ? ['graphemes','unicode-grapheme-data'] : [];
  for (const file of [name,'offers',...extra]) {
    const source = readFileSync('dist/experiments/resolutions/' + file + '.js','utf8');
    const output = file === name ? 'index' : file;
    writeFileSync(draft + '/' + output + '.js',source
      .replaceAll('../../contracts/v2/contract.js','./contract.js')
      .replaceAll('../v2/' + name + '.js','./base.js')
      .replaceAll('../../types/' + name + '.js','./value.js'));
  }
}
