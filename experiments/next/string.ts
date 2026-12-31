import base from '../v2/string.js';
import {merge} from './reconcile.js';
import {apply, span, type Edit, type Settings} from '../../types/string.js';
import {describe, positions, problem, reject, validate} from './visible.js';
import {dialect} from '../../contracts/v2/contract.js';
import type {ResolutionType} from '../../contracts/v2/resolutions/contract.js';

// Convert once, before recording an edit. Applying or replaying that edit
// always uses code points, even if the operation itself joins characters.
function translate(input:Edit,stops:ReturnType<typeof positions>):Edit {
  const size=stops.count;
  try {
    span(input,size);
  } catch (error) {
    if (error instanceof RangeError) {
      reject('Choose a position from 0 to '+size+' or a nonempty range within those positions.');
    }
    if (error instanceof TypeError) reject('Enter complete Unicode text.');
    throw error;
  }
  if (input.kind==='append'||input.kind==='prepend') return {...input};
  if (input.kind==='insert') return {...input,at:stops.point(input.at)};
  return {...input,start:stops.point(input.start),end:stops.point(input.end)};
}

const string:ResolutionType<Edit,string,Edit,Settings> & {measureLength(value:string,settings:Settings):number} = {
  ...base,
  measureLength:value=>positions(value).count,
  describe: settings=>({$schema:dialect,...describe(settings)}),
  validate,
  interpret(value,input,settings) {
    if (typeof value!=='string' || /[\uD800-\uDFFF]/u.test(value)) reject('Enter complete Unicode text.');
    if (!input || typeof input!=='object' || Array.isArray(input)) reject('Expected a String input.');
    const stops=positions(value);
    if (problem(value,settings,stops.count)) reject('The starting text does not fit this field.');
    const edit=translate(input,stops);
    const reason=problem(apply(value,edit),settings);
    if (reason) reject(reason);
    return edit;
  },
  merge
};
export default string;
