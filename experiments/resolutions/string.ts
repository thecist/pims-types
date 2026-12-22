import stable from '../v2/string.js';
import {lengthOf, properties, validSettings, type Edit, type Settings as Limits} from '../../types/string.js';
import type {NonEmpty} from '../../contracts/v2/contract.js';
import type {Resolution, ResolutionType} from '../../contracts/v2/resolutions/contract.js';
import {alternatives, apply, complete, partial} from './offers.js';
import {intact} from './graphemes.js';

export interface Settings extends Limits {
  useGraphemeClusters?: boolean;
}

function limits(settings:Settings):Limits|undefined {
  if (!settings || typeof settings!=='object' || Array.isArray(settings)) return;
  const {useGraphemeClusters,...rest}=settings;
  if ('useGraphemeClusters' in settings && typeof useGraphemeClusters!=='boolean') return;
  if (validSettings(rest)) return rest;
}

function requireLimits(settings:Settings):Limits {
  const result=limits(settings);
  if (!result) throw new TypeError('Invalid String settings.');
  return result;
}

// A single inner replacement lost its target when a committed operation
// removed the entire enclosing range. Follow earlier shifts, and leave
// equal ranges, shared endpoints and other overlaps to the range transform.
function vanished(edits:NonEmpty<Edit>,log:readonly Edit[]) {
  const target=edits[0];
  if (edits.length!==1 || target.kind!=='replace' || !target.text) return;
  let {start,end}=target;
  for (const e of log) {
    if (e.kind==='append') continue;
    const a=e.kind==='prepend'?0:e.kind==='insert'?e.at:e.start;
    const b='end' in e ? e.end : a;
    if (b<=start) {
      const delta=('text' in e?lengthOf(e.text):0)-(b-a);
      start+=delta;
      end+=delta;
    } else if (a<end) {
      if (a<start && end<b) return e.kind==='delete'?'removed':'replaced';
      return;
    }
  }
}

const splitError='This edit splits an extended grapheme cluster. Select the whole character.';
const joined='Another edit joined characters. This change would split an extended grapheme cluster.';

// Only a trailing boundary operation can be removed here. Earlier, disjoint
// fixed-width edits leave all of its positions and dependencies unchanged.
// Keep a paste whole, and never use a snapshot diff to construct a remainder.
function prefix(base:string, log:readonly Edit[], edits:NonEmpty<Edit>, settings:Limits,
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
  settingsSchema:{
    ...stable.settingsSchema,
    properties:{...properties,useGraphemeClusters:{type:'boolean',default:false}}
  },
  describe(settings) {
    return stable.describe(requireLimits(settings));
  },
  validate(value,settings): value is string {
    const cfg=limits(settings);
    return !!cfg && stable.validate(value,cfg);
  },
  interpret(value,input,settings) {
    const edit=stable.interpret(value,input,requireLimits(settings));
    if (settings.useGraphemeClusters && !intact(value,[edit])) throw new RangeError(splitError);
    return edit;
  },
  merge(base,log,edits,settings) {
    const cfg=requireLimits(settings);
    const automatic=cfg.autoResolveConflicts;
    // Ask the range reconciler for explicit candidates before choosing one.
    const result=stable.merge(base,log,edits,{...cfg,autoResolveConflicts:false});
    if (settings.useGraphemeClusters && !intact(base,edits)) throw new RangeError(splitError);
    const safe=(ops:readonly Edit[])=>!settings.useGraphemeClusters || !log.length || intact(base,ops,log);
    const back=(reason:string)=>alternatives<Edit>(reason,automatic?'return':null);
    if (result.kind==='Apply') {
      return safe(result.effectiveEdits) ? complete(result.effectiveEdits) : back(joined);
    }
    if (result.kind!=='NeedsReview') throw new TypeError('Unexpected range result.');
    const incoming=result.choices?.find(o=>o.id==='incoming');
    const lost=vanished(edits,log);
    if (lost) {
      const reason='The text you edited was '+lost+'. Keep the current text and return the original edit.';
      const other=incoming && safe(incoming.effectiveEdits) ?
        [apply(incoming.effectiveEdits,lost==='removed'?'Insert at the surviving gap':'Use the same offset in the replacement')] : [];
      return alternatives(reason,automatic?'return':null,...other);
    }
    if (incoming) {
      const options:Resolution<Edit>[]=[];
      const canApply=safe(incoming.effectiveEdits);
      const reason=canApply?result.reason:joined;
      if (canApply) options.push(apply(incoming.effectiveEdits,'Use incoming text in the conflict'));
      // A reviewer can accept a separate append or prepend and return the
      // original fixed-width replacement. Never widen a range to make it fit.
      const [first,last]=edits;
      if (edits.length===2 && first.kind==='replace' && lengthOf(first.text)===first.end-first.start &&
          (last?.kind==='append' || last?.kind==='prepend')) {
        const edge=stable.merge(base,log,[last],{...cfg,autoResolveConflicts:false});
        if (edge.kind==='Apply' && edge.effectiveEdits.length && safe(edge.effectiveEdits)) {
          options.push(partial('boundary','Keep the current range and apply the independent text',
            edge.effectiveEdits,[0],reason));
        }
      }
      return alternatives(reason,automatic ? (canApply?'apply':'return') : null,...options);
    }
    const reason='The combined text violates the length limits.';
    const split=prefix(base,log,edits,cfg,reason);
    if (!split) return back(reason);
    if (split.kind!=='Partial' || !safe(split.effectiveEdits)) return back(joined);
    return alternatives(reason,automatic?split.id:null,split);
  }
};
export default string;
