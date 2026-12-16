// Authoring aid for the draft JSON contract. No renderer or runtime dependencies.
export const apiVersion = '2.0.0-draft.1';
export const dialect = 'https://json-schema.org/draft/2020-12/schema';
export type Schema = { readonly $schema: typeof dialect; readonly [keyword: string]: unknown };
export type NonEmpty<T> = readonly [T, ...T[]];

export interface MergeRequest<Value, Edit, Settings extends object> {
  readonly base: Value;
  readonly committedEdits: readonly Edit[];
  readonly proposedEdits: NonEmpty<Edit>;
  readonly settings: Settings;
}

export interface Choice<Edit> {
  readonly id: string;
  readonly label: string;
  readonly effectiveEdits: readonly Edit[];
}

export type MergeResult<Edit> =
  | { readonly kind: 'Apply'; readonly effectiveEdits: readonly Edit[] }
  | {
      readonly kind: 'Partial';
      readonly effectiveEdits: NonEmpty<Edit>;
      /** Zero-based positions in the complete, immutable proposedEdits sequence. */
      readonly unresolvedIndices: NonEmpty<number>;
      readonly reason: string;
    }
  | { readonly kind: 'NeedsReview'; readonly reason: string; readonly choices?: NonEmpty<Choice<Edit>> };

export interface DataType<Input, Value, Edit, Settings extends object> {
  readonly settingsSchema: Schema & { readonly type: 'object' };
  describe(settings: Settings): Schema;
  validate(value: unknown, settings: Settings): boolean;
  interpret(current: Value, input: Input, settings: Settings): Edit;
  apply(current: Value, edit: Edit): Value;
  diff(previous: Value, next: Value): Edit;
  merge(base: Value, committedEdits: readonly Edit[], proposedEdits: NonEmpty<Edit>,
        settings: Settings): MergeResult<Edit>;
}
