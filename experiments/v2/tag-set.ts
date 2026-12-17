import original, { type TagSet, type TagEdit, type TagSettings } from '../../types/tag-set.js';
import { dialect, type DataType, type MergeResult, type NonEmpty } from '../../contracts/v2/contract.js';

export interface Settings extends TagSettings {
  allowedTags?: string[] | null;
  atomic?: boolean;
}
const tagSchema = { type: 'string', minLength: 1 };
const validSettings = (s: Settings) => {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  const { atomic, allowedTags, ...limits } = s;
  return original.validate([], limits) && (atomic === undefined || typeof atomic === 'boolean') &&
    (allowedTags == null || (Array.isArray(allowedTags) && new Set(allowedTags).size === allowedTags.length &&
      allowedTags.every(tag => typeof tag === 'string' && tag.length && tag.trim() === tag)));
};
function validate(value: unknown, settings: Settings): value is TagSet {
  return validSettings(settings) && original.validate(value, {}) && Array.isArray(value) &&
    (settings.maxTags === undefined || value.length <= settings.maxTags) &&
    (settings.allowedTags == null || value.every(t => settings.allowedTags!.includes(t)));
}

function describe(settings: Settings) {
  if (!validSettings(settings)) throw new TypeError('Invalid tag settings.');
  const { allowedTags, maxTags } = settings;
  const base = { $schema: dialect, type: 'array', uniqueItems: true } as const;
  if (allowedTags?.length === 0) return { ...base, maxItems: 0, items: false };
  return {
    ...base, ...(maxTags === undefined ? {} : { maxItems: maxTags }),
    items: allowedTags ? { ...tagSchema, enum: [...allowedTags] } : { ...tagSchema }
  };
}

const replay = (base: TagSet, edits: readonly TagEdit[]) => edits.reduce(original.apply, base);
const touches = (e: TagEdit) => [...e.add, ...e.remove];

function merge(base: TagSet, committed: readonly TagEdit[], proposed: NonEmpty<TagEdit>,
               settings: Settings): MergeResult<TagEdit> {
  if (!Array.isArray(committed) || !Array.isArray(proposed) || !proposed.length ||
      !validate(base, settings)) throw new TypeError('Invalid tag request.');
  const head = replay(base, committed);
  if (!validate(head, settings) || !validate(replay(base, proposed), settings)) {
    throw new TypeError('Invalid tag history.');
  }
  if (!committed.length) return { kind: 'Apply', effectiveEdits: proposed };
  const review = (reason: string): MergeResult<TagEdit> => ({ kind: 'NeedsReview', reason });
  if (settings.autoResolveConflicts === false) return review('Automatic reconciliation is off.');

  // A no-op can express intent. Follow all dependencies in either direction,
  // including operations linked indirectly through a compound tag edit.
  const added = new Set(committed.flatMap(e => e.add));
  const removed = new Set(committed.flatMap(e => e.remove));
  const held = new Set<number>();
  const byTag = new Map<string, number[]>();
  proposed.forEach((edit, i) => {
    if (edit.add.some(t => removed.has(t)) || edit.remove.some(t => added.has(t))) held.add(i);
    for (const t of touches(edit)) {
      if (!byTag.has(t)) byTag.set(t, []);
      byTag.get(t)!.push(i);
    }
  });
  for (const i of held) {
    for (const t of touches(proposed[i]!)) {
      for (const j of byTag.get(t) ?? []) held.add(j);
      byTag.delete(t);
    }
  }
  const reason = 'One author kept or added a tag that the other removed.';
  if (held.size && (settings.atomic || held.size === proposed.length)) return review(reason);
  const effectiveEdits = proposed.filter((_, i) => !held.has(i));
  if (!validate(replay(head, effectiveEdits), settings)) return review('The combined tags exceed the field limit.');
  if (!held.size) return { kind: 'Apply', effectiveEdits };
  const indices = [...held].sort((a, b) => a - b);
  return {
    kind: 'Partial', reason,
    effectiveEdits: [effectiveEdits[0]!, ...effectiveEdits.slice(1)],
    unresolvedIndices: [indices[0]!, ...indices.slice(1)]
  };
}

const tags: DataType<string | TagEdit, TagSet, TagEdit, Settings> = {
  ...original,
  settingsSchema: {
    $schema: dialect, ...original.settingsSchema, properties: {
      ...original.settingsSchema.properties, atomic: { type: 'boolean', default: false },
      allowedTags: { type: ['array', 'null'], uniqueItems: true, items: { ...tagSchema, pattern: '^\\S(?:[\\s\\S]*\\S)?$' } }
    }
  },
  describe, validate, merge,
  interpret(current, input, settings) {
    const edit = original.interpret(current, input, {});
    if (!validate(current, settings) || !validate(original.apply(current, edit), settings)) {
      throw new RangeError('Tags violate the configured settings.');
    }
    return edit;
  }
};
export default tags;
