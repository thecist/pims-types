import base from '../v2/string.js';
import previous from '../resolutions/string.js';
import {positionEdit} from '../resolutions/graphemes.js';
import {validSettings, type Edit, type Settings} from '../../types/string.js';
import type {ResolutionType} from '../../contracts/v2/resolutions/contract.js';

// Public positions count extended grapheme clusters. The existing range engine
// records code points. Its private adapter always protects whole clusters.
// Never use field settings to select a position unit or convert during replay.
const protectedRanges = {useGraphemeClusters:true} as const;
const string:ResolutionType<Edit,string,Edit,Settings> = {
  ...base,
  interpret(value,input,settings) {
    if (!base.validate(value,settings)) throw new TypeError('Invalid String or settings.');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Expected a String input.');
    const edit = positionEdit(value,input,protectedRanges);
    return base.interpret(value,edit,settings);
  },
  merge(value,committed,proposed,settings) {
    if (!validSettings(settings)) throw new TypeError('Invalid String settings.');
    return previous.merge(value,committed,proposed,{...settings,...protectedRanges});
  }
};
export default string;
