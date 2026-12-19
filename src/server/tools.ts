import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';

/** Paths of detected external tools; null/undefined means not available. */
export interface ToolInfo {
  libreoffice?: string | null;
  pdf2docx?: string | null;
}

const isWin = process.platform === 'win32';
const SOFFICE = isWin ? 'soffice.exe' : 'soffice';

let overrides: ToolInfo | null = null;
const cache: ToolInfo = {};

/** Test hook: force detection results. Pass null to clear overrides and the cache. */
export function setToolOverrides(o: ToolInfo | null): void {
  overrides = o;
  delete cache.libreoffice;
  delete cache.pdf2docx;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function firstExisting(candidates: string[]): Promise<string | null> {
  for (const c of candidates) {
    if (await exists(c)) return c;
  }
  return null;
}

function findLibreOffice(): Promise<string | null> {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const candidates = dirs.map((d) => path.join(d, SOFFICE));
  if (isWin) {
    candidates.push(
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    );
  }
  return firstExisting(candidates);
}

function findPdf2docx(): Promise<string | null> {
  const name = isWin ? 'pdf2docx.exe' : 'pdf2docx';
  const candidates: string[] = [];
  const res = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (res) candidates.push(path.join(res, 'sidecar', name), path.join(res, 'resources', 'sidecar', name));
  candidates.push(path.resolve('resources', 'sidecar', name));
  return firstExisting(candidates);
}

/** Detects external tools. Never throws. Positive results are cached; absent tools are re-checked on each call. */
export async function detectTools(): Promise<ToolInfo> {
  try {
    if (overrides) return { ...overrides };
    if (!cache.libreoffice) {
      const p = await findLibreOffice().catch(() => null);
      if (p) cache.libreoffice = p;
    }
    if (!cache.pdf2docx) {
      const p = await findPdf2docx().catch(() => null);
      if (p) cache.pdf2docx = p;
    }
    return { libreoffice: cache.libreoffice ?? null, pdf2docx: cache.pdf2docx ?? null };
  } catch {
    return { libreoffice: null, pdf2docx: null };
  }
}

/** Runs an executable with an argument array (no shell). Rejects on failure or timeout. */
export function runTool(
  cmd: string,
  args: string[],
  timeoutMs = 120000,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const e = err as Error & { killed?: boolean };
          if (e.killed) e.message = `${cmd} timed out after ${timeoutMs}ms`;
          reject(e);
        } else {
          resolve({ stdout: String(stdout), stderr: String(stderr) });
        }
      },
    );
  });
}
