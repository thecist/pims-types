// Development checks for trusted fixtures and implementations. Never loads a package.
import assert from 'node:assert/strict';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { dialect, type DataType, type MergeRequest, type MergeResult, type Schema } from './contract.js';
import requestSchema from './merge-request.schema.json' with { type: 'json' };
import resultSchema from './merge-result.schema.json' with { type: 'json' };

const ajv = new Ajv2020({ strict: true, addUsedSchema: false, allowUnionTypes: true });
const requestOK = ajv.compile(requestSchema);
const resultOK = ajv.compile(resultSchema);

export function compileDescription(schema: unknown) {
  assert(schema && typeof schema === 'object' && !Array.isArray(schema) &&
    '$schema' in schema && schema.$schema === dialect, 'Expected a Draft 2020-12 schema object.');
  const matches = ajv.compile(schema as Schema);
  assert(!('$async' in matches), 'Descriptions must be synchronous.');
  return (value: unknown) => matches(value) === true;
}

export function checkRequest(request: unknown): asserts request is MergeRequest<unknown, unknown, object> {
  assert(requestOK(request), 'Invalid merge request. ' + ajv.errorsText(requestOK.errors));
}

export function checkResult(request: unknown, result: unknown): asserts result is MergeResult<unknown> {
  checkRequest(request);
  assert(resultOK(result), 'Invalid merge result. ' + ajv.errorsText(resultOK.errors));
  const outcome = result as MergeResult<unknown>;
  if (outcome.kind === 'Partial') {
    const n = request.proposedEdits.length;
    assert(outcome.unresolvedIndices.length < n, 'Partial must resolve at least one proposed edit.');
    let last = -1;
    for (const i of outcome.unresolvedIndices) {
      assert(i > last && i < n, 'Unresolved indices must be increasing and in range.');
      last = i;
    }
  } else if (outcome.kind === 'NeedsReview' && outcome.choices) {
    const ids = outcome.choices.map(choice => choice.id);
    assert.equal(new Set(ids).size, ids.length, 'Choice IDs must be unique.');
  }
}

// The caller supplies an independent head. Only domain arguments enter the type.
// Replay proves validity of the preview. Each type still has to prove dependency safety.
export function checkTransition<V, E, S extends object>(
  type: Pick<DataType<unknown, V, E, S>, 'apply' | 'validate'>,
  request: MergeRequest<V, E, S>,
  expectedHead: V,
  result: MergeResult<E>
) {
  checkResult(request, result);
  const { base, committedEdits, proposedEdits, settings } = request;
  function replay(start: V, edits: readonly E[], label: string): V {
    const value = edits.reduce((current, edit) => type.apply(current, edit), start);
    assert.equal(type.validate(value, settings), true, label + ' is invalid under these settings.');
    return value;
  }
  replay(base, [], 'Base');
  const head = replay(base, committedEdits, 'Head');
  assert.deepEqual(head, expectedHead, 'Committed history does not reproduce the current head.');
  const proposed = replay(base, proposedEdits, 'Proposal');
  if (result.kind === 'NeedsReview') {
    const choices = (result.choices ?? []).map(choice => ({
      id: choice.id, value: replay(head, choice.effectiveEdits, 'Choice')
    }));
    return { kind: result.kind, head, proposed, choices } as const;
  }
  const candidate = replay(head, result.effectiveEdits, 'Candidate');
  const unresolved = result.kind === 'Partial'
    ? result.unresolvedIndices.map(i => proposedEdits[i]!)
    : [];
  return { kind: result.kind, head, proposed, candidate, unresolved } as const;
}
