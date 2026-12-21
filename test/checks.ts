import assert from 'node:assert/strict';
type Name = 'duration' | 'tag-set' | 'string';

type Machine = {
  settingsSchema: Record<string, unknown>;
  describe(settings: object): Record<string, unknown>;
  validate(value: unknown, settings: object): boolean;
  interpret(current: unknown, input: unknown, settings: object): unknown;
  apply(current: unknown, edit: unknown): unknown;
  diff(previous: unknown, next: unknown): unknown;
  merge(base: unknown, committed: readonly unknown[], proposed: readonly [unknown, ...unknown[]], settings: object): {
    kind: string; effectiveEdits?: readonly unknown[]; reason?: string
  };
};

function replay(edit: unknown): unknown {
  return JSON.parse(JSON.stringify(edit));
}

export function exercise(name: Name, machine: Machine) {
  const { validate, interpret, apply, diff, merge, settingsSchema } = machine;
  for (const method of [validate, interpret, apply, diff, merge]) assert.equal(typeof method, 'function');
  const properties = settingsSchema.properties as Record<string, unknown>;
  assert.ok(properties.autoResolveConflicts);
  if (name === 'string') {
    assert.equal(machine.describe({}).type, 'string');
    assert.equal(validate('👩‍💻', { maxLength: 3 }), true);
    assert.equal(validate('👩‍💻', { maxLength: 2 }), false);
    const base = 'A👩‍💻B';
    const left = interpret(base, { kind: 'replace', start: 1, end: 4, text: 'x' }, {});
    const right = interpret(base, { kind: 'replace', start: 1, end: 4, text: 'y' }, {});
    assert.equal(apply(base, replay(left)), 'AxB');
    assert.equal(apply(base, replay(diff(base, 'A👩💻B'))), 'A👩💻B');
    assert.equal(merge(base, [left], [right], {}).kind, 'NeedsReview');
    const result = merge(base, [left], [right], { autoResolveConflicts: true });
    assert.equal(result.kind, 'Apply');
    assert.equal(result.effectiveEdits!.reduce<unknown>((value, edit) => apply(value, edit), 'AxB'), 'AyB');
    return;
  }
  assert.equal(machine.describe({}).type, name === 'duration' ? 'object' : 'array');
  if (name === 'duration') {
    const start = { seconds: 900 };
    const halfHour = { seconds: 1800 };
    assert.ok(properties.maxSeconds);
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
    const merged = merge(start, [left], [add], {});
    assert.equal(merged.kind, 'Apply');
    assert.deepEqual(apply(apply(start, left), replay(merged.effectiveEdits![0])), { seconds: 2100 });
    const review = merge(start, [twice], [add], {});
    assert.equal(review.kind, 'NeedsReview');
    assert.ok(review.reason);
  } else {
    const start = ['personal'];
    assert.ok(properties.maxTags);
    assert.equal(validate(start, { maxTags: 0 }), false);
    assert.equal(validate(start, { maxTags: 1 }), true);
    const work = interpret(start, 'work', {});
    const project = interpret(start, 'pims', {});
    assert.deepEqual(apply(start, replay(work)), ['personal', 'work']);
    const merged = merge(start, [work], [project], {});
    assert.equal(merged.kind, 'Apply');
    assert.deepEqual(apply(apply(start, work), replay(merged.effectiveEdits![0])), ['personal', 'pims', 'work']);
    const remove = interpret(start, { kind: 'TagsChanged', remove: ['work'], add: [] }, {});
    assert.equal(merge(start, [work], [remove], {}).kind, 'NeedsReview');
    assert.deepEqual(apply(start, replay(diff(start, ['study', 'work']))), ['study', 'work']);
  }
}
