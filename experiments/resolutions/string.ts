import stable, {projectOntoHead} from '../v2/string.js';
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
type Group={loss?:Loss; headStart?:number; priorGrowth?:number; crossing?:boolean};
type Step={start:number;end:number;after:number;offset:number;group:Group};

// Follow an original selection through committed shifts. A proper subrange
// can share either endpoint. Ties and crossing overlaps keep the range policy.
function follow(group:Group,start:number,end:number,log:readonly Edit[]) {
  // A later edit can extend a group beyond its first target. Re-evaluate
  // the whole span, including any committed change it now fully covers.
  delete group.loss;
  group.priorGrowth=0;
  group.crossing=false;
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
      if (a<=start && end<=b && (a<start || end<b)) {
        group.loss=e.kind==='delete'?'removed':'replaced';
        return;
      }
      // A complete overwrite consumes the committed span at its new width.
      // For a crossing overlap let the range transform determine the cost.
      if (start<=a && b<=end) group.priorGrowth+=delta;
      else group.crossing=true;
      // A preceding tie or overlap does not decide this case. Continue to
      // look for a later operation enclosing the entire affected region.
      start=Math.min(start,a);
      end=Math.max(end,b)+delta;
    }
  }
  group.headStart=start;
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
        for (const earlier of prior) if (earlier.group===joined) earlier.group=group;
      }
      if (step.start<=start && end<=step.after) return group;
      start=Math.min(start,step.start);
      end=Math.max(end,step.after)+step.end-step.after;
    }
  }
  group??={};
  follow(group,start,end,log);
  return group;
}

// Account for omitted operations only. Once a position falls within a
// retained insertion, its original offset has already been calculated.
function shiftBefore(start:number,steps:Step[],index:number,excluded:Set<Group>) {
  let offset=0;
  for(let i=index-1;i>=0;i--) {
    const step=steps[i]!;
    if (step.after<=start) {
      const undo=step.end-step.after;
      start+=undo;
      if (excluded.has(step.group)) offset+=undo;
    } else if (step.start<start) return offset+step.offset;
  }
  return offset;
}

function groupEdits(base:string,log:readonly Edit[],edits:NonEmpty<Edit>) {
  const steps:Step[]=[];
  let size=lengthOf(base);
  for (const edit of edits) {
    const {start,end,text}=span(edit,size);
    const after=start+lengthOf(text);
    size+=after-end;
    const group=edit.kind==='append'||edit.kind==='prepend'?{}:trace(start,end,steps,log);
    steps.push({start,end,after,group,offset:0});
  }
  return steps;
}

// Undo the coordinate changes of excluded groups, keeping every retained
// operation in its original order. Indices always address the input log.
function project(edits:NonEmpty<Edit>,steps:Step[],excluded:Set<Group>) {
  const kept:Edit[]=[],held:number[]=[];
  let omittedShift=0;
  for (const [index,edit] of edits.entries()) {
    const step=steps[index]!;
    const {start,end,after,group}=step;
    if (excluded.has(group)) {
      if (group.loss!=='replaced') held.push(index);
      omittedShift+=end-after;
      continue;
    }
    const offset=edit.kind==='append'?omittedShift:edit.kind==='prepend'?0:shiftBefore(start,steps,index,excluded);
    step.offset=offset;
    if (!offset || edit.kind==='append' || edit.kind==='prepend') kept.push(edit);
    else if (edit.kind==='insert') kept.push({...edit,at:start+offset});
    else kept.push({...edit,start:start+offset,end:end+offset});
  }
  return {kept,held};
}

const splitError='This edit splits an extended grapheme cluster. Select the whole character.';
const joined='Another edit joined characters. This change would split an extended grapheme cluster.';
const capacity='The combined text violates the length limits. Revise the edits that did not fit.';
const replaced='The original text was replaced.';
const removed='The text you edited was removed. Review the original selection.';

function sizeAfter(size:number,ops:readonly Edit[]) {
  for (const op of ops) {
    const {start,end,text}=span(op,size);
    size+=lengthOf(text)-(end-start);
  }
  return size;
}

// The complete original branch and head were validated by the range merge.
// An intermediate projection can exceed a field limit on the old base. Test
// the actual survivor against the new head, including new cluster boundaries.
function recover(base:string,log:readonly Edit[],edits:NonEmpty<Edit>,steps:Step[],
                 settings:Limits,safe:(ops:readonly Edit[],splits?:Set<number>)=>boolean,
                 reason:string,splits:Set<number>) {
  const headSize=sizeAfter(lengthOf(base),log);
  const rebase=projectOntoHead(base,log,settings);
  const min=settings.minLength??0,max=settings.maxLength??65536;
  const delta=new Map<Group,number>();
  for(const {group,after,end} of steps) {
    if (!group.loss) delta.set(group,(delta.get(group)??-(group.priorGrowth??0))+after-end);
  }
  const excluded=new Set(steps.filter(s=>s.group.loss).map(s=>s.group));
  function omitSplits() {
    for (const mark of splits) {
      const targets=[...delta.keys()].filter(g=>!g.crossing && !excluded.has(g) && g.headStart===mark);
      if (targets.length===1) {
        const group=targets[0]!;
        excluded.add(group);
        delta.delete(group);
      }
    }
    splits.clear();
  }
  function candidate(track=false) {
    const {kept,held}=project(edits,steps,excluded);
    if (!kept.length) return {ops:[] as readonly Edit[],held};
    try {
      const ops=rebase(kept);
      if (!ops) { reason=capacity; return; }
      if (!safe(ops,track?splits:undefined)) { reason=joined; return; }
      return {ops,held};
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }

  // First try the whole surviving intent. A strict replacement accounts for
  // the old target. A deletion and a later insertion still leave an open gap.
  if (excluded.size) {
    splits.clear();
    const full=candidate(true);
    if (full) return {...full,reason:removed};
  }
  // Do not retry the whole document for each unaffected letter when a
  // different range now crosses a newly joined character.
  omitSplits();

  // For disjoint changes, reserve room for all work that frees capacity.
  // Choose whole groups in input order, then replay in the authored order.
  // This common path needs just one replay even for long strings.
  const total=[...delta.values()].reduce((n,d)=>n+d,headSize);
  const direction=total<min?-1:1;
  let size=total;
  for (const d of delta.values()) if (direction*d>0) size-=d;
  function allocate(space:number) {
    for (const [group,d] of delta) {
      if (direction*d<=0) continue;
      if (direction===1 ? space+d>max : space+d<min) excluded.add(group);
      else {
        excluded.delete(group);
        space+=d;
      }
    }
    return space;
  }
  size=allocate(size);
  let fit=candidate(true);
  if (!fit && splits.size) {
    omitSplits();
    fit=candidate();
    if (fit) return {...fit,reason};
  }
  // An already committed expansion only consumes space once. Confirm the
  // forecast on the real head before returning the remaining indices.
  if (fit && sizeAfter(headSize,fit.ops)===size &&
      !fit.held.some(i=>steps[i]!.group.crossing && !steps[i]!.group.loss)) {
    return {...fit,reason};
  }

  // A crossing overlap can change how much space an earlier edit freed.
  // Measure the neutral and freeing groups together, then allocate again
  // in submission order. A later, smaller insertion may still fit.
  for (const [group,d] of delta) if (direction*d>0) excluded.add(group);
  const reserved=candidate();
  if (reserved) {
    const actual=allocate(sizeAfter(headSize,reserved.ops));
    const retry=candidate();
    if (retry && sizeAfter(headSize,retry.ops)===actual &&
        !retry.held.some(i=>steps[i]!.group.crossing && !steps[i]!.group.loss)) {
      return {...retry,reason};
    }
  }
  // For changed widths or boundaries that still prevent a batch replay,
  // recheck whole groups without enumerating subsets.
  for (const group of delta.keys()) excluded.add(group);
  let best=candidate();
  for (const freeing of [true,false]) {
    for (const [group,d] of delta) {
      if ((direction*d<=0)!==freeing) continue;
      excluded.delete(group);
      const next=candidate();
      if (next) best=next;
      else excluded.add(group);
    }
  }
  if (best) return {...best,reason};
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
    const safe=(ops:readonly Edit[],splits?:Set<number>)=>
      !settings.useGraphemeClusters || !log.length || intact(base,ops,log,splits);
    const splits=new Set<number>();
    if (result.kind==='Apply' && safe(result.effectiveEdits,splits)) return complete(result.effectiveEdits);
    if (result.kind==='Partial') throw new TypeError('Unexpected range result.');
    const incoming=result.kind==='NeedsReview'?result.choices?.find(o=>o.id==='incoming'):undefined;
    const eligible=incoming && safe(incoming.effectiveEdits,splits);
    const steps=groupEdits(base,log,edits);
    const displaced=steps.flatMap((s,i)=>s.group.loss==='replaced'?[i]:[]);
    const gap=steps.some(s=>s.group.loss==='removed');
    if (gap || displaced.length || !eligible) {
      const reason=result.kind==='Apply' || incoming ? joined : capacity;
      const found=recover(base,log,edits,steps,cfg,safe,reason,splits);
      const options:Resolution<Edit>[]=[];
      let choice='return';
      let explanation=gap ? removed : displaced.length ? replaced : reason;
      if (found && !found.held.length) {
        const label=found.ops.length?'Apply the surviving edits. The original text was replaced.':
          'Keep the current text. The original text was replaced.';
        options.push(apply(found.ops,label));
        choice='apply';
        // A reviewer may still deliberately return the displaced operation.
        if (found.ops.length && displaced.length && displaced.length<edits.length) {
          options.push(partial('surviving','Apply the surviving edits and send the old selection back',
            found.ops,displaced,replaced));
        }
      } else if (found && found.held.length<edits.length) {
        choice=gap?'surviving':'independent';
        explanation=(displaced.length?replaced+' ':'')+found.reason;
        const label=found.ops.length?'Apply the independent text edits':'Keep the text and return only the blocked edits';
        options.push(partial(choice,label,found.ops,found.held,explanation));
      } else if (!eligible && steps.some(s=>!s.group.loss)) {
        explanation=(displaced.length?replaced+' ':'')+reason;
      }
      if (eligible) {
        options.push({...apply(incoming.effectiveEdits,gap?
          'Insert at the surviving gap':'Use the same offset in the replacement'),id:'offset'});
      }
      return alternatives(explanation,automatic?choice:null,...options);
    }

    const options:Resolution<Edit>[]=[apply(incoming.effectiveEdits,'Use incoming text in the conflict')];
    const reason=result.kind==='NeedsReview'?result.reason:joined;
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
    return alternatives(reason,automatic?'apply':null,...options);
  }
};
export default string;
