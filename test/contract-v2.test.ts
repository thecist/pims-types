import assert from 'node:assert/strict';
import test from 'node:test';
import duration from '../experiments/v2/duration.js';
import tags from '../experiments/v2/tag-set.js';
import {
  apiVersion, dialect, type DataType, type MergeRequest, type MergeResult
} from '../contracts/v2/contract.js';
import {
  checkRequest, checkResult, checkTransition, compileDescription
} from '../contracts/v2/check.js';
import examples from '../contracts/v2/examples.json' with { type: 'json' };

// An independent, test-only type exercises all six draft operations.
interface Limits { maximum?: number }
const counter: DataType<number, number, number, Limits> = {
  settingsSchema: {
    $schema: dialect, type: 'object', additionalProperties: false,
    properties: { maximum: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } }
  },
  describe(settings) {
    if (!settingsOK(settings)) throw new Error('Invalid settings.');
    return { $schema: dialect, type: 'integer', minimum: 0, maximum: settings.maximum ?? Number.MAX_SAFE_INTEGER };
  },
  validate(value, settings) {
    return settingsOK(settings) && typeof value === 'number' && Number.isSafeInteger(value) &&
      value >= 0 && value <= (settings.maximum ?? Number.MAX_SAFE_INTEGER);
  },
  interpret(current, input, settings) {
    assert(this.validate(current, settings) && this.validate(this.apply(current, input), settings));
    return input;
  },
  apply(current, edit) {
    assert(Number.isSafeInteger(edit) && Number.isSafeInteger(current + edit) && current + edit >= 0);
    return current + edit;
  },
  diff(previous, next) { return next - previous; },
  merge(base, committed, proposed, settings) {
    let candidate = base;
    for (const edit of [...committed, ...proposed]) {
      candidate += edit;
      if (candidate < 0 || !Number.isSafeInteger(candidate)) {
        return { kind: 'NeedsReview', reason: 'Outside counter range.' };
      }
    }
    return this.validate(candidate, settings)
      ? { kind: 'Apply', effectiveEdits: proposed }
      : { kind: 'NeedsReview', reason: 'Combined total exceeds the limit.' };
  }
};
const settingsOK = compileDescription(counter.settingsSchema);

test('draft type describes its configured values and keeps settings separate', () => {
  assert.equal(examples.apiVersion, apiVersion);
  const settings = { maximum: 3 };
  const matches = compileDescription(counter.describe(settings));
  assert(settingsOK(settings) && !matches(settings));
  assert(matches(3) && !settingsOK(3));
  assert(!compileDescription(counter.describe({ maximum: 1 }))(3));
  assert(!counter.validate(0, { maximum: -1 }));
  assert.throws(() => counter.describe({ maximum: -1 }));
  assert.throws(() => counter.interpret(3, 1, settings));
  assert.equal(counter.apply(1, counter.diff(1, 3)), 3);
  for (let n = 0; n <= 4; n++) if (counter.validate(n, settings)) assert(matches(n));
});

test('ordered proposals run against the committed head and must fit the active settings', () => {
  for (const maximum of [6, 8]) {
    const settings = { maximum };
    const request = {
      base: 1, committedEdits: [2, 1], proposedEdits: [counter.interpret(1, 1, settings), 2], settings
    } as const;
    const { base, committedEdits, proposedEdits } = request;
    const merge = () => counter.merge(base, committedEdits, proposedEdits, settings);
    const result = merge();
    assert.deepEqual(merge(), result);
    const preview = checkTransition(counter, request, 4, result);
    assert.equal(preview.kind, maximum === 6 ? 'NeedsReview' : 'Apply');
    if (preview.kind === 'Apply') assert.equal(preview.candidate, 7);
  }
});

test('descriptions require a known dialect and valid, locally resolvable constraints', () => {
  for (const schema of [
    {}, { $schema: 'other' }, { $schema: dialect, type: 'array', maxItems: -1 },
    { $schema: dialect, $ref: 'https://example.invalid/schema' },
    { $schema: dialect, $async: true }
  ]) assert.throws(() => compileDescription(schema));
});

test('all configured descriptions agree with the acceptance examples', () => {
  for (const { type, settings, schema, valid, schemaOnly, invalid } of examples.descriptions) {
    const matches = compileDescription(schema);
    // The allow-list is an experimental constraint applied to the original value rules.
    function validate(value: unknown) {
      if (type === 'duration') return duration.validate(value, settings);
      assert.equal(type, 'tag-set');
      const limit = settings.maxTags === undefined ? {} : { maxTags: settings.maxTags };
      const allowed: readonly string[] | null | undefined = settings.allowedTags;
      return tags.validate(value, limit) && Array.isArray(value) &&
        (allowed == null || value.every(tag => allowed.includes(tag)));
    }
    for (const value of valid) assert(matches(value) && validate(value));
    for (const value of schemaOnly) assert(matches(value) && !validate(value));
    for (const value of invalid) assert(!matches(value) && !validate(value));
  }
});

test('both implementations describe configured values and consume ordered histories', () => {
  assert.equal(duration.describe({}).type, 'object');
  assert.equal(tags.describe({}).type, 'array');
  const base = { seconds: 900 };
  const edit = duration.interpret(base, '+15m', {});
  assert.deepEqual(duration.merge(base, [edit], [edit], {}), { kind: 'Apply', effectiveEdits: [edit] });
  assert.equal(tags.validate(['urgent', 'bug'], {}), false);
  assert.deepEqual(tags.apply(['urgent'], tags.interpret(['urgent'], 'bug', {})), ['bug', 'urgent']);
});

test('snapshot diffs lose the explicit request to keep bug', () => {
  const base = ['bug'];
  const keep = tags.interpret(base, 'bug', {});
  const add = tags.interpret(base, 'urgent', {});
  const short = [add], explicit = [keep, add];
  const diff = (edits: typeof short) => tags.diff(base, edits.reduce(tags.apply, base));
  assert.deepEqual(diff(short), diff(explicit));
  const one = examples.merges.find(x => x.id === 'add-urgent')!;
  const two = examples.merges.find(x => x.id === 'keep-bug-add-urgent')!;
  assert.deepEqual(one.request.proposedEdits, short);
  assert.deepEqual(two.request.proposedEdits, explicit);
  assert.deepEqual(one.candidate, two.candidate);
  assert.equal(one.result.kind, 'Apply');
  assert.equal(two.result.kind, 'Partial');
  assert.deepEqual(two.unresolved, [keep]);
});

// Only the four graph operations used in the diagram fixture. No graph merge policy here.
type Graph = { nodes: { id: string; label: string }[]; edges: [string, string][] };
type GraphEdit = { kind: 'Add' | 'Rename'; id: string; label: string } |
  { kind: 'Remove'; id: string } | { kind: 'Connect'; id: string; to: string };
const graph = {
  validate(value: unknown) {
    const { nodes, edges } = value as Graph;
    const ids = new Set(nodes.map(n => n.id));
    return ids.size === nodes.length && edges.every(([a, b]) => ids.has(a) && ids.has(b));
  },
  apply(value: Graph, edit: GraphEdit): Graph {
    const next = structuredClone(value);
    const { id } = edit;
    switch (edit.kind) {
      case 'Add': next.nodes.push({ id, label: edit.label }); break;
      case 'Remove':
        next.nodes = next.nodes.filter(n => n.id !== id);
        next.edges = next.edges.filter(edge => !edge.includes(id));
        break;
      case 'Connect': next.edges.push([id, edit.to]); break;
      case 'Rename': next.nodes.find(n => n.id === id)!.label = edit.label; break;
    }
    assert(graph.validate(next));
    return next;
  }
};

function checkExample<V, E, S extends object>(
  type: Pick<DataType<unknown, V, E, S>, 'apply' | 'validate'>,
  example: typeof examples.merges[number]
) {
  const { head, result } = example;
  const request: unknown = example.request;
  checkRequest(request);
  checkResult(request, result);
  const preview = checkTransition(type, request as MergeRequest<V, E, S>, head as V, result as MergeResult<E>);
  assert.deepEqual(preview.proposed, example.proposed);
  if (preview.kind === 'NeedsReview') {
    assert.deepEqual(preview.choices, example.choiceValues);
    assert(!('candidate' in preview));
  } else {
    assert.deepEqual(preview.candidate, example.candidate);
    assert.deepEqual(preview.unresolved, example.unresolved);
  }
}

for (const example of examples.merges) {
  test('replay example / ' + example.id, () => {
    const original = structuredClone(example);
    switch (example.type) {
      case 'duration': checkExample(duration, example); break;
      case 'tag-set': checkExample(tags, example); break;
      case 'diagram':
        checkExample(graph, example);
        assert.deepEqual(example.result.unresolvedIndices, [0, 1, 3]);
        assert.deepEqual(example.result.effectiveEdits, [example.request.proposedEdits[2]]);
        break;
      default: assert.fail('Unknown example type.');
    }
    assert.deepEqual(example, original);
  });
}

const request = { base: 0, committedEdits: [1], proposedEdits: [1, 1, 1], settings: { maximum: 3 } } as const;
const partial = {
  kind: 'Partial', effectiveEdits: [1], unresolvedIndices: [0, 2], reason: 'Two edits need a decision.'
} as const;
const choice = { id: 'one', label: 'Choose one', effectiveEdits: [1] } as const;
const review = { kind: 'NeedsReview', reason: 'Review required.' } as const;

test('only domain inputs enter merge, with a complete nonempty proposal', () => {
  for (const bad of [
    { ...request, authorId: 'a' }, { ...request, approvalPolicy: {} }, { ...request, reviewer: {} },
    { ...request, proposedEdits: [] }, { ...request, settings: null }, { ...request, committedEdits: 1 },
    { base: 1, left: 2, right: 3, settings: {} }
  ]) assert.throws(() => checkRequest(bad), /request/);
});

test('partial results preserve distinct positions even for identical edits', () => {
  const preview = checkTransition(counter, request, 1, partial);
  assert(preview.kind === 'Partial');
  assert.deepEqual(preview.unresolved, [1, 1]);
  assert.equal(preview.candidate, 2);
  for (const indices of [[], [-1], [1.5], [1, 1], [2, 0], [3], [0, 1, 2]]) {
    assert.throws(() => checkResult(request, { ...partial, unresolvedIndices: indices }));
  }
});

test('ambiguous outcomes and duplicate resolution choices fail', () => {
  for (const bad of [
    { kind: 'Apply', edit: 1 }, { ...partial, effectiveEdits: [] }, { ...partial, approved: true },
    { ...review, effectiveEdits: [] }, { ...review, reason: ' ' }, { ...review, choices: [] },
    { ...review, choices: [choice, { ...choice, label: 'Another outcome' }] }
  ]) assert.throws(() => checkResult(request, bad));
});

test('head mismatch, invalid replay and out-of-bounds resolutions block a preview', () => {
  assert.throws(() => checkTransition(counter, request, 2, partial), /current head/);
  assert.throws(() => checkTransition(counter, { ...request, proposedEdits: [4] }, 1, review), /Proposal/);
  assert.throws(() => checkTransition(counter, request, 1, { kind: 'Apply', effectiveEdits: [3] }), /Candidate/);
  assert.throws(() => checkTransition(counter, request, 1, {
    ...review, choices: [{ ...choice, effectiveEdits: [4] }]
  }), /Choice/);
});
