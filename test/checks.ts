import assert from 'node:assert/strict';
type Name = 'duration' | 'tag-set';

type Machine = {
  settingsSchema: { properties: Record<string, unknown> };
  validate(value: unknown, settings: object): boolean;
  interpret(current: unknown, input: unknown, settings: object): unknown;
  apply(current: unknown, edit: unknown): unknown;
  diff(previous: unknown, next: unknown): unknown;
  merge(base: unknown, left: unknown, right: unknown, settings: object): {
    kind: string; edit?: unknown; left?: unknown; right?: unknown
  };
};

function replay(edit: unknown): unknown {
  return JSON.parse(JSON.stringify(edit));
}

export function exercise(name: Name, machine: Machine) {
  const { validate, interpret, apply, diff, merge, settingsSchema } = machine;
  for (const method of [validate, interpret, apply, diff, merge]) assert.equal(typeof method, 'function');
  assert.ok(settingsSchema.properties.autoResolveConflicts);
  if (name === 'duration') {
    const start = { seconds: 900 };
    const halfHour = { seconds: 1800 };
    assert.ok(settingsSchema.properties.maxSeconds);
    assert.equal(validate(halfHour, { maxSeconds: 1799 }), false);
    assert.equal(validate(halfHour, { maxSeconds: 1800 }), true);
    const add = interpret(start, '+15m', {});
    const twice = interpret(start, '*2', {});
    assert.deepEqual(add, { kind: 'MinutesAdded', minutes: 15 });
    assert.deepEqual(twice, { kind: 'Multiplied', factor: 2 });
    assert.deepEqual(apply(start, replay(add)), halfHour);
    assert.deepEqual(apply(start, replay(twice)), halfHour);
    const snapshot = diff(start, halfHour);
    assert.deepEqual(snapshot, { kind: 'SecondsSet', seconds: 1800 });
    assert.deepEqual(apply(start, replay(snapshot)), halfHour);
    const left = interpret(start, '+5m', {});
    const merged = merge(start, left, add, {});
    assert.equal(merged.kind, 'Apply');
    assert.deepEqual(apply(apply(start, left), replay(merged.edit)), { seconds: 2100 });
    const review = merge(start, twice, add, {});
    assert.equal(review.kind, 'NeedsReview');
    assert.deepEqual([review.left, review.right], [twice, add]);
  } else {
    const start = ['personal'];
    assert.ok(settingsSchema.properties.maxTags);
    assert.equal(validate(start, { maxTags: 0 }), false);
    assert.equal(validate(start, { maxTags: 1 }), true);
    const work = interpret(start, 'work', {});
    const project = interpret(start, 'pims', {});
    assert.deepEqual(apply(start, replay(work)), ['personal', 'work']);
    const merged = merge(start, work, project, {});
    assert.equal(merged.kind, 'Apply');
    assert.deepEqual(apply(apply(start, work), replay(merged.edit)), ['personal', 'pims', 'work']);
    const remove = interpret(start, { kind: 'TagsChanged', remove: ['work'], add: [] }, {});
    assert.equal(merge(start, work, remove, {}).kind, 'NeedsReview');
    assert.deepEqual(apply(start, replay(diff(start, ['study', 'work']))), ['study', 'work']);
  }
}
