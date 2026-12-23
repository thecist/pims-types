import { dialect, type DataType, type MergeResult, type NonEmpty } from '../../contracts/v2/contract.js';
import {
  apply, constraints, diff, interpret, lengthOf, properties, slice, span, spliceEdit, validate,
  type Edit, type Settings, type Span
} from '../../types/string.js';

// Project both logs onto their common base. Gaps between changes still refer to
// the original characters, even if the string contains many identical copies.
type Change = Span & { edge?: 'append' | 'prepend' };
const width = (c: Span) => c.end - c.start;
const shift = (c: Span) => lengthOf(c.text) - width(c);

function project(size: number, edits: readonly Edit[]): Change[] {
  let current = size;
  const changes: Change[] = [];
  for (const edit of edits) {
    const { start, end, text } = span(edit, current);
    current += lengthOf(text) - (end - start);
    if (start === end && !text) continue;
    if (edit.kind === 'append' || edit.kind === 'prepend') {
      const at = edit.kind === 'append' ? size : 0;
      const change = { start: at, end: at, text, edge: edit.kind };
      if (edit.kind === 'append') changes.push(change);
      else changes.unshift(change);
      continue;
    }

    // Earlier operations on this branch may have inserted text inside the
    // selected range. A cut through an insertion keeps the unselected ends.
    let offset = 0, i = 0;
    for (; i < changes.length; i++) {
      const c = changes[i]!;
      const stop = c.start + offset + lengthOf(c.text);
      // A deletion ends at this gap. Keep it separate from a subsequent
      // insertion so an intervening committed edit can still target the gap.
      if (stop > start) break;
      offset += shift(c);
    }
    let from = start - offset, to = end - offset;
    let prefix = '', suffix = '', j = i;
    for (; j < changes.length; j++) {
      const c = changes[j]!;
      const pos = c.start + offset;
      if (pos >= end) break;
      if (pos < start) {
        from = c.start;
        prefix = slice(c.text, 0, start - pos);
      }
      if (pos + lengthOf(c.text) > end) {
        suffix = slice(c.text, end - pos);
        to = c.end;
        j++;
        break;
      }
      offset += shift(c);
      to = end - offset;
    }
    const replacement: Change = { start: from, end: to, text: prefix + text + suffix };
    const prior = changes[i];
    if (j === i + 1 && prior?.edge && prior.start === from && prior.end === to) replacement.edge = prior.edge;
    if (from === to && !replacement.text) changes.splice(i, j - i);
    else changes.splice(i, j - i, replacement);
  }
  return changes;
}

// Index the common base once. Repeatedly scanning to a distant offset for
// each edit can exhaust the host's execution budget on supplementary text.
function indexBase(text: string) {
  if (!/[\uD800-\uDBFF]/.test(text)) return text;
  const offsets = [0];
  for (let i = 0; i < text.length;) {
    i += text.codePointAt(i)! > 0xffff ? 2 : 1;
    offsets.push(i);
  }
  return {
    length: offsets.length - 1,
    slice: (a: number, b: number) => text.slice(offsets[a], offsets[b])
  };
}
type Base = ReturnType<typeof indexBase>;

function render(base: Base, changes: Change[], start: number, end: number): string {
  const parts = [];
  for (const c of changes) {
    if (c.start < start || c.end > end || c.end < c.start) throw new RangeError('Invalid transformed range.');
    if (c.start > start) parts.push(base.slice(start, c.start));
    parts.push(c.text);
    start = c.end;
  }
  parts.push(base.slice(start, end));
  return parts.join('');
}

const overlap = (a: Change, b: Change) => a.start < b.end && b.start < a.end;
const same = (a: Change, b: Change) =>
  a.start === b.start && a.end === b.end && a.text === b.text && width(a) > 0;

// Transform by operation, in commit order. An insertion before the selected
// text moves both ends. An insertion at the far boundary stays outside it.
// An append follows the live end. A positional insertion at the former end
// stays before a concurrent append. Ordinary ties put committed text first.
function through(p: Change, c: Change, delta: number, beforeTie: boolean): Change {
  const moved = () => ({ ...p, start: p.start + delta, end: p.end + delta });
  if (!width(c) && c.start === p.start) {
    return !width(p) && beforeTie ? p : moved();
  }
  if (p.end <= c.start) return p;
  if (p.start >= c.end) return moved();

  // A whole selection covers the whole earlier replacement. A narrower
  // edit keeps its local offsets, bounded by the end of the new text.
  const inside = (point: number) => Math.min(point, c.end + delta);
  const start = p.start <= c.start ? p.start : inside(p.start);
  const end = p.end > c.end || (p.end === c.end && p.start <= c.start)
    ? p.end + delta : inside(p.end);
  return { ...p, start, end };
}

// For the alternative that favors committed text, keep only the independent
// parts of the incoming change. A deletion or a shorter replacement may have
// no characters left at an old offset. Never spill into the following text.
function independent(p: Change, c: Change): Change[] {
  if (!width(p)) return [];
  const outside: Change[] = [];
  const text = indexBase(p.text);
  if (p.start < c.start) {
    outside.push({ start: p.start, end: c.start, text: text.slice(0, Math.min(c.start - p.start, text.length)) });
  }
  if (p.end > c.end) {
    outside.push({ start: c.end, end: p.end, text: text.slice(Math.min(c.end - p.start, text.length), text.length) });
  }
  return outside;
}

function transform(size: number, log: readonly Edit[], changes: Change[], preferIncoming: boolean) {
  let conflict = false;
  for (const edit of log) {
    const c: Change = span(edit, size);
    if (edit.kind === 'append' || edit.kind === 'prepend') c.edge = edit.kind;
    const delta = shift(c);
    size += delta;
    if (!width(c) && !c.text) continue;
    // A position inside or beyond a previous prepend/append moves with it.
    // Place a concurrent insertion at one boundary in this ordered group.
    let boundary = 0;
    if (!width(c)) {
      if (c.edge === 'append') {
        const firstAppend = changes.findIndex(p => p.edge === 'append');
        boundary = firstAppend === -1 ? changes.length : firstAppend;
      } else if (c.start === 0) {
        boundary = changes.findLastIndex(p => p.edge === 'prepend') + 1;
      }
    }
    const next: Change[] = [];
    for (const [i, p] of changes.entries()) {
      const clashes = overlap(p, c) && !same(p, c) && Boolean(p.text || c.text);
      if (clashes) conflict = true;
      for (const part of clashes && !preferIncoming ? independent(p, c) : [p]) {
        const moved = through(part, c, delta, i < boundary);
        if (width(moved) || moved.text) next.push(moved);
      }
    }
    changes = next;
  }
  return { changes, conflict };
}

// The transformed ranges refer to the head. Each emitted edit must instead
// address the value immediately after all preceding effective edits.
function effective(head: Base, changes: Change[]): Edit[] {
  const edits: Edit[] = [];
  let delta = 0;
  for (const c of changes) {
    if (head.slice(c.start, c.end) === c.text) continue;
    const start = c.start + delta;
    if (c.edge === 'append' && c.start === head.length) edits.push({ kind: 'append', text: c.text });
    else if (c.edge === 'prepend' && start === 0) edits.push({ kind: 'prepend', text: c.text });
    else edits.push(spliceEdit(start, c.end + delta, c.text));
    delta += shift(c);
  }
  return edits;
}

// Internal to the String implementations. The caller has already validated
// both full branches. After omitting displaced work a subset need not fit
// the old document on its own. Only its result on the real head is stored.
export function projectOntoHead(base:string, committed:readonly Edit[], settings:Settings) {
  const source=indexBase(base);
  const current=render(source,project(source.length,committed),0,source.length);
  if (!validate(current,settings)) throw new RangeError('Invalid String history.');
  const head=indexBase(current);
  const ranges=(edits:readonly Edit[])=>
    transform(source.length,committed,project(source.length,edits),true).changes;
  return {
    // A single group can exceed the limit on its own. Measure its ranges
    // without constructing a new document or treating it as a valid write.
    growth(edits:readonly Edit[]) {
      return ranges(edits).reduce((n,change)=>n+shift(change),0);
    },
    candidate(edits:readonly Edit[]) {
      const changes=ranges(edits);
      if (!validate(render(head,changes,0,head.length),settings)) return;
      return effective(head,changes);
    }
  };
}

function merge(base: string, committed: readonly Edit[], proposed: NonEmpty<Edit>,
               settings: Settings): MergeResult<Edit> {
  if (!Array.isArray(committed) || !Array.isArray(proposed) || !proposed.length || !validate(base, settings)) {
    throw new TypeError('Invalid String request.');
  }
  const source = indexBase(base);
  const incoming = project(source.length, proposed);
  const current = render(source, project(source.length, committed), 0, source.length);
  if (!validate(current, settings) || !validate(render(source, incoming, 0, source.length), settings)) {
    throw new RangeError('Invalid String history.');
  }
  if (!committed.length) return { kind: 'Apply', effectiveEdits: proposed };

  const head = indexBase(current);
  const preferred = transform(source.length, committed, incoming, true);
  const candidate = ({ changes }: ReturnType<typeof transform>) =>
    validate(render(head, changes, 0, head.length), settings) ? effective(head, changes) : undefined;
  const take = candidate(preferred);
  if (!take) {
    return { kind: 'NeedsReview', reason: 'The combined text violates the length limits. Return it for revision.' };
  }
  if (!preferred.conflict || settings.autoResolveConflicts) return { kind: 'Apply', effectiveEdits: take };
  const keep = candidate(transform(source.length, committed, incoming, false));
  const reason = 'Edits overlap. Choose which text to keep in the contested ranges.';
  return {
    kind: 'NeedsReview', reason,
    choices: [
      { id: 'incoming', label: 'Use incoming text in conflicts', effectiveEdits: take },
      ...(keep ? [{ id: 'current', label: 'Use current text in conflicts', effectiveEdits: keep }] : [])
    ]
  };
}

const string: DataType<Edit, string, Edit, Settings> = {
  settingsSchema: { $schema: dialect, type: 'object', additionalProperties: false, properties },
  describe: settings => ({ $schema: dialect, ...constraints(settings) }),
  validate, interpret, apply, diff, merge
};
export default string;
