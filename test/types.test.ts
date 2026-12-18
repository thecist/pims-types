import assert from 'node:assert/strict';
import test from 'node:test';
import duration from '../experiments/v2/duration.js';
import tagSet from '../experiments/v2/tag-set.js';
import { exercise } from './checks.js';

test('duration preserves the difference between adding 15, doubling and setting 30', () => {
  exercise('duration', duration);
  const start = { seconds: 900 };
  assert.deepEqual(duration.interpret(start, '1h 30m', {}), { kind: 'SecondsSet', seconds: 5400 });
  assert.deepEqual(duration.interpret(start, '30m', {}), duration.diff(start, { seconds: 1800 }));
  assert.equal(duration.validate(900, {}), false);
  assert.equal(duration.validate(start, { maxSeconds: -1 }), false);
  assert.equal(duration.validate({ seconds: 1.5 }, {}), false);
  assert.equal(duration.validate({ seconds: 1, minutes: 0 }, {}), false);
  assert.equal(duration.validate(start, { autoResolveConflicts: false }), true);
  assert.throws(() => duration.interpret(start, '+1s', { maxSeconds: 900 }));
  for (const input of ['', ' ', '+', '1.5h', '1m 2h', '-16m', '*-2', '9007199254740992s']) {
    assert.throws(() => duration.interpret(start, input, {}), input);
  }
  assert.throws(() => duration.apply(start, JSON.parse('{"kind":"MinutesAdded","minutes":"15"}')));
});

test('concurrent duration edits keep the proposal when settings or order require review', () => {
  const base = { seconds: 900 };
  const add = duration.interpret(base, '+1m', {});
  const left = duration.interpret(base, '20m', {});
  const right = duration.interpret(base, '30m', {});
  assert.equal(duration.merge(base, [left], [right], {}).kind, 'NeedsReview');
  assert.equal(duration.merge(base, [left], [left], {}).kind, 'Apply');
  assert.equal(duration.merge(base, [add], [add], { maxSeconds: 960 }).kind, 'NeedsReview');
  assert.equal(duration.merge(base, [add], [add], { autoResolveConflicts: false }).kind, 'NeedsReview');
  const subtract = duration.interpret(base, '-10m', {});
  assert.equal(duration.merge(base, [subtract], [subtract], {}).kind, 'NeedsReview');
});

test('serialized sequences and snapshot diffs reproduce independently computed durations', () => {
  const history = [];
  const start = { seconds: 0 };
  let current = start;
  let expected = 0;
  for (let minutes = 1; minutes <= 60; minutes++) {
    const edit = duration.interpret(current, '+' + minutes + 'm', {});
    assert.deepEqual(edit, { kind: 'MinutesAdded', minutes });
    history.push(edit);
    current = duration.apply(current, edit);
    expected += minutes * 60;
    assert.deepEqual(current, { seconds: expected });
    assert.deepEqual(duration.apply(start, duration.diff(start, current)), current);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(history)).reduce(duration.apply, start), current);
});

test('TagSet enforces sorted, duplicate-free strings, bounds, and explicit removals', () => {
  exercise('tag-set', tagSet);
  for (const bad of ['work', [''], [' work'], ['b', 'a'], ['a', 'a'], [1], [null]]) {
    assert.equal(tagSet.validate(bad, {}), false);
  }
  assert.throws(() => tagSet.interpret([], ' ', {}));
  assert.throws(() => tagSet.interpret(['a'], 'b', { maxTags: 1 }));
  assert.throws(() => tagSet.apply([], { kind: 'TagsChanged', add: ['b'], remove: ['b'] }));
  const base = ['home'];
  const left = tagSet.interpret(base, 'work', {});
  const right = tagSet.interpret(base, 'school', {});
  assert.equal(tagSet.merge(base, [left], [right], { maxTags: 2 }).kind, 'NeedsReview');
  assert.equal(tagSet.merge(base, [left], [right], { autoResolveConflicts: false }).kind, 'NeedsReview');
  assert.deepEqual(tagSet.apply(tagSet.apply(base, left), left), ['home', 'work']);
  assert.deepEqual(base, ['home']);
});

test('tag diffs replay across all subsets and disjoint operations commute', () => {
  const tags = ['a', 'b', 'c', 'd'];
  const sets = Array.from({ length: 16 }, (_, mask) => tags.filter((_, index) => mask & (1 << index)));
  for (const before of sets) {
    for (const after of sets) {
      const edit = JSON.parse(JSON.stringify(tagSet.diff(before, after)));
      assert.deepEqual(tagSet.apply(before, edit), after);
    }
    const add = tagSet.interpret(before, 'extra', {});
    const remove = tagSet.interpret(before, { kind: 'TagsChanged', add: [], remove: ['a'] }, {});
    assert.deepEqual(tagSet.apply(tagSet.apply(before, add), remove),
      tagSet.apply(tagSet.apply(before, remove), add));
  }
});
