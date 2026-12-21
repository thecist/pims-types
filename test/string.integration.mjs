// Opt-in integration exercise against sibling checkouts. No project signing
// identities, release directories, interactive sessions or live grants.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { exercise } from '../dist/test/checks.js';

const host = resolve(process.env.PIMS_TEST_HOST || '../PIMS');
const cli = resolve(process.env.PIMS_TEST_CLI || '../pims-cli');
const load = (root, path) => import(pathToFileURL(join(root, path)).href);
const { createIdentity, signRelease } = await load(cli, 'dist/author/crypto.js');
const { install } = await load(cli, 'dist/installer.js');
const { verifyCandidate, loadTypes } = await load(host, 'host/types/tooling.js');
const { isolatedStore, request, session } = await load(host, 'test/support.js');
const { pack } = createRequire(join(host, 'package.json'))('tar-stream');

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pims-string-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tar = pack();
  const bytes = buffer(tar);
  const metadata = { name: '@fixture/string', type: 'module', exports: './index.js', version: '0.0.0' };
  tar.entry({ name: 'package/package.json' }, JSON.stringify(metadata));
  const staged = resolve('dist/api2/string');
  for (const name of readdirSync(staged)) tar.entry({ name: 'package/' + name }, readFileSync(join(staged, name)));
  tar.finalize();
  const key = () => generateKeyPairSync('ed25519').privateKey;
  const signer = key();
  const { pin, bundle } = signRelease('string', metadata.version, gzipSync(await bytes), createIdentity(signer, key()), signer);
  const file = join(dir, 'pin.json'), destination = join(dir, 'installed');
  writeFileSync(file, JSON.stringify(pin));
  for (const [name, data] of Object.entries(bundle)) writeFileSync(join(dir, name), data);
  const { fingerprint } = await install(destination, [[file, dir]], verifyCandidate);
  const reopen = () => loadTypes(destination, fingerprint);
  const types = await reopen();
  return { pin, types, reopen };
}

test('STRING-01 TYPE-01–04 exact installation and isolated Unicode operations', async t => {
  const { pin, types, reopen } = await fixture(t);
  const run = (op, ...args) => types.run(pin, op, ...args);
  const api = { settingsSchema: types.receipt.packages[0].settingsSchema };
  for (const name of ['describe', 'validate', 'interpret', 'apply', 'diff', 'merge']) {
    api[name] = (...args) => run(name, ...args);
  }
  exercise('string', api);
  const full = '😀'.repeat(65536);
  assert.equal(run('validate', full, {}), true);
  assert.equal(run('validate', full + 'x', {}), false);
  assert.equal(run('apply', full, { kind: 'delete', start: 65535, end: 65536 }), full.slice(2));
  const args = [full, [replace(0, 1, 'A')], [replace(65535, 65536, 'B')], {}];
  const outcome = run('merge', ...args);
  assert.equal(outcome.kind, 'Apply');
  assert.deepEqual((await reopen()).run(pin, 'merge', ...args), outcome);
  const batch = Array.from({ length: 64 }, (_, i) => replace(60000 + i * 2, 60001 + i * 2, 'y'));
  const delayed = run('merge', full, [replace(0, 1, 'x')], batch, {});
  assert.equal(delayed.kind, 'Apply');
  assert.deepEqual(delayed.effectiveEdits, batch);
  const name = replace(0, 3, 'Alex'), middle = replace(1, 2, 'i');
  const auto = { autoResolveConflicts: true };
  function merge(committed, incoming) {
    const plan = run('merge', 'Sam', committed, incoming, auto);
    assert.equal(plan.kind, 'Apply');
    return [...committed, ...plan.effectiveEdits].reduce((v, e) => api.apply(v, e), 'Sam');
  }
  assert.equal(merge([name], [middle]), 'Aiex');
  assert.equal(merge([middle], [name]), 'Alex');
  assert.equal(merge([name, { kind: 'insert', at: 1, text: '-' }, { kind: 'prepend', text: 'Dear ' }],
    [middle]), 'Dear A-iex');
  const gap = { kind: 'insert', at: 1, text: 'X' };
  const cut = { kind: 'delete', start: 0, end: 1 };
  const incoming = [cut, cut, { kind: 'insert', at: 0, text: 'z' }];
  for (const settings of [{}, auto]) {
    const plan = run('merge', 'abc', [gap], incoming, settings);
    assert.equal(plan.kind, 'Apply');
    assert.equal(plan.effectiveEdits.reduce((v, op) => api.apply(v, op), 'aXbc'), 'Xzc');
  }
  assert.equal(outcome.effectiveEdits.reduce((v, e) => api.apply(v, e), 'A' + full.slice(2)), 'A' + full.slice(2, -2) + 'B');
  assert.throws(() => types.run({ ...pin, digest: pin.id }, 'validate', 'x', {}));
});

const replace = (start, end, text) => ({ kind: 'replace', start, end, text });
const append = text => ({ kind: 'append', text });
const proposal = (baseVersion, ...inputs) => ({ proposalId: randomUUID(), revision: 1, baseVersion, inputs });

test('STRING-02–03 REVIEW-02–05/07 ACCESS-01 HISTORY-01–02 approvals, return and complete restore', async t => {
  assert.ok(process.env.PIMS_TEST_DATABASE_URL, 'Provide a disposable PostgreSQL test database.');
  const { pin, types, reopen } = await fixture(t);
  const workspace = randomUUID();
  const start = await isolatedStore(t);
  const { app } = await start(workspace, 'owner', types);
  const owner = await session(app, 'owner'), reader = await session(app, 'reader');
  const table = await request(app, 'POST', '/v1/tables', owner, { name: 'Strings' }, 201);
  const root = '/v1/tables/' + table.id;
  const send = (method, path, body, code = 200, token = owner) =>
    request(app, method, root + path, token, body, code);
  const snapshot = () => request(app, 'GET', '/v1/workspace/export', owner);
  await send('PUT', '/grants', { subject: 'reader', permission: 'read' });
  async function field(name, approval, settings) {
    return (await send('POST', '/fields', { name, binding: { pin, settings, approval, required: false } }, 201)).id;
  }
  const automatic = await field('Auto', 'automatic', { autoResolveConflicts: true });
  const manual = await field('Manual', 'manual', { autoResolveConflicts: true });
  const review = await field('Review', 'automatic', {});
  const limited = await field('Limited', 'automatic', { maxLength: 3, autoResolveConflicts: true });
  const optional = await field('Optional', 'automatic', {});
  const row = await send('POST', '/rows', { values: {
    [automatic]: 'Pay $100', [manual]: 'Pay $100', [review]: 'Pay $100', [limited]: 'ab'
  } }, 201);
  const rowPath = '/rows/' + row.id;
  const path = id => rowPath + '/cells/' + id;
  const get = (id, token) => send('GET', path(id), undefined, 200, token);
  const submit = (id, p, code, token) => send('POST', path(id) + '/proposals', p, code, token);
  const decide = (id, p, headVersion, action, extra, code, token) =>
    send('POST', path(id) + '/decisions', { proposalId: p.proposalId, revision: p.revision,
      headVersion, action, ...extra }, code, token);

  await t.test('absence differs from empty, and a reader cannot propose, approve or see private work', async () => {
    assert.deepEqual((await get(optional)).state, { present: false });
    const init = { proposalId: randomUUID(), revision: 1, baseVersion: 0, initialize: '' };
    await submit(optional, init);
    assert.deepEqual((await get(optional)).state, { present: true, value: '' });
    const pending = proposal(1, append('!'));
    await submit(manual, pending);
    const before = await snapshot();
    await submit(manual, proposal(1, append('?')), 403, reader);
    await decide(manual, pending, 1, 'approve', {}, 403, reader);
    await decide(manual, pending, 1, 'approve', { target: 'new text' }, 400);
    await send('PATCH', rowPath, { values: { [manual]: 'bypass' } }, 400);
    await submit(limited, proposal(1, append('too long')), 400);
    await submit(optional, proposal(1, { kind: 'delete', start: 0, end: 1 }), 400);
    await submit(optional, proposal(1, { ...append('?'), actor: 'owner' }), 400);
    assert.deepEqual((await get(manual, reader)).proposals, []);
    assert.deepEqual(await snapshot(), before);
    await decide(manual, pending, 1, 'withdraw');
  });

  for (const id of [automatic, manual, review]) {
    const mode = id === manual ? 'manual' : id === review ? 'choice' : 'automatic';
    await t.test(mode + ' approval respects both settings and delayed intent', async () => {
      const first = proposal(1, replace(5, 8, '200'), append(' by Friday'));
      const delayed = proposal(1, replace(5, 8, '300'));
      await submit(id, first);
      if (id === manual) await decide(id, first, 1, 'approve');
      const next = await submit(id, delayed);
      if (id === automatic) {
        assert.equal(next.decision.outcome, 'applied');
        assert.deepEqual(await submit(id, delayed), next);
      } else {
        assert.equal((await get(id)).state.value, 'Pay $200 by Friday');
        assert.equal(next.decision, null);
        const before = await snapshot();
        await decide(id, delayed, 1, 'approve', {}, 409);
        if (id === review) {
          assert.equal(next.preview.kind, 'NeedsReview');
          await decide(id, delayed, 2, 'approve', {}, 409);
          await decide(id, delayed, 2, 'choose', { choiceId: 'invalid' }, 400);
        } else {
          assert.equal(next.preview.kind, 'Apply');
        }
        assert.deepEqual(await snapshot(), before);
        if (id === manual) await decide(id, delayed, 2, 'approve');
        else await decide(id, delayed, 2, 'choose', { choiceId: 'incoming' });
      }
      const cell = await get(id);
      assert.equal(cell.version, 3);
      assert.equal(cell.state.value, 'Pay $300 by Friday');
      const receipt = cell.proposals.find(p => p.proposalId === delayed.proposalId);
      assert.equal(receipt.submission.proposed.value, 'Pay $300');
      assert.equal(receipt.submission.request.baseVersion, 1);
      assert.deepEqual(receipt.author, receipt.decision.actor);
      assert.equal(cell.history[2].effectiveEdits.reduce((v, e) =>
        types.run(pin, 'apply', v, e), 'Pay $200 by Friday'), cell.state.value);
    });
  }

  await t.test('an empty Apply closes the proposal and records a new version even when its value is unchanged', async () => {
    await submit(optional, proposal(1, append('a')));
    const edit = replace(0, 1, 'b');
    await submit(optional, proposal(2, edit));
    const duplicate = proposal(2, edit);
    const saved = await submit(optional, duplicate);
    assert.equal(saved.decision.outcome, 'applied');
    const latest = await get(optional);
    assert.equal(latest.version, 4);
    assert.equal(latest.state.value, 'b');
    assert.deepEqual(latest.history.at(-1).effectiveEdits, []);
    const before = await snapshot();
    await submit(optional, { ...duplicate, revision: 2, baseVersion: 4 }, 409);
    assert.deepEqual(await snapshot(), before);
  });

  await t.test('REVIEW-07 a combined limit holds the head, then supports a fresh revision after explicit return', async () => {
    await submit(limited, proposal(1, append('c')));
    const waiting = proposal(1, { kind: 'prepend', text: 'z' });
    const response = await submit(limited, waiting);
    assert.equal(response.preview.kind, 'NeedsReview');
    assert.equal(response.decision, null);
    const before = await snapshot();
    await decide(limited, waiting, 2, 'approve', {}, 409);
    assert.deepEqual(await snapshot(), before);
    await decide(limited, waiting, 2, 'return', { reason: 'Update against the latest text.' });
    const latest = await get(limited);
    assert.equal(latest.state.value, 'abc');
    assert.equal(latest.version, 2);
    assert.equal(latest.history.length, 2);
    const old = latest.proposals.find(p => p.proposalId === waiting.proposalId);
    assert.equal(old.decision.outcome, 'return');
    assert.equal(old.submission.proposed.value, 'zab');
    const revised = { ...waiting, revision: 2, baseVersion: latest.version, inputs: [replace(0, 1, 'z')] };
    await submit(limited, revised);
    assert.equal((await get(limited)).state.value, 'zbc');
  });

  await t.test('replacement preserves receipts, restore preserves history but grants no access', async () => {
    const copy = await snapshot();
    const another = await start(workspace, 'owner', await reopen());
    assert.deepEqual(await request(another.app, 'GET', '/v1/workspace/export', owner), copy);
    const target = await (await isolatedStore(t))(workspace, 'destination', await reopen());
    const dest = await session(target.app, 'destination');
    await request(target.app, 'POST', '/v1/workspace/import', dest, copy, 201);
    assert.deepEqual(await request(target.app, 'GET', '/v1/workspace/export', dest), copy);
    assert.deepEqual((await request(target.app, 'GET', root + '/grants', dest)).grants, []);
  });
});
