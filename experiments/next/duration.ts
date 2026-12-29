import previous, {type Duration,type Settings,type Edit} from '../resolutions/duration.js';
import type {VersionedResolutionType} from '../../contracts/v2/resolutions/contract.js';

function reject(message:string):never {
  throw {kind:'pims.rejection.v1',message};
}
function limit(settings:Settings) {
  const max=settings.maxMilliseconds??Number.MAX_SAFE_INTEGER;
  return 'This field allows at most '+max+' millisecond'+(max===1?'':'s')+'.';
}
const invalid='Use a whole number of milliseconds between 0 and '+Number.MAX_SAFE_INTEGER+'.';
const range='The resulting duration cannot be negative or exceed '+Number.MAX_SAFE_INTEGER+' milliseconds.';
const duration:VersionedResolutionType<string|Edit,Duration,Edit,Settings>={
  ...previous,
  validate(value,settings,explain=false) {
    if (previous.validate(value,settings)) return true;
    if (!explain) return false;
    if (previous.validate(value,{})) reject(limit(settings));
    reject(invalid);
  },
  interpret(current,input,settings) {
    try {
      return previous.interpret(current,input,settings);
    } catch (error) {
      // Only map known domain errors from the existing exact parser and
      // adjustment rules. An unexpected exception must stay a runtime fault.
      if (error instanceof RangeError) {
        switch (error.message) {
          case 'Duration exceeds the field limit.': reject(limit(settings));
          case 'Duration must be nonnegative and safe.': reject(range);
          case 'Use whole milliseconds.': reject('Use whole milliseconds.');
          case 'Duration exceeds safe milliseconds.':
          case 'Expected exact, safe milliseconds.': reject(invalid);
        }
      }
      if (error instanceof TypeError) {
        switch (error.message) {
          case 'Expected a duration and a set or adjust operation in milliseconds.':
            reject('Use set or adjust with a whole number of milliseconds.');
          case 'Unexpected sign.':
          case 'Use h, m, s or ms. Prefix an adjustment with + or -.':
            reject('Use h, m, s or ms. Start an adjustment with + or -.');
          case 'Use each unit once in descending order.':
            reject('Use each unit once, from hours down to milliseconds.');
        }
      }
      throw error;
    }
  }
};
export default duration;
