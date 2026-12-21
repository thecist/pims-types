// Flat, self-contained API 2 modules, sharing the original value semantics.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
}
