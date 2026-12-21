import stable, {type Settings} from '../v2/tag-set.js';
import type { TagSet, TagEdit } from '../../types/tag-set.js';
import type { Resolution, ResolutionType } from '../../contracts/v2/resolutions/contract.js';
import { alternatives, apply, complete, partial } from './offers.js';

const replay = (base:TagSet, edits:readonly TagEdit[]) => edits.reduce((v,e)=>stable.apply(v,e),base);
const touches = (e:TagEdit) => [...e.add,...e.remove];

// A compound edit links every operation on the same tags, in either direction.
function groups(edits:readonly TagEdit[]) {
  const byTag = new Map<string,number[]>();
  edits.forEach((e,i)=>{
    for (const t of touches(e)) {
      if (!byTag.has(t)) byTag.set(t,[]);
      byTag.get(t)!.push(i);
    }
  });
  const used = new Set<number>(), result:number[][] = [];
  for (let i=0;i<edits.length;i++) {
    if (used.has(i)) continue;
    const group = [i];
    used.add(i);
    for (const j of group) {
      for (const tag of touches(edits[j]!)) {
        for (const k of byTag.get(tag) ?? []) {
          if (!used.has(k)) { used.add(k); group.push(k); }
        }
        byTag.delete(tag);
      }
    }
    result.push(group);
  }
  return result;
}

const tags: ResolutionType<string|TagEdit,TagSet,TagEdit,Settings> = {
  ...stable,
  merge(base,committed,proposed,settings) {
    if (!proposed.length || !stable.validate(base,settings)) throw new TypeError('Invalid tag request.');
    const head = replay(base,committed);
    if (!stable.validate(head,settings) || !stable.validate(replay(base,proposed),settings)) {
      throw new TypeError('Invalid tag history.');
    }
    if (!committed.length) return complete(proposed);
    const paused = settings.autoResolveConflicts === false;
    const added = new Set(committed.flatMap(e=>e.add)), removed = new Set(committed.flatMap(e=>e.remove));
    const independent = groups(proposed).filter(g=>g.every(i=>{
      const e = proposed[i]!;
      return !e.add.some(t=>removed.has(t)) && !e.remove.some(t=>added.has(t));
    }));
    const eligible = new Set(independent.flat());
    const conflict = eligible.size !== proposed.length;
    const fits = (ops:readonly TagEdit[])=>stable.validate(replay(head,ops),settings);
    const allFit = fits(proposed);
    if (!conflict && allFit && !paused) return complete(proposed);
    const reason = paused ? 'Automatic reconciliation is off.' : conflict ?
      'Some of the same tags were added and removed.' : 'The combined tags exceed the field limit.';
    const choices: Resolution<TagEdit>[] = [];
    if (allFit) choices.push(apply(proposed,'Apply all proposed tag changes'));
    const offer = (indices:Set<number>,id:string,label:string) => {
      const edits = proposed.filter((_,i)=>indices.has(i));
      if (!edits.length || edits.length === proposed.length || !fits(edits)) return false;
      const held = proposed.map((_,i)=>i).filter(i=>!indices.has(i));
      choices.push(partial(id,label,edits,held,reason));
      return true;
    };
    if (!settings.atomic && offer(eligible,'independent','Apply independent changes')) {
      return alternatives(reason,paused ? null : 'independent',...choices);
    }
    if (!settings.atomic && !allFit) {
      // Disjoint groups have additive costs. Keep all non-growing groups
      // together, then enumerate the maximal sets of competing groups.
      // The offer helper replays in submission order, regardless of cost.
      const common:number[] = [], competing:{indices:number[];cost:number}[] = [];
      let free = (settings.maxTags ?? head.length) - head.length;
      for (const group of independent) {
        const members = new Set(group);
        const changes = proposed.filter((_,i)=>members.has(i));
        const cost = replay(head,changes).length - head.length;
        if (cost <= 0) { common.push(...group); free -= cost; }
        else competing.push({indices:group,cost});
      }
      // With larger groups first, every subtree that survives pruning has
      // a maximal completion. Either all remaining groups fit and leave
      // too little space for a skipped one, or the next group that cannot
      // fit is itself no larger than any previously skipped group.
      competing.sort((a,b)=>b.cost-a.cost);
      const picks:number[] = [];
      // At most two child visits per level per maximal alternative, including
      // the extra one that triggers the offer cap. Fail closed on exhaustion.
      let visits = 2*32*(competing.length+1);
      function visit(i:number, room:number, remaining:number, skipped:number):boolean {
        if (--visits < 0) return false;
        // Even taking every remaining group would leave room for a skipped
        // one. That subset is already covered by a more complete offer.
        if (room-remaining >= skipped) return true;
        const group = competing[i];
        if (!group) {
          const labels = picks.map(n=>touches(proposed[n]!)[0]).join(', ');
          offer(new Set([...common,...picks]),'group-'+choices.length,
            labels ? 'Apply tag changes for '+labels : 'Apply independent changes');
          return choices.length <= 31; // reserve the last slot for Return
        }
        if (group.cost <= room) {
          picks.push(...group.indices);
          if (!visit(i+1,room-group.cost,remaining-group.cost,skipped)) return false;
          picks.length -= group.indices.length;
        }
        return visit(i+1,room,remaining-group.cost,Math.min(skipped,group.cost));
      }
      if (!visit(0,free,competing.reduce((sum,g)=>sum+g.cost,0),Infinity)) {
        return alternatives('Too many possible tag groups. Revise the proposal.',null);
      }
    }
    return alternatives(reason,paused || choices.length ? null : 'return',...choices);
  }
};
export default tags;
