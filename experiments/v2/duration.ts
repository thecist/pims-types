// Experimental only. Reuse the exact value operations without changing the 1.0.0 entry.
import original, { type Duration, type DurationEdit, type DurationSettings } from '../../types/duration.js';
import { dialect, type DataType, type MergeResult, type NonEmpty } from '../../contracts/v2/contract.js';

const additive = (e: DurationEdit) => e.kind === 'MinutesAdded' || e.kind === 'SecondsAdded';
const replay = (base: Duration, edits: readonly DurationEdit[]) => edits.reduce(original.apply, base);

function merge(base: Duration, committed: readonly DurationEdit[], proposed: NonEmpty<DurationEdit>,
               settings: DurationSettings): MergeResult<DurationEdit> {
  if (!Array.isArray(committed) || !Array.isArray(proposed) || !proposed.length ||
      !original.validate(base, settings)) throw new TypeError('Invalid duration request.');
  const head = replay(base, committed);
  if (!original.validate(head, settings) || !original.validate(replay(base, proposed), settings)) {
    throw new TypeError('Invalid duration history.');
  }
  const accept = (effectiveEdits: readonly DurationEdit[]): MergeResult<DurationEdit> =>
    ({ kind: 'Apply', effectiveEdits });
  const review = (reason: string): MergeResult<DurationEdit> => ({ kind: 'NeedsReview', reason });
  if (!committed.length) return accept(proposed);
  if (settings.autoResolveConflicts === false) return review('Automatic reconciliation is off.');
  const operations = [...committed, ...proposed];
  if (operations.every(e => e.kind === 'SecondsSet' && e.seconds === head.seconds)) return accept([]);

  // Replaying on the head can underflow, overflow or exceed a configured maximum.
  // The two independently valid histories are still available for review.
  try {
    if (!original.validate(replay(head, proposed), settings)) return review('The combined duration exceeds the limit.');
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return review('The combined duration is outside the supported range.');
  }
  if (operations.every(additive) || operations.every(e => e.kind === 'Multiplied')) return accept(proposed);
  if (committed.some(e => e.kind === 'Multiplied') && proposed.every(additive)) {
    return {
      kind: 'NeedsReview', reason: 'The shared duration was multiplied. Decide whether to apply the adjustment afterwards.',
      choices: [
        { id: 'keep', label: 'Keep the shared duration', effectiveEdits: [] },
        { id: 'add', label: 'Apply the adjustment to the shared duration', effectiveEdits: proposed }
      ]
    };
  }
  return review('These instructions depend on the order in which they run.');
}

const duration: DataType<string | DurationEdit, Duration, DurationEdit, DurationSettings> = {
  ...original,
  settingsSchema: { $schema: dialect, ...original.settingsSchema },
  describe(settings) {
    if (!original.validate({ seconds: 0 }, settings)) throw new TypeError('Invalid duration settings.');
    return {
      $schema: dialect, type: 'object', required: ['seconds'], additionalProperties: false,
      properties: { seconds: { type: 'integer', minimum: 0, maximum: settings.maxSeconds ?? Number.MAX_SAFE_INTEGER } }
    };
  },
  merge
};
export default duration;
