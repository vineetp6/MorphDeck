import type { Format } from './types.js';

function splitName(name: string): { base: string; ext: string } {
  const i = name.lastIndexOf('.');
  if (i <= 0) return { base: name, ext: '' }; // no extension, or dotfile
  return { base: name.slice(0, i), ext: name.slice(i) };
}

/** Base name of the input (last extension removed) plus the target extension. */
export function outputName(inputName: string, target: Format): string {
  return `${splitName(inputName).base}.${target}`;
}

/**
 * Makes names distinct by inserting " (n)" before the extension on collisions.
 * Comparison is case-insensitive (Windows file systems). Order is preserved.
 */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    if (used.has(candidate.toLowerCase())) {
      const { base, ext } = splitName(name);
      let n = 1;
      do {
        candidate = `${base} (${n})${ext}`;
        n++;
      } while (used.has(candidate.toLowerCase()));
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}
