import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { checkTransition, compileDescription } from '../contracts/v2/check.js';
import type { NonEmpty } from '../contracts/v2/contract.js';
// Compatibility coverage for the original unmarked API 2 experiment.
// Current selection and field-unit rules live in redesign.test.ts.
import string from '../experiments/v2/string.js';
import type { Edit, Settings } from '../types/string.js';
import { exercise } from './checks.js';

const insert = (at: number, text: string): Edit => ({ kind: 'insert', at, text });
const append = (text: string): Edit => ({ kind: 'append', text });
const prepend = (text: string): Edit => ({ kind: 'prepend', text });
const del = (start: number, end: number): Edit => ({ kind: 'delete', start, end });
const replace = (start: number, end: number, text: string): Edit => ({ kind: 'replace', start, end, text });
const auto = { autoResolveConflicts: true };
const replay = (value: string, edits: readonly Edit[]) => edits.reduce((v, e) => string.apply(v, e), value);

function run(base: string, committedEdits: Edit[], proposedEdits: [Edit, ...Edit[]], settings: Settings = {}) {
  const request = { base, committedEdits, proposedEdits, settings };
  const before = structuredClone(request);
  const result = string.merge(base, committedEdits, proposedEdits, settings);
  assert.deepEqual(request, before);
  assert.deepEqual(result, string.merge(base, committedEdits, proposedEdits, settings));
  const checked = checkTransition(string, request, replay(base, committedEdits), result);
  return { result, checked };
}

function merged(base: string, committed: Edit[], proposed: [Edit, ...Edit[]], settings: Settings = {}) {
  const { result, checked } = run(base, committed, proposed, settings);
  assert.equal(result.kind, 'Apply');
  assert.equal(checked.kind, 'Apply');
  assert.equal(replay(checked.head, JSON.parse(JSON.stringify(result.effectiveEdits))), checked.candidate);
  return checked.candidate;
}

test('STRING-01 TYPE-01 staged String exposes all six operations without a release identity', async () => {
  const staged = await import(pathToFileURL(resolve('dist/api2/string/index.js')).href);
  exercise('string', staged.default);
  assert.deepEqual(staged.default.settingsSchema, string.settingsSchema);
});

test('STRING-01 FIELD-01 TYPE-04 configured schemas and validation count Unicode code points', () => {
  const settingsOK = compileDescription(string.settingsSchema);
  const sample = ' 👩‍💻 e\u0301\n\t**x** <b>&#x1F469;</b>\r\n';
  assert.equal(string.apply('', string.interpret('', append(sample), {})), sample);
  for (const config of [{}, { maxLength: 0 }, { minLength: 1, maxLength: 3 }, { allowNewlines: false }]) {
    assert.ok(settingsOK(config));
    const valid = compileDescription(string.describe(config));
    for (const value of [sample, null, 1, false, {}, [], '', ' ', 'a', '😀', '👩💻', '👩‍💻', 'e\u0301',
      '👨‍👩‍👧‍👦', 'x\n', '\r', '\u0085', '\u2028', '\u2029', '\ud800', '\udc00']) {
      assert.equal(valid(value), string.validate(value, config), JSON.stringify([config, value]));
    }
  }
  assert.equal(string.validate('', {}), true);
  assert.equal(string.validate(null, {}), false);
  assert.equal(string.validate('👩‍💻', { maxLength: 2 }), false);
  assert.equal(string.validate('👩💻', { maxLength: 2 }), true);
  assert.equal(string.validate('e\u0301', { maxLength: 1 }), false);
  assert.equal(string.validate('é', { maxLength: 1 }), true);
  assert.equal(string.validate('\ud800', {}), false);
  for (const separator of ['\r', '\n', '\u0085', '\u2028', '\u2029']) {
    assert.equal(string.validate('x' + separator, { allowNewlines: false }), false);
  }
  const limit = '😀'.repeat(65536);
  assert.equal(limit.length, 131072);
  assert.equal(string.validate(limit, {}), true);
  assert.equal(string.validate(limit + 'x', {}), false);
  assert.equal(string.apply(limit, del(65535, 65536)), limit.slice(0, -2));
  assert.equal(merged(limit, [replace(0, 1, 'A')], [replace(65535, 65536, 'B')]),
    'A' + limit.slice(2, -2) + 'B');
});

test('STRING-01 TYPE-04 invalid settings, inputs and impossible histories fail before a write', () => {
  const settingsOK = compileDescription(string.settingsSchema);
  for (const config of [null, [], { extra: true }, { allowNewlines: 0 }, { autoResolveConflicts: 'true' },
    { minLength: -1 }, { maxLength: 1.5 }, { maxLength: 65537 }]) {
    assert.equal(settingsOK(config), false);
    assert.throws(() => string.describe(config as Settings));
    assert.equal(string.validate('ok', config as Settings), false);
  }
  assert.throws(() => string.describe({ minLength: 2, maxLength: 1 }));
  assert.equal(string.validate('ok', { minLength: 2, maxLength: 1 }), false);
  for (const edit of [null, 'hello', [], {}, { kind: 'toString' }, { kind: 'bold' }, del(0, 0), del(0, 3),
    del(1, 0), insert(0.5, 'a'), insert(-1, 'X'), insert(3, ''), append('\ud800'),
    { kind: 'append', text: 1 }, { ...del(0, 1), text: 'x' }, { ...append('x'), actor: 'owner' },
    replace(2, 2, 'x'), { kind: 'replace', start: 0, end: 1 }]) {
    assert.throws(() => string.interpret('😀b', edit as Edit, {}));
    assert.throws(() => string.apply('😀b', edit as Edit));
  }
  assert.throws(() => string.interpret('x', append('\n'), { allowNewlines: false }));
  assert.throws(() => string.interpret('x', del(0, 1), { minLength: 1 }));
  assert.throws(() => string.merge('x', [], [] as unknown as NonEmpty<Edit>, {}));
  assert.throws(() => string.merge('x', [del(1, 3)], [append('y')], {}));
  assert.throws(() => string.merge('x', [], [append('y')], { maxLength: 1 }));
  assert.throws(() => string.merge('x', [append('y')], [append('z')], { maxLength: 1 }));
});

test('STRING-01 HISTORY-02 exact ranges, literal markup and snapshot replay never normalize text', () => {
  assert.equal(string.apply('A👩‍💻B', del(1, 4)), 'AB');
  assert.equal(string.apply('A👩‍💻B', del(2, 3)), 'A👩💻B');
  assert.equal(string.apply('e\u0301', del(1, 2)), 'e');
  assert.equal(replay('A👩💻', [insert(2, '\u200d'), replace(0, 1, 'é'), append('!')]), 'é👩‍💻!');
  const values = ['', ' ', 'a', 'a😀', 'a😁', 'b😀', '😀a', '👩‍💻', 'e\u0301', 'é', '\t\n', '**bold**', '&lt;b&gt;'];
  for (const from of values) for (const to of values) {
    assert.equal(string.apply(from, JSON.parse(JSON.stringify(string.diff(from, to)))), to);
  }
  assert.deepEqual(string.diff('A👩‍💻B', 'A👩💻B'), del(2, 3));
});

test('STRING-01 REVIEW-02 positional, append and prepend intent survives identical snapshots', () => {
  const base = 'Hello';
  const fixed = string.interpret(base, insert(5, '!'), {});
  const end = string.interpret(base, append('!'), {});
  assert.notDeepEqual(fixed, end);
  assert.equal(string.apply(base, fixed), string.apply(base, end));
  assert.equal(merged(base, [append(' world')], [fixed]), 'Hello! world');
  assert.equal(merged(base, [append(' world')], [end]), 'Hello world!');
  assert.equal(merged(base, [prepend('Oh ')], [insert(0, '!')]), 'Oh !Hello');
  assert.equal(merged(base, [prepend('Oh ')], [prepend('!')]), '!Oh Hello');
  assert.equal(merged('ab', [insert(1, 'X')], [insert(1, 'Y')]), 'aXYb');
  assert.equal(merged('ab', [insert(1, 'X')], [insert(1, 'X')]), 'aXXb');
  assert.equal(merged('a', [prepend('Y')], [prepend('X'), insert(0, 'A')]), 'AXYa');
  assert.equal(merged('a', [append('Y')], [append('X'), insert(2, 'A')]), 'aYXA');
  const proposal: [Edit, Edit] = [append('!'), append('!')];
  assert.deepEqual(run(base, [], proposal).result, { kind: 'Apply', effectiveEdits: proposal });
});

test('STRING-01 REVIEW-02 operations address each pre-state, including previous additions and repeated characters', () => {
  assert.equal(merged('aaaa', [del(0, 1)], [replace(3, 4, 'Z')]), 'aaZ');
  assert.equal(merged('abc', [insert(1, '12'), replace(2, 3, 'x')], [replace(2, 3, 'C')]), 'a1xbC');
  assert.equal(merged('a', [replace(0, 1, 'A')], [prepend('XYZ'), append('!'), insert(2, '🐈')]), 'XY🐈ZA!');
  assert.equal(merged('abcdef', [append('!')], [replace(0, 1, 'lmn'), del(5, 6), replace(5, 6, 'x'),
    replace(4, 5, '👩‍💻'), del(1, 6)]), 'l💻xf!');
  assert.equal(merged('Hello world', [append('!')], [insert(6, 'nice '), replace(6, 10, 'big')]), 'Hello big world!');
  assert.equal(merged('abcde', [insert(1, 'Z'), del(1, 2)], [replace(0, 1, 'A')]), 'Abcde');
  assert.equal(merged('abcdef', [del(1, 4)], [del(2, 5)]), 'af');
  assert.equal(merged('abcdef', [replace(1, 3, 'Q')], [replace(3, 5, 'R')]), 'aQRf');
  assert.equal(merged('abc', [replace(1, 2, 'X')], [replace(1, 2, 'X')]), 'aXc');
  assert.equal(merged('abc', [prepend('!'), append('?')], [del(0, 3)]), '!?');
});

test('STRING-02 REVIEW-03 manual conflict choices and aggressive selection preserve both independent edits', () => {
  const base = 'Pay Alex $100';
  const left = [replace(10, 13, '200'), append(' by Friday')];
  const right: [Edit, Edit] = [replace(10, 13, '300'), prepend('Please ')];
  const { checked } = run(base, left, right);
  assert.equal(checked.kind, 'NeedsReview');
  assert.deepEqual(checked.choices.map(c => c.value).sort(), [
    'Please Pay Alex $200 by Friday', 'Please Pay Alex $300 by Friday'
  ]);
  assert.equal(merged(base, left, right, auto), 'Please Pay Alex $300 by Friday');
  assert.equal(merged(base, [...left, prepend('Now ')], [replace(10, 13, '300')], auto),
    'Now Pay Alex $300 by Friday');
  assert.equal(merged('abcde', [replace(1, 3, 'XY')], [replace(2, 4, 'QZ')], auto), 'aXQZe');
  assert.equal(merged('Sam', [replace(0, 3, 'Alex')], [replace(1, 2, 'i')], auto), 'Aiex');
  assert.equal(merged('Pay Sam!', [replace(4, 7, 'Alex'), prepend('Now ')], [replace(5, 6, 'i')], auto), 'Now Pay Aiex!');
  assert.equal(merged('Sam', [replace(0, 3, 'Alex')], [replace(2, 3, 'i')], auto), 'Alix');
  assert.equal(merged('Sam', [replace(0, 3, 'Alex')], [replace(0, 3, 'Pat')], auto), 'Pat');
  assert.equal(merged('Sam', [replace(0, 3, 'Alex')], [insert(1, 'i')], auto), 'Ailex');
  assert.equal(merged('Sam', [replace(0, 3, 'Alex')], [del(1, 2)], auto), 'Aex');
  assert.equal(merged('Sam', [replace(0, 3, 'Alex')], [replace(0, 1, '😀'), replace(2, 3, 'i')], auto), '😀lix');
  assert.equal(merged('Sam', [replace(1, 2, 'i')], [replace(0, 3, 'Alex')], auto), 'Alex');
  assert.equal(merged('abcdef', [del(1, 4)], [replace(2, 3, 'Z')], auto), 'aZef');
  assert.equal(merged('abcd', [replace(1, 3, 'X')], [del(1, 3)], auto), 'ad');
  assert.equal(merged('abcde', [insert(2, 'X')], [del(1, 4)], auto), 'ae');
  assert.equal(merged('abcde', [del(1, 4)], [insert(2, 'X')], auto), 'aXe');
  assert.equal(run('abcde', [del(1, 4)], [insert(2, 'X')]).result.kind, 'NeedsReview');
});

test('STRING-03 STRING-04 transform ordered edits through each committed operation using its own positions', () => {
  const changeA = replace(1, 2, 'i');
  const name = replace(0, 3, 'Alex');
  const moved = [name, insert(1, '-'), prepend('Dear '), append('!')];
  assert.equal(merged('Sam', moved, [changeA], auto), 'Dear A-iex!');
  assert.deepEqual(run('Sam', moved, [changeA], auto).result, { kind: 'Apply', effectiveEdits: [replace(7, 8, 'i')] });
  assert.equal(merged('Sam', [changeA], [name], auto), 'Alex');
  const word = replace(0, 3, 'Christopher');
  assert.equal(merged('Tom', [word], [replace(1, 2, 'i')], auto), 'Ciristopher');
  assert.equal(merged('Tom', [word], [replace(0, 3, 'Ben')], auto), 'Ben');
  assert.equal(merged('Tom', [word, insert(0, '👋 ')], [replace(0, 3, 'Ben')], auto), '👋 Ben');
  assert.equal(merged('Tom!', [replace(0, 3, 'T')], [replace(2, 3, 'i')], auto), 'Ti!');
  assert.equal(merged('A😀B', [insert(0, '👩‍💻')], [del(1, 2)]), '👩‍💻AB');
  assert.equal(merged('abcdef', [del(1, 4)], [replace(4, 5, 'E')]), 'aEf');
});

test('STRING-03 STRING-04 a positional insertion after adjacent deletes keeps the gap between them', () => {
  const gap: [Edit] = [insert(1, 'X')];
  const changes: [Edit, Edit, Edit] = [del(0, 1), del(0, 1), insert(0, 'z')];
  for (const settings of [{}, auto]) {
    assert.equal(merged('abc', gap, [changes[0], changes[1]], settings), 'Xc');
    assert.equal(merged('abc', gap, changes, settings), 'Xzc');
    assert.equal(merged('abc', changes, gap, settings), 'zXc');
  }
});

test('STRING-04 delayed delete followed by insert remains two operations for the next proposal', () => {
  const earlier = [append('!')];
  const first = run('Sam', earlier, [del(0, 3), insert(0, 'Alex')]).result;
  assert.equal(first.kind, 'Apply');
  assert.deepEqual(first.effectiveEdits, [del(0, 3), insert(0, 'Alex')]);
  const next = [replace(1, 2, 'i')] as [Edit];
  assert.equal(merged('Sam', [...earlier, ...first.effectiveEdits], next, auto), 'Alexi!');
  assert.equal(merged('Sam', [...earlier, replace(0, 3, 'Alex')], next, auto), 'Aiex!');
});

test('STRING-03 independent sequences preserve both sides in either commit order', () => {
  let seed = 42;
  function pick(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(n * seed / 2 ** 32);
  }
  const half = 'a😀a';
  function branch(offset: number) {
    const chars = [...half];
    const edits: Edit[] = [];
    for (let i = 0; i < 6; i++) {
      const start = pick(chars.length + 1);
      const count = pick(chars.length - start + 1);
      const text = ['👩‍💻', 'a', 'e\u0301', count ? '' : 'x'][pick(4)]!;
      const at = start + offset;
      edits.push(!count ? insert(at, text) : text ? replace(at, at + count, text) : del(at, at + count));
      chars.splice(start, count, ...text);
    }
    return { edits: edits as [Edit, ...Edit[]], text: chars.join('') };
  }
  const base = half + '|' + half;
  for (let i = 0; i < 200; i++) {
    const left = branch(0), right = branch([...half].length + 1);
    const expected = left.text + '|' + right.text;
    assert.equal(merged(base, left.edits, right.edits), expected);
    assert.equal(merged(base, right.edits, left.edits), expected);
  }
});

test('STRING-02 REVIEW-07 FIELD-01 combined limits never truncate, discard a proposal as a no-op or bypass review', () => {
  for (const autoResolveConflicts of [true, false]) {
    for (const [base, left, right, config] of [
      ['ab', append('😀'), prepend('c'), { maxLength: 3 }],
      ['abcd', del(0, 2), del(2, 4), { minLength: 1 }]
    ] as const) {
      const { result, checked } = run(base, [left], [right], { ...config, autoResolveConflicts });
      assert.equal(result.kind, 'NeedsReview');
      assert.match(result.reason, /length/i);
      assert.equal(checked.head, string.apply(base, left));
      assert.equal(checked.proposed, string.apply(base, right));
    }
  }
});
