// Opt-in integration exercise against sibling checkouts. No project signing
// identities, release directories, interactive sessions or live grants.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export const host = resolve(process.env.PIMS_TEST_HOST || (existsSync('../pims') ? '../pims' : '../PIMS'));
const cli = resolve(process.env.PIMS_TEST_CLI || '../pims-cli');
const load = (root, path) => import(pathToFileURL(join(root, path)).href);
const { createIdentity, signRelease } = await load(cli, 'dist/author/crypto.js');
const { install } = await load(cli, 'dist/installer.js');
const { verifyCandidate, loadTypes } = await load(host, 'host/types/tooling.js');
export const { isolatedStore, request, session, grantRead, revokeRead } = await load(host, 'test/support.js');
const { pack } = createRequire(join(host, 'package.json'))('tar-stream');

export async function bundleFor(dir, type, format, standards) {
  const tar = pack();
  const bytes = buffer(tar);
  // Milliseconds use a distinct, test-only pin. Never register them as the
  // reviewed seconds editor, even in the disposable integration catalog.
  const version = !standards && format && type==='tag-set' ? '2.0.0' : '0.0.0';
  const metadata = { name: '@fixture/'+type, type: 'module', exports: './index.js', version };
  if (format) metadata.pimsMerge = format;
  if (standards !== undefined) metadata.pimsStandards = standards;
  if (format && type === 'tag-set') metadata.pimsInterpret = 'pims.operations.v1';
  const staged = resolve('dist',standards && type!=='duration' ? 'next' : format ? 'resolutions' : 'api2',type);
  if (standards && type==='string') {
    metadata.pimsRejections=JSON.parse(readFileSync(join(staged,'package.json'))).pimsRejections;
  }
  tar.entry({ name: 'package/package.json' }, JSON.stringify(metadata));
  for (const name of readdirSync(staged)) {
    if (name!=='package.json') tar.entry({ name: 'package/' + name }, readFileSync(join(staged, name)));
  }
  tar.finalize();
  const key = () => generateKeyPairSync('ed25519').privateKey;
  const signer = key();
  const { pin, bundle } = signRelease(type, metadata.version, gzipSync(await bytes), createIdentity(signer, key()), signer);
  const file = join(dir, 'pin.json');
  writeFileSync(file, JSON.stringify(pin));
  for (const [name, data] of Object.entries(bundle)) writeFileSync(join(dir, name), data);
  return {pin,file};
}

export async function fixture(t, names=['string'], format, standards = {}) {
  const root = mkdtempSync(join(tmpdir(),'pims-types-test-'));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const sources = [], pins = {};
  for (const name of names) {
    const dir = mkdtempSync(join(root,'fixture-'));
    const {pin,file} = await bundleFor(dir,name,typeof format==='object'?format[name]:format,standards[name]);
    sources.push([file,dir]);
    pins[name]=pin;
  }
  const destination = join(root,'installed');
  const { fingerprint } = await install(destination, sources, verifyCandidate);
  const reopen = () => loadTypes(destination, fingerprint);
  const types = await reopen();
  return { pin:pins.string, pins, types, reopen };
}
