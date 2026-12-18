import assert from 'node:assert/strict';
import type { DataType } from '../contracts/v2/contract.js';

export function exercise(name: string, type: DataType<unknown, unknown, unknown, object>) {
  const duration = name === 'duration';
  const base = duration ? { seconds: 900 } : ['bug'];
  const input = duration ? '+15m' : 'urgent';
  const expected = duration ? { seconds: 1800 } : ['bug', 'urgent'];
  assert.equal(type.describe({}).type, duration ? 'object' : 'array');
  assert.equal(type.validate(base, {}), true);
  const edit = type.interpret(base, input, {});
  assert.deepEqual(type.apply(base, edit), expected);
  assert.deepEqual(type.apply(base, type.diff(base, expected)), expected);
  assert.deepEqual(type.merge(base, [], [edit], {}), { kind: 'Apply', effectiveEdits: [edit] });
}
