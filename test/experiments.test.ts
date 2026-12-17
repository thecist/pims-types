import assert from 'node:assert/strict';
import test from 'node:test';
import duration from '../experiments/v2/duration.js';
import tags from '../experiments/v2/tag-set.js';
import type { DataType, MergeRequest } from '../contracts/v2/contract.js';
import { checkRequest, checkTransition, compileDescription } from '../contracts/v2/check.js';
import examples from '../contracts/v2/examples.json' with { type: 'json' };

for (const [index, example] of examples.descriptions.entries()) {
  test('experimental description ' + index + ' / ' + example.type, () => {
    const type = example.type === 'duration' ? duration : tags;
    const { settings, schema, valid, schemaOnly, invalid } = example;
    assert(compileDescription(type.settingsSchema)(settings));
    const actual = type.describe(settings);
    assert.deepEqual(actual, schema);
    const matches = compileDescription(actual);
    for (const v of valid) assert(matches(v) && type.validate(v, settings));
    for (const v of schemaOnly) assert(matches(v) && !type.validate(v, settings));
    for (const v of invalid) assert(!matches(v) && !type.validate(v, settings));
  });
}

function run<V, E, S extends object>(type: DataType<unknown, V, E, S>, example: typeof examples.merges[number]) {
  const request: unknown = example.request;
  checkRequest(request);
  const input = request as MergeRequest<V, E, S>;
  const { base, committedEdits, proposedEdits, settings } = input;
  const decide = () => type.merge(base, committedEdits, proposedEdits, settings);
  const result = decide();
  assert.deepEqual(result, decide());
  assert.equal(result.kind, example.result.kind);
  const preview = checkTransition(type, input, example.head as V, result);
  assert.deepEqual(preview.proposed, example.proposed);
  assert.deepEqual(type.apply(base, type.diff(base, preview.proposed)), preview.proposed);
  if (preview.kind === 'NeedsReview') assert.deepEqual(preview.choices, example.choiceValues);
  else {
    assert(result.kind !== 'NeedsReview');
    assert.deepEqual(result.effectiveEdits, example.result.effectiveEdits);
    assert.deepEqual(preview.candidate, example.candidate);
    assert.deepEqual(preview.unresolved, example.unresolved);
    if (result.kind === 'Partial') assert.deepEqual(result.unresolvedIndices, example.result.unresolvedIndices);
  }
}

for (const example of examples.merges.filter(e => e.type !== 'diagram')) {
  test('experimental merge / ' + example.id, () => {
    const copy = structuredClone(example);
    if (example.type === 'duration') run(duration, example);
    else run(tags, example);
    assert.deepEqual(example, copy);
  });
}

test('settings, canonical order, empty allowed list and disabled automatic reconciliation', () => {
  for (const bad of [{ maxTags: -1 }, { allowedTags: ['x', 'x'] }, { allowedTags: [' x'] }, { atomic: 1 }]) {
    const settings = bad as Parameters<typeof tags.describe>[0];
    assert(!compileDescription(tags.settingsSchema)(bad));
    assert(!tags.validate([], settings));
    assert.throws(() => tags.describe(settings));
  }
  assert.throws(() => duration.describe({ maxSeconds: 1.5 }));
  assert.throws(() => tags.interpret([], 'bug', { allowedTags: [] }));
  assert.throws(() => tags.interpret([], 'urgent', { allowedTags: ['bug'] }));
  assert.deepEqual(tags.apply([], tags.interpret([], 'bug', { allowedTags: null })), ['bug']);
  const plus = duration.interpret({ seconds: 0 }, '+1m', {});
  assert.equal(duration.merge({ seconds: 0 }, [plus], [plus], { autoResolveConflicts: false }).kind, 'NeedsReview');
  assert.throws(() => duration.merge({ seconds: 0 }, [], [] as never, {}));
  assert.throws(() => tags.merge([], [], [] as never, {}));
});

test('compound tag operations and repeated intent stay together in both directions', () => {
  const add = (tag: string) => tags.interpret([], tag, {});
  const both = { kind: 'TagsChanged' as const, add: ['bug','home'], remove: [] };
  const gone = { kind: 'TagsChanged' as const, add: [], remove: ['bug'] };
  const decide = (atomic: boolean) => tags.merge(['bug'], [gone],
    [add('home'), add('urgent'), both, add('bug')], { atomic });
  const result = decide(false);
  assert(result.kind === 'Partial');
  assert.deepEqual(result.unresolvedIndices, [0, 2, 3]);
  assert.deepEqual(result.effectiveEdits, [add('urgent')]);
  assert.equal(decide(true).kind, 'NeedsReview');
  assert.equal(tags.merge(['bug'], [gone], [both], {}).kind, 'NeedsReview');
});
