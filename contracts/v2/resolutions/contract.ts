import type { DataType, NonEmpty } from '../contract.js';

// Draft declaration in the signed package.json. The six operations and API
// version are unchanged. Omission denotes the original API 2 result format.
export const mergeFormat = 'pims.resolutions.v1';
// Same offers and selection. Opt in only when the host supplies freshness.
export const versionedMergeFormat = 'pims.resolutions.v2';
export type MergeContext = { readonly baseIsCurrent: boolean };
// An additional opt-in. Do not infer this from the shape of an edit.
export const interpretFormat = 'pims.operations.v1';
export type Resolution<E> = { readonly id: string; readonly label: string } & (
  | { readonly kind: 'Apply'; readonly effectiveEdits: readonly E[] }
  // A resolved portion can need no replay edits. The remainder must still
  // be a nonempty proper subset of the original interpreted operations.
  | { readonly kind: 'Partial'; readonly effectiveEdits: readonly E[];
      readonly unresolvedIndices: NonEmpty<number>; readonly reason: string }
  | { readonly kind: 'Return'; readonly reason: string }
);
export type MergeResult<E> = { readonly resolutions: NonEmpty<Resolution<E>> } & (
  | { readonly selectedId: string; readonly reason?: string }
  | { readonly selectedId: null; readonly reason: string }
);
export type ResolutionType<I,V,E,S extends object> = Omit<DataType<I,V,E,S>, 'merge'> & {
  merge(base: V, committed: readonly E[], proposed: NonEmpty<E>, settings: S): MergeResult<E>;
};

export type OrderedType<I,V,E,S extends object> = Omit<ResolutionType<I,V,E,S>, 'interpret'> & {
  interpret(current: V, input: I, settings: S): { readonly operations: NonEmpty<E> };
};
export type VersionedResolutionType<I,V,E,S extends object> = Omit<ResolutionType<I,V,E,S>, 'merge'> & {
  merge(base: V, committedEdits: readonly E[], proposedEdits: NonEmpty<E>, settings: S,
        context: MergeContext): MergeResult<E>;
};
