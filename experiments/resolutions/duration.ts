import stable from '../v2/duration.js';
import type { Duration, DurationEdit, DurationSettings } from '../../types/duration.js';
import type { ResolutionType } from '../../contracts/v2/resolutions/contract.js';
import { alternatives, apply, complete } from './offers.js';

const duration: ResolutionType<string|DurationEdit, Duration, DurationEdit, DurationSettings> = {
  ...stable,
  merge(base, committed, proposed, settings) {
    if (!stable.validate(base,settings)) throw new TypeError('Invalid duration request.');
    // Reuse API 2's unit, overflow, equality and commutativity checks. Review
    // remains explicit for order-dependent operations, even if both fit.
    const checked = stable.merge(base,committed,proposed,{...settings,autoResolveConflicts:true});
    const paused = committed.length > 0 && settings.autoResolveConflicts === false;
    if (!paused && checked.kind === 'Apply') return complete(checked.effectiveEdits);
    const head = committed.reduce((v,e)=>stable.apply(v,e),base);
    try {
      const combined = proposed.reduce((v,e)=>stable.apply(v,e),head);
      if (stable.validate(combined,settings)) {
        return alternatives(paused ? 'Automatic reconciliation is off.' :
          'The result depends on the order. Choose whether to adjust the current duration.',
          null, apply(proposed,'Apply the adjustment to the current duration'));
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    return alternatives('The combined duration is outside the supported limits.', paused ? null : 'return');
  }
};
export default duration;
