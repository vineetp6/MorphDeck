import type { ConvertOptions, Format, JobStatus } from '../shared/types.js';

export interface FormatsResponse {
  formats: Record<Format, Format[]>;
  tools: { libreoffice: boolean; pdf2docx: boolean };
  limits: { maxUploadMb: number };
}

export interface JobInfo {
  id: string;
  status: JobStatus;
  progress: number;
  error?: string;
  notices?: string[];
  outputName?: string;
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string; errors?: string[] };
    if (body.errors?.length) return body.errors.join('; ');
    if (body.error) return body.error;
  } catch {
    // non-JSON body
  }
  return `Request failed (${res.status})`;
}

export async function getFormats(): Promise<FormatsResponse> {
  const res = await fetch('/api/formats');
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as FormatsResponse;
}

export async function convert(file: File, target: Format, options: ConvertOptions = {}): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  form.append('target', target);
  form.append('options', JSON.stringify(options));
  const res = await fetch('/api/convert', { method: 'POST', body: form });
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()) as { id: string }).id;
}

export async function getJob(id: string): Promise<JobInfo> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error(await errorMessage(res));
  return (await res.json()) as JobInfo;
}

/** Polls a job until it is done or errored. Calls onUpdate for each poll. */
export async function pollJob(
  id: string,
  onUpdate?: (job: JobInfo) => void,
  intervalMs = 500,
  signal?: AbortSignal,
): Promise<JobInfo> {
  for (;;) {
    if (signal?.aborted) throw new Error('Polling aborted');
    const job = await getJob(id);
    onUpdate?.(job);
    if (job.status === 'done' || job.status === 'error') return job;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

export function downloadUrl(id: string): string {
  return `/api/download/${encodeURIComponent(id)}`;
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadZip(ids: string[], filename = 'morphdeck-converted.zip'): Promise<void> {
  const res = await fetch('/api/download-zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  saveBlob(await res.blob(), filename);
}
