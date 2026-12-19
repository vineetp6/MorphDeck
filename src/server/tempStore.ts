import * as fsSync from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_MAX_AGE_MS = 3_600_000;
export const DEFAULT_SWEEP_INTERVAL_MS = 300_000;

export class TempStore {
  readonly root: string;
  private timer: NodeJS.Timeout | undefined;

  constructor(root: string = path.join(os.tmpdir(), 'morphdeck')) {
    this.root = root;
  }

  /** Removes leftovers from earlier runs, then creates an empty root. */
  async init(): Promise<void> {
    await fs.rm(this.root, { recursive: true, force: true });
    await fs.mkdir(this.root, { recursive: true });
  }

  private jobPath(id: string): string {
    if (!id || id !== path.basename(id) || id === '.' || id === '..') {
      throw new Error(`Invalid job id: ${id}`);
    }
    return path.join(this.root, id);
  }

  async createJobDir(id: string): Promise<string> {
    const dir = this.jobPath(id);
    await fs.mkdir(dir, { recursive: true });
    return dir;
  }

  async removeJobDir(id: string): Promise<void> {
    await fs.rm(this.jobPath(id), { recursive: true, force: true });
  }

  /**
   * Deletes entries whose mtime is strictly older than maxAgeMs.
   * Returns the names of removed entries.
   */
  async sweep(now: number = Date.now(), maxAgeMs: number = DEFAULT_MAX_AGE_MS): Promise<string[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.root);
    } catch {
      return [];
    }
    const removed: string[] = [];
    for (const name of names) {
      const full = path.join(this.root, name);
      try {
        const st = await fs.stat(full);
        if (now - st.mtimeMs > maxAgeMs) {
          await fs.rm(full, { recursive: true, force: true });
          removed.push(name);
        }
      } catch {
        // entry vanished or could not be removed; skip
      }
    }
    return removed;
  }

  startSweeper(intervalMs: number = DEFAULT_SWEEP_INTERVAL_MS): void {
    this.stop();
    this.timer = setInterval(() => {
      void this.sweep().catch(() => undefined);
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** Stops the sweeper and removes the whole store (shutdown). */
  async cleanupAll(): Promise<void> {
    this.stop();
    await fs.rm(this.root, { recursive: true, force: true });
  }

  /** Synchronous variant for the process 'exit' event. */
  cleanupAllSync(): void {
    this.stop();
    try {
      fsSync.rmSync(this.root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  /** Registers SIGINT/SIGTERM/exit hooks that clean up the store. Returns an unregister function. */
  registerShutdownHooks(): () => void {
    const onSignal = (signal: NodeJS.Signals) => {
      this.cleanupAllSync();
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      // Preserve default termination behavior if no other handlers remain.
      if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
    };
    const onSigint = () => onSignal('SIGINT');
    const onSigterm = () => onSignal('SIGTERM');
    const onExit = () => this.cleanupAllSync();
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
    process.on('exit', onExit);
    return () => {
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      process.removeListener('exit', onExit);
    };
  }
}
