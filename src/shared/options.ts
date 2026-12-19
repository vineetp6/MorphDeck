import type { ConvertOptions } from './types.js';

export type ValidationResult =
  | { ok: true; value: ConvertOptions }
  | { ok: false; errors: string[] };

const NUMERIC_RANGES: Record<string, [number, number]> = {
  quality: [1, 100],
  width: [1, 16384],
  height: [1, 16384],
  svgThreshold: [0, 255],
  svgDetail: [1, 100],
  fontSize: [6, 72],
};

const STRING_MAX = 200;
const STRING_FIELDS = ['title', 'author'];
const PAGE_SIZES = ['A4', 'Letter'];

export function validateOptions(o: unknown): ValidationResult {
  if (o === null || typeof o !== 'object' || Array.isArray(o)) {
    return { ok: false, errors: ['options must be an object'] };
  }
  const input = o as Record<string, unknown>;
  const errors: string[] = [];
  const value: Record<string, unknown> = {};

  for (const key of Object.keys(input)) {
    const v = input[key];
    if (v === undefined) continue; // treated as absent
    if (key in NUMERIC_RANGES) {
      const [min, max] = NUMERIC_RANGES[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        errors.push(`${key} must be a number`);
      } else if (v < min || v > max) {
        errors.push(`${key} must be between ${min} and ${max}`);
      } else {
        value[key] = v;
      }
    } else if (STRING_FIELDS.includes(key)) {
      if (typeof v !== 'string') {
        errors.push(`${key} must be a string`);
      } else if (v.length > STRING_MAX) {
        errors.push(`${key} must be at most ${STRING_MAX} characters`);
      } else {
        value[key] = v;
      }
    } else if (key === 'pageSize') {
      if (typeof v !== 'string' || !PAGE_SIZES.includes(v)) {
        errors.push('pageSize must be A4 or Letter');
      } else {
        value[key] = v;
      }
    } else {
      errors.push(`unknown option: ${key}`);
    }
  }

  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, value: value as ConvertOptions };
}
