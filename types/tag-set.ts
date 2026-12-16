import { isObject, settingsSchema, validSettings } from './contract.js';
import type { DataType, FieldSettings, MergeResult } from './contract.js';

export type TagSet = string[];
export type TagEdit = { kind: 'TagsChanged'; add: string[]; remove: string[] };
export interface TagSettings extends FieldSettings {
  maxTags?: number;
}

function canonical(value: unknown): value is TagSet {
  if (!Array.isArray(value)) return false;
  let previous = '';
  for (const tag of value) {
    if (typeof tag !== 'string' || !tag || tag.trim() !== tag || tag <= previous) return false;
    previous = tag;
  }
  return true;
}

function validate(value: unknown, settings: TagSettings): value is TagSet {
  return validSettings(settings, 'maxTags') && canonical(value) &&
    (settings.maxTags === undefined || value.length <= settings.maxTags);
}

function intersects(first: TagSet, second: TagSet): boolean {
  const tags = new Set(first);
  return second.some(tag => tags.has(tag));
}

function apply(current: TagSet, edit: TagEdit): TagSet {
  if (!canonical(current) || !isObject(edit) || Object.keys(edit).length !== 3 ||
      edit.kind !== 'TagsChanged' || !canonical(edit.add) || !canonical(edit.remove) ||
      intersects(edit.add, edit.remove)) {
    throw new TypeError('Expected a sorted tag set and disjoint, sorted tag changes.');
  }
  const tags = new Set(current);
  for (const tag of edit.remove) tags.delete(tag);
  for (const tag of edit.add) tags.add(tag);
  return [...tags].sort();
}

function interpret(current: TagSet, input: string | TagEdit, settings: TagSettings): TagEdit {
  const edit: TagEdit = typeof input === 'string'
    ? { kind: 'TagsChanged', add: [input.trim()], remove: [] }
    : input;
  if (!validate(current, settings) || !validate(apply(current, edit), settings)) {
    throw new RangeError('Tags violate field settings.');
  }
  return edit;
}

function diff(previous: TagSet, next: TagSet): TagEdit {
  if (!canonical(previous) || !canonical(next)) throw new TypeError('Invalid tag set.');
  const before = new Set(previous);
  const after = new Set(next);
  return {
    kind: 'TagsChanged',
    add: next.filter(tag => !before.has(tag)),
    remove: previous.filter(tag => !after.has(tag))
  };
}

function merge(base: TagSet, left: TagEdit, right: TagEdit, settings: TagSettings): MergeResult<TagEdit> {
  interpret(base, left, settings);
  interpret(base, right, settings);
  const review = (reason: string): MergeResult<TagEdit> => ({ kind: 'NeedsReview', reason, left, right });
  if (settings.autoResolveConflicts === false) return review('Automatic merging disabled.');
  if (intersects(left.add, right.remove) || intersects(left.remove, right.add)) {
    return review('The same tag was added and removed.');
  }
  if (!validate(apply(apply(base, left), right), settings)) return review('Combined tags exceed maxTags.');
  return { kind: 'Apply', edit: right };
}

const tagSet: DataType<string | TagEdit, TagSet, TagEdit, TagSettings> = {
  settingsSchema: settingsSchema('maxTags'), validate, interpret, apply, diff, merge
};
export default tagSet;
