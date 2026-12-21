import assert from 'node:assert/strict';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { checkRequest } from '../check.js';
import type { DataType, MergeRequest } from '../contract.js';
import type { MergeResult } from './contract.js';
import schema from './result.schema.json' with {type: 'json'};

const valid = new Ajv2020({strict:true}).compile(schema);

export function checkPlan<E = unknown>(value: unknown, count: number) {
  assert(Number.isSafeInteger(count) && count > 0 && valid(value), 'Malformed resolution list');
  const { resolutions, selectedId } = value as MergeResult<E>;
  const byId = new Map(resolutions.map(r => [r.id,r]));
  assert.equal(byId.size, resolutions.length, 'Duplicate resolution ID');
  for (const r of resolutions) {
    if (r.kind !== 'Partial') continue;
    const indices = r.unresolvedIndices;
    assert(indices.length < count && indices.every((x,i) =>
      x < count && (!i || indices[i-1]! < x)), 'Expected a proper, ordered subset');
  }
  if (selectedId === null) return null;
  const selected = byId.get(selectedId);
  assert(selected, 'Selection was not offered');
  return selected;
}

// Trusted package development only. The host must repeat all checks itself.
export function checkResolutionTransition<V,E,S extends object>(
  type: Pick<DataType<unknown,V,E,S>, 'apply'|'validate'>,
  request: MergeRequest<V,E,S>, expectedHead: V, result: unknown
) {
  checkRequest(request);
  const {base, committedEdits, proposedEdits, settings} = request;
  const selected = checkPlan<E>(result, proposedEdits.length);
  const replay = (start:V, edits:readonly E[]) => {
    const end = edits.reduce((v,e)=>type.apply(v,e),start);
    assert(type.validate(end,settings), 'Invalid replay');
    return end;
  };
  const head = replay(replay(base,[]),committedEdits);
  assert.deepEqual(head,expectedHead);
  const proposed = replay(base,proposedEdits);
  const options = (result as MergeResult<E>).resolutions.map(r => ({
    id:r.id, value:r.kind === 'Return' ? head : replay(head,r.effectiveEdits),
    remaining:r.kind === 'Return' ? proposedEdits :
      r.kind === 'Partial' ? r.unresolvedIndices.map(i=>proposedEdits[i]!) : []
  }));
  return {head,proposed,options,selected};
}
