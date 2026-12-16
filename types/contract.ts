export interface FieldSettings {
  autoResolveConflicts?: boolean;
}

export type MergeResult<Edit> =
  | { kind: 'Apply'; edit: Edit }
  | { kind: 'NeedsReview'; reason: string; left: Edit; right: Edit };

export interface DataType<Input, Value, Edit, Settings> {
  settingsSchema: { type: 'object'; properties: Record<string, unknown>; additionalProperties: boolean };
  validate(value: unknown, settings: Settings): boolean;
  interpret(current: Value, input: Input, settings: Settings): Edit;
  apply(current: Value, edit: Edit): Value;
  diff(previous: Value, next: Value): Edit;
  merge(base: Value, left: Edit, right: Edit, settings: Settings): MergeResult<Edit>;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function settingsSchema(limit: string) {
  return {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      [limit]: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      autoResolveConflicts: { type: 'boolean', default: true }
    }
  };
}

export function validSettings(settings: unknown, limit: string): boolean {
  return isObject(settings) && Object.keys(settings).every(key =>
    key === limit ? natural(settings[key]) :
      key === 'autoResolveConflicts' && typeof settings[key] === 'boolean'
  );
}
