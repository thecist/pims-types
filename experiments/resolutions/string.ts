import stable from '../v2/string.js';
import {lengthOf, type Edit, type Settings} from '../../types/string.js';
import type {NonEmpty} from '../../contracts/v2/contract.js';
import type {Resolution, ResolutionType} from '../../contracts/v2/resolutions/contract.js';
import {alternatives, apply, complete, partial} from './offers.js';

// Only a trailing boundary operation can be removed here. Earlier, disjoint
// fixed-width edits leave all of its positions and dependencies unchanged.
// Keep a paste whole, and never use a snapshot diff to construct a remainder.
function prefix(base:string, log:readonly Edit[], edits:NonEmpty<Edit>, settings:Settings,
                reason:string): Resolution<Edit>|undefined {
  if (edits.length < 2) return;
  const last = edits.at(-1)!;
  if (last.kind !== 'append' && last.kind !== 'prepend') return;
  const early = edits.slice(0,-1);
  const ranges: {start:number;end:number}[] = [];
  for (const e of early) {
    if (e.kind !== 'replace' || lengthOf(e.text) !== e.end-e.start ||
        ranges.some(r=>r.start<e.end && e.start<r.end)) return;
    ranges.push(e);
  }
  const safe = stable.merge(base,log,[early[0]!,...early.slice(1)],{...settings,autoResolveConflicts:false});
  if (safe.kind !== 'Apply' || !safe.effectiveEdits.length) return;
  return partial('independent','Apply the independent text edits',safe.effectiveEdits,[early.length],reason);
}

const string: ResolutionType<Edit,string,Edit,Settings> = {
  ...stable,
  merge(base,log,edits,settings) {
    if (!stable.validate(base,settings)) throw new TypeError('Invalid string request.');
    // Ask the range reconciler for explicit conflict candidates in both
    // modes. Selection is independent of the field's approval policy.
    const result = stable.merge(base,log,edits,{...settings,autoResolveConflicts:false});
    if (result.kind === 'Apply') return complete(result.effectiveEdits);
    if (result.kind !== 'NeedsReview') throw new TypeError('Unexpected range result.');
    const incoming = result.choices?.find(o=>o.id==='incoming');
    if (incoming) {
      const options = [apply(incoming.effectiveEdits,'Use incoming text in the conflict')];
      // A reviewer can retain a disputed range while accepting a separate
      // append or prepend. Return the entire original replacement for revision.
      const [first, last] = edits;
      if (edits.length === 2 && first.kind === 'replace' && lengthOf(first.text) === first.end-first.start &&
          (last?.kind === 'append' || last?.kind === 'prepend')) {
        const safe = stable.merge(base,log,[last],{...settings,autoResolveConflicts:false});
        if (safe.kind === 'Apply' && safe.effectiveEdits.length) {
          options.push(partial('boundary','Keep the current range and apply the independent text',
            safe.effectiveEdits,[0],result.reason));
        }
      }
      return alternatives(result.reason,settings.autoResolveConflicts ? 'apply' : null,
        ...options);
    }
    const reason = 'The combined text violates the length limits.';
    const split = prefix(base,log,edits,settings,reason);
    return alternatives(reason,settings.autoResolveConflicts ? split?.id ?? 'return' : null,
      ...(split ? [split] : []));
  }
};
export default string;
