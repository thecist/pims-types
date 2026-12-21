// Positions are Unicode code points in the value immediately before this operation.
export type Edit =
  | { kind: 'insert'; at: number; text: string }
  | { kind: 'delete'; start: number; end: number }
  | { kind: 'replace'; start: number; end: number; text: string }
  | { kind: 'append'; text: string }
  | { kind: 'prepend'; text: string };

export interface Settings {
  minLength?: number;
  maxLength?: number;
  allowNewlines?: boolean;
  autoResolveConflicts?: boolean;
}

const limit = 65536;
const bound = { type: 'integer', minimum: 0, maximum: limit } as const;
export const properties = {
  minLength: { ...bound, default: 0 },
  maxLength: { ...bound, default: limit },
  allowNewlines: { type: 'boolean', default: true },
  autoResolveConflicts: { type: 'boolean', default: false }
};

const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const index = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export function validSettings(s: Settings): boolean {
  return object(s) && Object.keys(s).every(k => {
    const v = s[k];
    switch (k) {
      case 'minLength': case 'maxLength': return index(v) && v <= limit;
      case 'autoResolveConflicts': case 'allowNewlines': return typeof v === 'boolean';
      default: return false;
    }
  }) && (s.minLength ?? 0) <= (s.maxLength ?? limit);
}

// With the u flag, paired surrogates are a single supplementary character.
const unpaired = /[\uD800-\uDFFF]/u;
const singleLineForbidden = /[\uD800-\uDFFF\r\n\u0085\u2028\u2029]/u;
const forbidden = (s: Settings) => s.allowNewlines === false ? singleLineForbidden : unpaired;

export function constraints(s: Settings) {
  if (!validSettings(s)) throw new TypeError('Invalid String settings.');
  return {
    type: 'string', minLength: s.minLength ?? 0, maxLength: s.maxLength ?? limit,
    not: { type: 'string', pattern: forbidden(s).source }
  };
}

export function lengthOf(value: string) {
  // Each valid pair contributes one excess UTF-16 unit.
  return value.replace(/[\uD800-\uDBFF]/g, '').length;
}

export function validate(value: unknown, settings: Settings): boolean {
  if (typeof value !== 'string' || !validSettings(settings) || forbidden(settings).test(value)) return false;
  const n = lengthOf(value);
  return n >= (settings.minLength ?? 0) && n <= (settings.maxLength ?? limit);
}

function checkText(text: unknown): asserts text is string {
  if (typeof text !== 'string' || unpaired.test(text)) throw new TypeError('Expected a Unicode string.');
}

export type Span = { start: number; end: number; text: string };

export function span(edit: Edit, length: number): Span {
  if (object(edit)) {
    const keys = Object.keys(edit).length;
    switch (edit.kind) {
      case 'append': case 'prepend': case 'insert': {
        const at = edit.kind === 'insert' ? edit.at : edit.kind === 'append' ? length : 0;
        if (keys !== (edit.kind === 'insert' ? 3 : 2) || !index(at) || at > length) break;
        checkText(edit.text);
        return { start: at, end: at, text: edit.text };
      }
      case 'delete': case 'replace': {
        const { start, end } = edit;
        if (keys !== (edit.kind === 'delete' ? 3 : 4) || !index(start) || !index(end) ||
            end <= start || end > length) break;
        const text = edit.kind === 'delete' ? '' : edit.text;
        checkText(text);
        return { start, end, text };
      }
    }
  }
  throw new RangeError('Invalid String edit or code point range.');
}

export function spliceEdit(start: number, end: number, text: string): Edit {
  if (start === end) return { kind: 'insert', at: start, text };
  return text ? { kind: 'replace', start, end, text } : { kind: 'delete', start, end };
}

export function slice(value: string, start: number, end?: number): string {
  if (!/[\uD800-\uDBFF]/.test(value)) return value.slice(start, end);
  let offset = 0;
  function advance(to: number) {
    while (to-- > 0) offset += value.codePointAt(offset)! > 0xffff ? 2 : 1;
    return offset;
  }
  const from = advance(start);
  return value.slice(from, end === undefined ? undefined : advance(end - start));
}

export function apply(value: string, edit: Edit): string {
  checkText(value);
  const { start, end, text } = span(edit, lengthOf(value));
  return slice(value, 0, start) + text + slice(value, end);
}

export function interpret(value: string, input: Edit, settings: Settings): Edit {
  if (!validate(value, settings) || !validate(apply(value, input), settings)) {
    throw new RangeError('String violates the field settings.');
  }
  return { ...input };
}

// Snapshot conversion only. Merge always uses the submitted operations.
export function diff(previous: string, next: string): Edit {
  checkText(previous);
  checkText(next);
  const a = [...previous], b = [...next];
  let i = 0, j = a.length, k = b.length;
  while (i < j && i < k && a[i] === b[i]) i++;
  while (j > i && k > i && a[j - 1] === b[k - 1]) { j--; k--; }
  return spliceEdit(i, j, b.slice(i, k).join(''));
}
