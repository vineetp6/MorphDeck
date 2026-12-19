import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultConcurrency } from './jobs.js';

export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 3001;
export const DEFAULT_MAX_UPLOAD_MB = 200;

function positiveInt(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

export function maxUploadMb(env: NodeJS.ProcessEnv = process.env): number {
  return positiveInt(env.MAX_UPLOAD_MB) ?? DEFAULT_MAX_UPLOAD_MB;
}

export function maxConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  return positiveInt(env.MAX_CONCURRENCY) ?? defaultConcurrency();
}

/** Port from MORPHDECK_PORT (0 allowed for an ephemeral port), default 3001. */
export function serverPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MORPHDECK_PORT;
  if (raw !== undefined && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= 65535) return n;
  }
  return DEFAULT_PORT;
}

/** dist/renderer relative to this module (works from src/server and dist/server). */
export function defaultStaticDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', '..', 'dist', 'renderer');
}

export function resolveStaticDir(override?: string, env: NodeJS.ProcessEnv = process.env): string {
  const chosen = override ?? env.MORPHDECK_STATIC_DIR;
  return chosen ? path.resolve(chosen) : defaultStaticDir();
}
