import { isObject, natural, settingsSchema, validSettings } from './contract.js';
import type { DataType, FieldSettings, MergeResult } from './contract.js';

export type Duration = { seconds: number };
export type DurationEdit =
  | { kind: 'SecondsSet'; seconds: number }
  | { kind: 'MinutesAdded'; minutes: number }
  | { kind: 'SecondsAdded'; seconds: number }
  | { kind: 'Multiplied'; factor: number };
export interface DurationSettings extends FieldSettings {
  maxSeconds?: number;
}

function validate(value: unknown, settings: DurationSettings): value is Duration {
  return validSettings(settings, 'maxSeconds') &&
    isObject(value) && Object.keys(value).length === 1 && natural(value.seconds) &&
    (settings.maxSeconds === undefined || value.seconds <= settings.maxSeconds);
}

function parse(text: string): DurationEdit {
  const input = text.trim();
  const factor = /^[*×](\d+)$/.exec(input);
  if (factor) return { kind: 'Multiplied', factor: Number(factor[1]) };

  const match = /^([+-])?(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?$/.exec(input);
  if (!match || !match.slice(2).some(Boolean)) throw new TypeError('Expected hours, minutes or seconds.');
  const [, sign, hours, minutes, seconds] = match;
  const total = Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
  if (!sign) return { kind: 'SecondsSet', seconds: total };
  const direction = sign === '-' && total > 0 ? -1 : 1;
  if (!hours && !seconds) return { kind: 'MinutesAdded', minutes: direction * Number(minutes) };
  return { kind: 'SecondsAdded', seconds: direction * total };
}

function apply(current: Duration, edit: DurationEdit): Duration {
  if (!validate(current, {}) || !isObject(edit) || Object.keys(edit).length !== 2) {
    throw new TypeError('Invalid duration or edit.');
  }
  let seconds: number;
  switch (edit.kind) {
    case 'SecondsSet':
      seconds = edit.seconds;
      break;
    case 'MinutesAdded':
      if (!Number.isSafeInteger(edit.minutes) || !Number.isSafeInteger(edit.minutes * 60)) {
        throw new TypeError('Expected whole minutes.');
      }
      seconds = current.seconds + edit.minutes * 60;
      break;
    case 'SecondsAdded':
      if (!Number.isSafeInteger(edit.seconds)) throw new TypeError('Expected whole seconds.');
      seconds = current.seconds + edit.seconds;
      break;
    case 'Multiplied':
      if (!natural(edit.factor)) throw new TypeError('Expected a nonnegative integer multiplier.');
      seconds = current.seconds * edit.factor;
      break;
    default:
      throw new TypeError('Unknown duration edit.');
  }
  if (!natural(seconds)) throw new RangeError('Duration is outside the supported range.');
  return { seconds };
}

function interpret(current: Duration, input: string | DurationEdit, settings: DurationSettings): DurationEdit {
  const edit = typeof input === 'string' ? parse(input) : input;
  if (!validate(current, settings) || !validate(apply(current, edit), settings)) {
    throw new RangeError('Duration violates field settings.');
  }
  return edit;
}

function diff(previous: Duration, next: Duration): DurationEdit {
  if (!validate(previous, {}) || !validate(next, {})) throw new TypeError('Invalid duration.');
  return { kind: 'SecondsSet', seconds: next.seconds };
}

function merge(base: Duration, left: DurationEdit, right: DurationEdit,
               settings: DurationSettings): MergeResult<DurationEdit> {
  interpret(base, left, settings);
  interpret(base, right, settings);
  const review = (reason: string): MergeResult<DurationEdit> => ({ kind: 'NeedsReview', reason, left, right });
  if (settings.autoResolveConflicts === false) return review('Automatic merging disabled.');
  const additive = (edit: DurationEdit) => edit.kind === 'MinutesAdded' || edit.kind === 'SecondsAdded';
  const compatible = (additive(left) && additive(right)) ||
    (left.kind === 'Multiplied' && right.kind === 'Multiplied') ||
    (left.kind === 'SecondsSet' && right.kind === 'SecondsSet' && left.seconds === right.seconds);
  if (!compatible) return review('Competing duration instructions.');
  try {
    if (validate(apply(apply(base, left), right), settings)) return { kind: 'Apply', edit: right };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return review('Combined duration exceeds the allowed range.');
}

const duration: DataType<string | DurationEdit, Duration, DurationEdit, DurationSettings> = {
  settingsSchema: settingsSchema('maxSeconds'), validate, interpret, apply, diff, merge
};
export default duration;
