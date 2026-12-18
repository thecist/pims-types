export interface FieldSettings {
  autoResolveConflicts?: boolean;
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
