import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface SettingsPaths {
  /** app.getPath('userData') */
  userData: string;
  /** app.getPath('downloads') */
  downloads: string;
}

export interface OutputDirResult {
  dir: string;
  /** Set when the stored directory was unusable and the default was used instead. */
  error?: string;
}

export function settingsFile(paths: SettingsPaths): string {
  return path.join(paths.userData, 'settings.json');
}

/** Resolves when `dir` exists (or can be created) and a file can be written into it. */
export async function checkWritable(dir: string): Promise<void> {
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.access(dir, fs.constants.W_OK);
  const probe = path.join(dir, `.morphdeck-write-test-${randomUUID()}`);
  await fs.promises.writeFile(probe, '');
  await fs.promises.rm(probe, { force: true });
}

async function readStored(paths: SettingsPaths): Promise<string | undefined> {
  try {
    const raw = JSON.parse(await fs.promises.readFile(settingsFile(paths), 'utf8')) as {
      outputDir?: unknown;
    };
    return typeof raw.outputDir === 'string' && raw.outputDir.trim() !== ''
      ? raw.outputDir
      : undefined;
  } catch {
    return undefined;
  }
}

/** Persists the chosen directory. Throws if it is not writable. */
export async function setOutputDir(paths: SettingsPaths, dir: string): Promise<void> {
  const resolved = path.resolve(dir);
  await checkWritable(resolved);
  await fs.promises.mkdir(paths.userData, { recursive: true });
  await fs.promises.writeFile(
    settingsFile(paths),
    JSON.stringify({ outputDir: resolved }, null, 2),
    'utf8',
  );
}

/**
 * Returns the configured Output_Directory (default: Downloads). If the stored
 * directory is not writable, falls back to Downloads and reports an error.
 */
export async function getOutputDir(paths: SettingsPaths): Promise<OutputDirResult> {
  const stored = await readStored(paths);
  const wanted = stored ?? paths.downloads;
  try {
    await checkWritable(wanted);
    return { dir: wanted };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    if (path.resolve(wanted) !== path.resolve(paths.downloads)) {
      try {
        await checkWritable(paths.downloads);
        return {
          dir: paths.downloads,
          error: `Output folder "${wanted}" is not writable (${reason}). Using "${paths.downloads}".`,
        };
      } catch {
        // fall through
      }
    }
    return { dir: paths.downloads, error: `Output folder "${paths.downloads}" is not writable (${reason}).` };
  }
}

/** Returns `name` or `name (n).ext` so that nothing in `dir` is overwritten. */
export async function uniquePath(dir: string, name: string): Promise<string> {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  for (let n = 0; ; n++) {
    const candidate = path.join(dir, n === 0 ? name : `${base} (${n})${ext}`);
    try {
      await fs.promises.access(candidate);
    } catch {
      return candidate;
    }
  }
}

/** Extracts a safe file name from a Content-Disposition header. */
export function filenameFromDisposition(header: string | null | undefined, fallback = 'download'): string {
  let name: string | undefined;
  if (header) {
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/i.exec(header);
    if (star?.[1]) {
      try {
        name = decodeURIComponent(star[1].trim());
      } catch {
        name = undefined;
      }
    }
    if (!name) name = /filename\s*=\s*"([^"]*)"/i.exec(header)?.[1] ?? /filename\s*=\s*([^;]+)/i.exec(header)?.[1]?.trim();
  }
  // strip directory parts and characters invalid on Windows
  const safe = path
    .basename((name ?? '').replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .trim();
  return safe && safe !== '.' && safe !== '..' ? safe : fallback;
}

/** Writes `data` into `dir` under a unique name derived from the header; returns the path. */
export async function saveBuffer(
  dir: string,
  data: Uint8Array,
  contentDisposition: string | null | undefined,
): Promise<string> {
  const name = filenameFromDisposition(contentDisposition);
  for (let attempt = 0; attempt < 20; attempt++) {
    const target = await uniquePath(dir, name);
    try {
      await fs.promises.writeFile(target, data, { flag: 'wx' });
      return target;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  throw new Error('Could not choose a unique file name');
}
