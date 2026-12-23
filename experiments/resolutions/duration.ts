import {dialect} from '../../contracts/v2/contract.js';
import type {VersionedResolutionType} from '../../contracts/v2/resolutions/contract.js';
import {alternatives, apply as offer, complete} from './offers.js';

export type Duration = {milliseconds:number};
export type Edit = {kind:'set'|'adjust'; milliseconds:number};
export interface Settings {
  maxMilliseconds?:number;
  strategy?:'latestSubmission'|'requireLatestVersion';
  autoResolveConflicts?:boolean;
}
const maximum=Number.MAX_SAFE_INTEGER;
const bound={type:'integer',minimum:0,maximum} as const;
const object=(v:unknown):v is Record<string,unknown> =>
  !!v && typeof v==='object' && !Array.isArray(v);
const natural=(n:unknown):n is number=>typeof n==='number' && Number.isSafeInteger(n) && n>=0;
function validSettings(s:unknown):s is Settings {
  return object(s) && Object.keys(s).every(k=>
    k==='maxMilliseconds'?natural(s[k]):
    k==='strategy'?s[k]==='latestSubmission'||s[k]==='requireLatestVersion':
    k==='autoResolveConflicts' && typeof s[k]==='boolean');
}
function valid(v:unknown,settings:Settings):v is Duration {
  return object(v) && Object.keys(v).length===1 && natural(v.milliseconds) &&
    v.milliseconds<=(settings.maxMilliseconds??maximum);
}

// A term must resolve to an exact whole number of milliseconds. Avoid
// binary rounding, even near the safe integer boundary and for 1.001s.
function term(whole:string,fraction:string,unit:number) {
  const digits=whole.replace(/^0+/,'')||'0';
  const decimal=fraction.replace(/0+$/,'');
  if (digits.length>16 || decimal.length>7) throw new RangeError('Expected exact, safe milliseconds.');
  const scale=10n**BigInt(decimal.length);
  const scaled=BigInt(digits+decimal)*BigInt(unit);
  if (scaled%scale) throw new RangeError('Use whole milliseconds.');
  return Number(scaled/scale);
}

function parse(raw:string):Edit {
  const source=raw.trim();
  const call=/^(set|adjust|add|subtract)\(([^()]*)\)$/.exec(source);
  const method=call?.[1];
  let text=(call?.[2]??source).trim();
  const sign=/^[+-]/.exec(text)?.[0];
  if (sign && method && method!=='adjust') throw new TypeError('Unexpected sign.');
  const kind=method ? (method==='set'?'set':'adjust') : (sign?'adjust':'set');
  if (sign) text=text.slice(1);
  if ((method==='set'||method==='adjust') && /^\d+$/.test(text)) text+='ms';
  const parts=/(\d+)(?:\.(\d+))?\s*(ms|hr?|min|m|sec|s)\s*/y;
  const factors:Record<string,number>={h:3600000,hr:3600000,m:60000,min:60000,s:1000,sec:1000,ms:1};
  let total=0, previous=Infinity;
  do {
    const match=parts.exec(text);
    if (!match) throw new TypeError('Use h, m, s or ms. Prefix an adjustment with + or -.');
    const factor=factors[match[3]!]!;
    if (factor>=previous) throw new TypeError('Use each unit once in descending order.');
    previous=factor;
    total+=term(match[1]!,match[2]??'',factor);
    if (!natural(total)) throw new RangeError('Duration exceeds safe milliseconds.');
  } while (parts.lastIndex<text.length);
  const negative=sign==='-'||method==='subtract';
  return {kind,milliseconds:negative && total ? -total : total};
}

function apply(value:Duration,edit:Edit):Duration {
  if (!valid(value,{}) || !object(edit) || Object.keys(edit).length!==2 ||
      (edit.kind!=='adjust' && edit.kind!=='set') || !Number.isSafeInteger(edit.milliseconds)) {
    throw new TypeError('Expected a duration and a set or adjust operation in milliseconds.');
  }
  const milliseconds=edit.kind==='set'?edit.milliseconds:value.milliseconds+edit.milliseconds;
  if (!natural(milliseconds)) throw new RangeError('Duration must be nonnegative and safe.');
  return {milliseconds:milliseconds||0};
}
function step(value:Duration,edit:Edit,settings:Settings) {
  const next=apply(value,edit);
  if (!valid(next,settings)) throw new RangeError('Duration exceeds the field limit.');
  return next;
}
function diff(before:Duration,after:Duration):Edit {
  if (!valid(before,{}) || !valid(after,{})) throw new TypeError('Invalid duration.');
  return {kind:'set',milliseconds:after.milliseconds};
}

const duration:VersionedResolutionType<string|Edit,Duration,Edit,Settings>={
  settingsSchema:{
    $schema:dialect,type:'object',additionalProperties:false,
    properties:{
      maxMilliseconds:bound,
      strategy:{type:'string',enum:['latestSubmission','requireLatestVersion'],default:'requireLatestVersion'},
      autoResolveConflicts:{type:'boolean',default:true}
    }
  },
  describe(settings) {
    if (!validSettings(settings)) throw new TypeError('Invalid Duration settings.');
    return {$schema:dialect,type:'object',additionalProperties:false,required:['milliseconds'],
      properties:{milliseconds:{...bound,maximum:settings.maxMilliseconds??maximum}}};
  },
  validate(value,settings):value is Duration {
    return validSettings(settings) && valid(value,settings);
  },
  interpret(current,input,settings) {
    if (!validSettings(settings) || !valid(current,settings)) throw new TypeError('Invalid Duration input.');
    const edit=typeof input==='string'?parse(input):input;
    step(current,edit,settings);
    return {kind:edit.kind,milliseconds:edit.milliseconds||0};
  },
  apply,diff,
  merge(base,committed,proposed,settings,context) {
    if (!validSettings(settings) || !valid(base,settings) || !Array.isArray(committed) ||
        !Array.isArray(proposed) || !proposed.length || !object(context) ||
        Object.keys(context).length!==1 || typeof context.baseIsCurrent!=='boolean' ||
        (context.baseIsCurrent && committed.length)) throw new TypeError('Invalid Duration merge request.');
    // Preserve the author's ordered adjustments on the submission. A new
    // version replays only the exact target against the actual head.
    const replay=(edits:readonly Edit[])=>edits.reduce((v,e)=>step(v,e,settings),base);
    const head=replay(committed),target=replay(proposed);
    if (head.milliseconds===target.milliseconds) return complete<Edit>([]);
    const effective=[diff(head,target)];
    if (context.baseIsCurrent) return complete(effective);
    const choose=settings.autoResolveConflicts!==false;
    if (settings.strategy!=='latestSubmission') {
      return alternatives<Edit>('This proposal used an older version. Revise it against the latest duration.',
        choose?'return':null);
    }
    return alternatives<Edit>('The duration changed. Keep the current duration and return the original work, or use the submitted target.',
      choose?'apply':null,offer(effective,'Use the duration the author reached'));
  }
};
export default duration;
