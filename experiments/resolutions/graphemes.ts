// Unicode 17.0.0, UAX #29 rev. 47, extended grapheme clusters.
// The signed module and its renderer use the same tables without platform ICU.
import {Property as P,ranges} from './unicode-grapheme-data.js';
import {span,type Edit} from '../../types/string.js';

type UnitSettings = {useGraphemeClusters?:boolean};
const gcb = (flags:number) => flags & 15;
const incb = (flags:number) => flags & 96;
function flags(code:number):number {
  if (code<128) {
    if (code===13) return P.CR;
    if (code===10) return P.LF;
    return code<32||code===127 ? P.Control : P.Other;
  }
  if (code>=0xac00 && code<=0xd7a3) return (code-0xac00)%28 ? P.LVT : P.LV;
  // This single range can dominate a long backwards GB12/13 scan.
  if (code>=0x1f1e6 && code<=0x1f1ff) return P.Regional_Indicator;
  let lo=0,hi=ranges.length;
  while(lo+1<hi){
    const mid=(lo+hi)>>>1;
    if ((ranges[mid]!>>>7)<=code) lo=mid;
    else hi=mid;
  }
  return ranges[lo]! & 127;
}
const points=(s:string)=>Array.from(s,c=>c.codePointAt(0)!);
const at=(s:readonly number[],i:number)=>flags(s[i]!);
const control=(c:number)=>c===P.CR || c===P.LF || c===P.Control;

// Remember one contiguous run of regional indicators. The editor and ordered
// edits can ask about many boundaries in a long run, in either direction.
type Run={start:number;end:number};
function boundary(s:readonly number[],i:number,run:Run):boolean {
  if (i===0 || i===s.length) return true;
  const left=i-1, a=gcb(at(s,left)), right=at(s,i), b=gcb(right);
  if (a===P.CR && b===P.LF) return false; // GB3
  if (control(a) || control(b)) return true; // GB4, GB5
  if (a===P.L && (b===P.L || b===P.V || b===P.LV || b===P.LVT)) return false;
  if ((a===P.LV || a===P.V) && (b===P.V || b===P.T)) return false;
  if ((a===P.LVT || a===P.T) && b===P.T) return false; // GB6–8
  if (b===P.Extend || b===P.ZWJ || b===P.SpacingMark || a===P.Prepend) return false;
  if (incb(right)===P.InCB_Consonant) { // GB9c
    let linked=false;
    for(let j=left;j>=0;j--){
      const prop=incb(at(s,j));
      if (prop===P.InCB_Linker) linked=true;
      else if (prop!==P.InCB_Extend) {
        if (linked && prop===P.InCB_Consonant) return false;
        break;
      }
    }
  }
  if (a===P.ZWJ && (right & P.Extended_Pictographic)) { // GB11
    for(let j=left-1;j>=0;j--){
      const prop=at(s,j);
      if (gcb(prop)===P.Extend) continue;
      if (prop & P.Extended_Pictographic) return false;
      break;
    }
  }
  if (a===P.Regional_Indicator && b===P.Regional_Indicator) { // GB12–13
    let j=left;
    while (j>0) {
      if (j>=run.start && j<run.end) { j=run.start; break; }
      if (gcb(at(s,j-1))!==P.Regional_Indicator) break;
      j--;
    }
    run.start=j;
    run.end=i+1;
    return (i-j)%2===0;
  }
  return true;
}

// Check each range against its own pre-state. Index the text once per
// sequence. Rescanning a long UTF-16 string for each offset can exhaust
// the host budget. Committed edits reconstruct the head without treating
// historical snapshot operations as fresh editing requests.
// For effective edits emitted left to right, collect the starting positions
// of unsafe edits relative to the same head. This lets the caller retry the
// independent groups in a single pass. Always recheck the resulting replay.
export function intact(base:string,edits:readonly Edit[],committed:readonly Edit[]=[],
                       splits?:Set<number>):boolean {
  if (!edits.length) return true;
  let current=points(base);
  const run={start:0,end:0};
  function advance(e:Edit) {
    const {start,end,text}=span(e,current.length);
    // Only the unchanged prefix retains its recorded indicator parity.
    run.end=Math.min(run.end,start);
    const added=points(text);
    if (added.length<=256) current.splice(start,end-start,...added);
    else current=current.slice(0,start).concat(added,current.slice(end));
  }
  for(const prior of committed) advance(prior);
  const headLength=current.length;
  let valid=true;
  for(const [i,e] of edits.entries()){
    const start=e.kind==='insert'?e.at:'start' in e?e.start:undefined;
    if (start!==undefined && (!boundary(current,start,run) || ('end' in e && !boundary(current,e.end,run)))) {
      if (!splits) return false;
      splits.add(start+headLength-current.length);
      valid=false;
    }
    if (i+1<edits.length) advance(e);
  }
  return valid;
}

// Shared helpers for editors and programmatic callers. Translate exactly once
// before interpret(). No reinterpretation of recorded edits during replay.
export function offsets(value:string,settings:UnitSettings):number[] {
  const result=[0],s=points(value);
  const run={start:0,end:0};
  for (let i=0;i<s.length;i++){
    if (i && (!settings.useGraphemeClusters || boundary(s,i,run))) result.push(i);
  }
  if(s.length) result.push(s.length);
  return result;
}

export function units(value:string,settings:UnitSettings):string[] {
  const points=[...value];
  if(!settings.useGraphemeClusters) return points;
  const stops=offsets(value,settings);
  return stops.slice(1).map((end,i)=>points.slice(stops[i],end).join(''));
}

export function positionEdit(value:string,edit:Edit,settings:UnitSettings):Edit {
  if (!settings.useGraphemeClusters || edit.kind==='append' || edit.kind==='prepend') return edit;
  const stops=offsets(value,settings);
  function convert(n:number){
    if(!Number.isSafeInteger(n) || n<0 || n>=stops.length) {
      throw new RangeError('Enter a grapheme position from 0 to '+(stops.length-1)+'.');
    }
    return stops[n]!;
  }
  return edit.kind==='insert' ? {...edit,at:convert(edit.at)}
    : {...edit,start:convert(edit.start),end:convert(edit.end)};
}
