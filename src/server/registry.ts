import type { ConvertOptions, Format } from '../shared/index.js';
import { PAIRS, RASTER, TARGETS, targetsFor, detectFormat } from '../shared/formats.js';

export { PAIRS, RASTER, targetsFor, detectFormat };

import type { ToolInfo } from './tools.js';

export type { ToolInfo };

export interface ConvertContext {
  inputPath: string;
  outputDir: string;
  options: ConvertOptions;
  onProgress(pct: number): void;
  tools: ToolInfo;
}

export interface ConvertResult {
  outputPath: string;
  notices: string[];
}

export interface ConverterEntry {
  from: Format;
  to: Format;
  run(ctx: ConvertContext): Promise<ConvertResult>;
}

const entries = new Map<string, ConverterEntry>();
const key = (from: Format, to: Format): string => `${from}>${to}`;

/** Register a converter implementation. The pair must exist in PAIRS. */
export function register(entry: ConverterEntry): void {
  if (!(TARGETS.get(entry.from) ?? []).includes(entry.to)) {
    throw new Error(`Unsupported conversion pair: ${entry.from} -> ${entry.to}`);
  }
  entries.set(key(entry.from, entry.to), entry);
}

export const registerConverter = register;

/** The registered implementation for a pair, if any. */
export function lookup(from: Format, to: Format): ConverterEntry | undefined {
  return entries.get(key(from, to));
}

/** Whether (from, to) is a supported pair, regardless of registration. */
export function isSupportedPair(from: Format, to: Format): boolean {
  return (TARGETS.get(from) ?? []).includes(to);
}

