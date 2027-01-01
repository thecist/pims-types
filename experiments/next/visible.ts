import {constraints, lengthOf, validSettings, type Settings} from '../../types/string.js';
import {Property as P,ranges} from '../resolutions/unicode-grapheme-data.js';
import {offsets} from '../resolutions/graphemes.js';

// Use the same code point operations for history and range projection. Only
// validation of a complete value changes in the next range engine.
export * from '../../types/string.js';
export const protectedRanges = {useGraphemeClusters:true} as const;
const maximum = 65536;
const invalidUnicode = /[\uD800-\uDFFF]/u;
const lineBreak = /[\r\n\u0085\u2028\u2029]/u;

// A run without any potential joining property has exactly one cluster
// per code point, in any order. Classify from the same pinned Unicode data.
// This keeps full documents of independent BMP or supplementary letters
// on the linear range path without special-casing scripts or emoji.
let joining:RegExp|undefined;
export function independent(text:string) {
  if (!/[^\x00-\x7f]/.test(text)) return !text.includes('\r');
  if (!joining) {
    const parts:string[]=[];
    const escape=(n:number)=>'\\u{'+n.toString(16)+'}';
    for (let i=0;i<ranges.length;i++) {
      const entry=ranges[i]!,prop=entry&15;
      if (prop===P.Other || prop===P.Control || prop===P.LF) continue;
      const start=entry>>>7, end=i+1<ranges.length?(ranges[i+1]!>>>7)-1:0x10ffff;
      parts.push(escape(start)+(start===end?'':'-'+escape(end)));
    }
    joining=new RegExp('['+parts.join('')+']','u');
  }
  return !joining.test(text);
}

// Locate public positions without constructing two arrays for the whole
// document. UAX #29 decisions only look behind the right-hand code point.
// Carry the last cluster into the next window, including a possible RI pair,
// Indic chain or unfinished emoji. A single long cluster grows the window.
export function positions(value:string) {
  if (/^[\x00-\x7f]*$/.test(value) && !value.includes('\r\n')) {
    return {count:value.length,point:(i:number)=>i};
  }
  if (value.length>512 && independent(value)) {
    return {count:lengthOf(value),point:(i:number)=>i};
  }
  const blocks:{index:number;point:number;edges:number[]}[]=[];
  let index=0,point=0,from=0,width=512;
  const cache=new Map<string,number[]>();
  while (from<value.length) {
    let to=Math.min(value.length,from+width);
    if (to<value.length && /[\uDC00-\uDFFF]/.test(value[to]!)) to--;
    const chunk=value.slice(from,to);
    let edges=cache.get(chunk);
    if (!edges) {
      edges=offsets(chunk,protectedRanges);
      // A repeated alphabet with combining marks can cycle through more
      // than 16 window alignments. Keep the cache local and bounded.
      if (cache.size<32) cache.set(chunk,edges);
    }
    const n=edges.length-(to===value.length?1:2);
    if (!n) { width*=2; continue; }
    blocks.push({index,point,edges});
    index+=n;
    point+=edges[n]!;
    if (to===value.length) break;
    // Discard just the unconfirmed suffix. Ordinarily this is one code point.
    for (let i=edges[n]!;i<edges[n+1]!;i++) {
      if (/[\uDC00-\uDFFF]/.test(value[--to]!)) to--;
    }
    from=to;
    width=512;
  }
  return {count:index,point:(i:number)=>{
    if (i===index) return point;
    const block=blocks.findLast(b=>b.index<=i)!;
    return block.point+block.edges[i-block.index]!;
  }};
}

export function describe(settings:Settings,unit='characters') {
  const {type,not,minLength,maxLength} = constraints(settings);
  // JSON Schema minLength and maxLength measure code points. A bound there
  // would veto valid joined text before the host ever calls validate.
  return {type,not,
    'x-pims-length':{minimum:minLength,maximum:maxLength,unit,measurement:'unicode-grapheme-17.0.0'},
    description:
    'Use '+minLength+' to '+maxLength+' '+unit+' (Unicode 17.0 extended grapheme clusters).'};
}

export function reject(message:string):never {
  throw {kind:'pims.rejection.v1',message};
}

export function problem(value:unknown,settings:Settings,knownCount?:number) {
  if (!validSettings(settings)) return 'Invalid String settings.';
  if (typeof value!=='string' || invalidUnicode.test(value)) return 'Enter complete Unicode text.';
  if (settings.allowNewlines===false && lineBreak.test(value)) return 'This field does not allow line breaks.';
  const min=settings.minLength??0, max=settings.maxLength??maximum;
  // UTF-16 length is always an upper bound. Avoid a second segmentation on
  // ordinary unconstrained fields, especially inside reconciliation.
  if (!min && value.length<=max) return;
  const count=knownCount??positions(value).count;
  if (count>=min && count<=max) return;
  const result='This edit would leave '+count+(count===1?' character. ':' characters. ');
  return result+'This field '+(count<min?'requires at least '+min:'allows at most '+max)+'.';
}

export function validate(value:unknown,settings:Settings,explain=false):value is string {
  const reason=problem(value,settings);
  if (reason && explain) reject(reason.replace('This edit would leave ','This value contains '));
  return reason===undefined;
}
