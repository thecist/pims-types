import stable from '../v2/string.js';
import {lengthOf, span, properties, validSettings, type Edit, type Settings as Limits} from '../../types/string.js';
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

type Loss='removed'|'replaced';
type Group={loss?:Loss};
type Step={start:number;end:number;after:number;offset:number;group:Group};

// Follow an original selection through committed shifts. A proper subrange
// can share either endpoint. Ties and crossing overlaps keep the range policy.
function vanished(start:number,end:number,log:readonly Edit[]):Loss|undefined {
  for (const e of log) {
    if (e.kind==='append') continue;
    const a=e.kind==='prepend'?0:e.kind==='insert'?e.at:e.start;
    const b='end' in e ? e.end : a;
    const delta=('text' in e?lengthOf(e.text):0)-(b-a);
    if (b<=start) {
      start+=delta;
      end+=delta;
    } else if (a<end) {
      // The overlap checks above exclude insertions at the two outer gaps.
      if (a<=start && end<=b && (a<start || end<b)) return e.kind==='delete'?'removed':'replaced';
      // A preceding tie or overlap does not decide this case. Continue to
      // look for a later operation enclosing the entire affected region.
      start=Math.min(start,a);
      end=Math.max(end,b)+delta;
    }
  }
}

// Trace the selection back through this author's pre-states. Changes to
// earlier output belong together. A later cut can also join two groups,
// e.g. when one deletion takes both a new prefix and a disputed letter.
function trace(start:number,end:number,prior:Step[],log:readonly Edit[]):Group {
  let group:Group|undefined;
  for(let i=prior.length-1;i>=0;i--) {
    const step=prior[i]!;
    if (step.after<=start) {
      start+=step.end-step.after;
      end+=step.end-step.after;
    } else if (step.start<end) {
      if (!group) group=step.group;
      else if (step.group!==group) {
        const joined=step.group;
        if (joined.loss) group.loss=joined.loss;
        for (const earlier of prior) if (earlier.group===joined) earlier.group=group;
      }
      if (step.start<=start && end<=step.after) return group;
      start=Math.min(start,step.start);
      end=Math.max(end,step.after)+step.end-step.after;
    }
  }
  const loss=vanished(start,end,log);
  group??={};
  if (loss) group.loss=loss;
  return group;
}

// Account for omitted operations only. Once a position falls within a
// retained insertion, its original offset has already been calculated.
function shiftBefore(start:number,steps:Step[],index:number) {
  let offset=0;
  for(let i=index-1;i>=0;i--) {
    const step=steps[i]!;
    if (step.after<=start) {
      const undo=step.end-step.after;
      start+=undo;
      if (step.group.loss) offset+=undo;
    } else if (step.start<start) return offset+step.offset;
  }
  return offset;
}

function surviving(base:string,log:readonly Edit[],edits:NonEmpty<Edit>) {
  if (!log.some(e=>e.kind==='replace' || e.kind==='delete')) return;
  const steps:Step[]=[],kept:Edit[]=[],held:number[]=[];
  let size=lengthOf(base);
  for (const edit of edits) {
    const {start,end,text}=span(edit,size);
    const after=start+lengthOf(text);
    size+=after-end;
    const group=edit.kind==='append'||edit.kind==='prepend'?{}:trace(start,end,steps,log);
    steps.push({start,end,after,group,offset:0});
  }
  const loss=steps.find(step=>step.group.loss)?.group.loss;
  if (!loss) return;
  let omittedShift=0;
  for (const [index,edit] of edits.entries()) {
    const step=steps[index]!;
    const {start,end,after}=step;
    if (step.group.loss) {
      held.push(index);
      omittedShift+=end-after;
      continue;
    }
    const offset=edit.kind==='append'?omittedShift:edit.kind==='prepend'?0:shiftBefore(start,steps,index);
    step.offset=offset;
    if (!offset || edit.kind==='append' || edit.kind==='prepend') kept.push(edit);
    else if (edit.kind==='insert') kept.push({...edit,at:start+offset});
    else kept.push({...edit,start:start+offset,end:end+offset});
  }
  return {loss,kept,held};
}

// The complete proposal and head have already passed the configured limits.
// The temporary branch with held operations omitted is never submitted. A
// smaller replacement may make room for text that only fits on the new head.
function independentEdits(base:string,log:readonly Edit[],kept:Edit[],settings:Limits) {
  if (!kept.length) return;
  try {
    const rest=stable.merge(base,log,[kept[0]!,...kept.slice(1)],
      {...settings,minLength:0,maxLength:65536,autoResolveConflicts:false});
    if (rest.kind!=='Apply' || !rest.effectiveEdits.length) return;
    const head=log.reduce(stable.apply,base);
    const next=rest.effectiveEdits.reduce(stable.apply,head);
    if (stable.validate(next,settings)) return rest.effectiveEdits;
  } catch (error) {
    // An inseparable projection cannot supply a partial. The original
    // request was validated separately and is still available in full.
    if (!(error instanceof RangeError)) throw error;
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
    const split=surviving(base,log,edits);
    if (split) {
      const {loss,kept,held}=split;
      const reason='The text you edited was '+loss+'.';
      const options:Resolution<Edit>[]=[];
      if (incoming && safe(incoming.effectiveEdits)) {
        options.push(apply(incoming.effectiveEdits,loss==='removed'?
          'Insert at the surviving gap':'Use the same offset in the replacement'));
      }
      const rest=independentEdits(base,log,kept,cfg);
      const canSplit=rest && safe(rest);
      if (canSplit) {
        options.push(partial('surviving','Keep the current selection and apply the independent edits',
          rest,held,reason+' Review the old selection and any edits that depend on it.'));
      }
      const selection=canSplit?'surviving':'return';
      const explanation=edits.length===1 ? reason+' Keep the current text and return the original edit.' : reason;
      return alternatives(explanation,automatic?selection:null,...options);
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
    const fit=prefix(base,log,edits,cfg,reason);
    if (!fit) return back(reason);
    if (fit.kind!=='Partial' || !safe(fit.effectiveEdits)) return back(joined);
    return alternatives(reason,automatic?fit.id:null,fit);
  }
};
export default string;
