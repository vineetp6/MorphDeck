import path from 'node:path';
import { uniqueNames } from '../shared/index.js';
import type { Job } from './jobs.js';

export interface ZipEntry {
  jobId: string;
  /** Unique name inside the archive. */
  name: string;
  /** Absolute path of the file to add. */
  filePath: string;
}

/** Display name of a done Job's output. */
export function jobOutputName(job: Pick<Job, 'outputName' | 'outputPath'>): string {
  return job.outputName ?? path.basename(job.outputPath ?? 'output');
}

/**
 * Pure: selects done Jobs that have an output file and assigns unique archive names.
 * Jobs that are not done are skipped. Duplicate job ids are included once. Order is preserved.
 */
export function buildZipEntries(
  jobs: Array<Pick<Job, 'id' | 'status' | 'outputName' | 'outputPath'>>,
): ZipEntry[] {
  const seen = new Set<string>();
  const done = jobs.filter((j) => {
    if (j.status !== 'done' || !j.outputPath || seen.has(j.id)) return false;
    seen.add(j.id);
    return true;
  });
  const names = uniqueNames(done.map((j) => jobOutputName(j)));
  return done.map((j, i) => ({ jobId: j.id, name: names[i]!, filePath: j.outputPath! }));
}
