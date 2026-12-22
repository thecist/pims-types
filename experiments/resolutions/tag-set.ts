import stable, {type Settings} from '../v2/tag-set.js';
import type {TagSet, TagEdit} from '../../types/tag-set.js';
import type {OrderedType} from '../../contracts/v2/resolutions/contract.js';
import {alternatives, apply, complete, partial} from './offers.js';

const change = (add:string[], remove:string[]):TagEdit => ({kind:'TagsChanged',add,remove});
const replay = (base:TagSet, edits:readonly TagEdit[]) => edits.reduce(stable.apply,base);

// Preserve the exact sequence, including repeated operations. Only the
// temporary validation copy and stored values use canonical membership order.
function interpret(current:TagSet, input:string|TagEdit, settings:Settings) {
  if (typeof input === 'string') {
    return {operations:[stable.interpret(current,input,settings)] as const};
  }
  if (!input || input.kind !== 'TagsChanged' || Object.keys(input).length !== 3 ||
      !Array.isArray(input.add) || !Array.isArray(input.remove)) {
    throw new TypeError('Expected an ordered tag change.');
  }
  const sorted = (items:TagSet) => [...new Set(items)].sort();
  stable.interpret(current,change(sorted(input.add),sorted(input.remove)),settings);
  const operations = [
    ...input.remove.map(t=>change([],[t])),
    ...input.add.map(t=>change([t],[]))
  ];
  // Even an empty diff has a source input.
  return {operations:[operations[0] ?? change([],[]),...operations.slice(1)] as const};
}

const tags: OrderedType<string|TagEdit,TagSet,TagEdit,Settings> = {
  ...stable, interpret,
  merge(base,committed,proposed,settings) {
    if (!Array.isArray(committed) || !Array.isArray(proposed) || !proposed.length ||
        !stable.validate(base,settings)) throw new TypeError('Invalid tag request.');
    const head = replay(base,committed);
    if (!stable.validate(head,settings) || !stable.validate(replay(base,proposed),settings)) {
      throw new TypeError('Invalid tag history.');
    }

    // Track a tag from the author's base. A repeated add keeps its place.
    // A cancelled add loses that place if the author adds the tag again.
    const original = new Set(base);
    const removals = new Set<string>(), additions = new Map<string,number>();
    proposed.forEach((edit,i)=>{
      if (edit.add.length + edit.remove.length > 1) throw new TypeError('Interpret compound inputs before merging.');
      for (const t of edit.remove) {
        if (original.has(t)) removals.add(t);
        else additions.delete(t);
      }
      for (const t of edit.add) {
        if (original.has(t)) removals.delete(t);
        else if (!additions.has(t)) additions.set(t,i);
      }
    });

    const current = new Set(head), accepted:TagEdit[] = [], held:number[] = [];
    for (const tag of removals) {
      if (current.delete(tag)) accepted.push(change([],[tag]));
    }
    for (const [tag,index] of additions) {
      if (current.has(tag)) continue;
      if (settings.maxTags !== undefined && current.size >= settings.maxTags) {
        held.push(index);
      } else {
        current.add(tag);
        accepted.push(change([tag],[]));
      }
    }
    const paused = committed.length > 0 && settings.autoResolveConflicts === false;
    if (!held.length) {
      if (!paused || !accepted.length) return complete(accepted);
      return alternatives('Automatic reconciliation is off.',null,apply(accepted,'Apply the tag changes'));
    }
    const count = held.length;
    const reason = 'Tag limit of ' + settings.maxTags + ' reached. Remove ' + count +
      (count === 1 ? ' tag' : ' tags') + ' or request fewer additions.';
    if (settings.atomic || !accepted.length) {
      return alternatives((settings.atomic ? 'Keep tags together is on. ' : '') + reason,paused ? null : 'return');
    }
    const split = partial('in-order','Apply what fits in submission order',accepted,held,reason);
    if (paused) return alternatives('Automatic reconciliation is off. ' + reason,null,split);
    return {selectedId:split.id,resolutions:[split]};
  }
};
export default tags;
