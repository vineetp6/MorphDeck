import os from 'node:os';
import type { ConvertOptions, Format, JobStatus } from '../shared/index.js';
import type { TempStore } from './tempStore.js';

export interface Job {
  id: string;
  inputName: string;
  from: Format;
  to: Format;
  options: ConvertOptions;
  status: JobStatus;
  progress: number; // 0..100
  error?: string;
  notices: string[];
  inputPath: string;
  outputPath?: string;
  outputName?: string;
  createdAt: number; // ms epoch
}

export interface RunnerResult {
  outputPath: string;
  outputName?: string;
  notices?: string[];
}

/** Performs the conversion for one Job. May throw or reject. */
export type JobRunner = (job: Job, onProgress: (pct: number) => void) => Promise<RunnerResult>;

export interface JobQueueOptions {
  /** Max Jobs in `converting` at once. Default min(4, cpus). */
  maxConcurrency?: number;
  /** When set, a failed Job's directory (including its input) is removed. */
  tempStore?: Pick<TempStore, 'removeJobDir'>;
  /** Called with the full error for server logging. */
  onError?: (job: Job, err: unknown) => void;
}

export function defaultConcurrency(): number {
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(4, cpus));
}

const MAX_ERROR_LENGTH = 300;
const FALLBACK_ERROR = 'Conversion failed';

function shortMessage(err: unknown): string {
  let msg = '';
  if (err instanceof Error) msg = err.message;
  else if (typeof err === 'string') msg = err;
  msg = msg.split(/\r?\n/)[0]?.trim() ?? '';
  if (!msg) return FALLBACK_ERROR;
  return msg.length > MAX_ERROR_LENGTH ? `${msg.slice(0, MAX_ERROR_LENGTH - 1)}…` : msg;
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

interface Pending {
  job: Job;
  runner: JobRunner;
}

export class JobQueue {
  readonly maxConcurrency: number;
  private readonly jobs = new Map<string, Job>();
  private readonly waiting: Pending[] = [];
  private readonly tempStore: Pick<TempStore, 'removeJobDir'> | undefined;
  private readonly onError: ((job: Job, err: unknown) => void) | undefined;
  private running = 0;
  private idleWaiters: Array<() => void> = [];

  constructor(opts: JobQueueOptions = {}) {
    const c = opts.maxConcurrency;
    this.maxConcurrency = c !== undefined && Number.isInteger(c) && c >= 1 ? c : defaultConcurrency();
    this.tempStore = opts.tempStore;
    this.onError = opts.onError;
  }

  /** Registers the Job as pending and schedules it. Returns the stored Job. */
  enqueue(job: Job, runner: JobRunner): Job {
    if (this.jobs.has(job.id)) throw new Error(`Job already exists: ${job.id}`);
    job.status = 'pending';
    job.progress = 0;
    this.jobs.set(job.id, job);
    this.waiting.push({ job, runner });
    this.pump();
    return job;
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  delete(id: string): boolean {
    const idx = this.waiting.findIndex((p) => p.job.id === id);
    if (idx >= 0) this.waiting.splice(idx, 1);
    return this.jobs.delete(id);
  }

  list(): Job[] {
    return [...this.jobs.values()];
  }

  /** Number of Jobs currently converting. */
  get activeCount(): number {
    return this.running;
  }

  /** Resolves when no Job is pending or converting. */
  onIdle(): Promise<void> {
    if (this.running === 0 && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    while (this.running < this.maxConcurrency && this.waiting.length > 0) {
      const next = this.waiting.shift()!;
      this.running++;
      void this.execute(next).finally(() => {
        this.running--;
        this.pump();
        if (this.running === 0 && this.waiting.length === 0) {
          const ws = this.idleWaiters;
          this.idleWaiters = [];
          for (const w of ws) w();
        }
      });
    }
  }

  private async execute({ job, runner }: Pending): Promise<void> {
    job.status = 'converting';
    try {
      const result = await runner(job, (pct) => {
        if (job.status === 'converting') job.progress = clampPct(pct);
      });
      job.outputPath = result.outputPath;
      if (result.outputName !== undefined) job.outputName = result.outputName;
      job.notices = result.notices ?? [];
      job.progress = 100;
      job.status = 'done';
    } catch (err) {
      job.error = shortMessage(err);
      job.status = 'error';
      try {
        this.onError?.(job, err);
      } catch {
        // logging must not affect the Job
      }
      try {
        await this.tempStore?.removeJobDir(job.id);
      } catch {
        // best effort; the sweeper removes leftovers
      }
    }
  }
}
