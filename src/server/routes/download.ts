import fs from 'node:fs';
import { Router, json, type Response } from 'express';
import { ZipArchive } from 'archiver';
import type { JobQueue } from '../jobs.js';
import type { TempStore } from '../tempStore.js';
import { buildZipEntries, jobOutputName } from '../zip.js';

export interface DownloadRouteDeps {
  tempStore: TempStore;
  jobQueue: JobQueue;
}

/** Content-Disposition value with an ASCII fallback and an RFC 5987 `filename*`. */
export function contentDisposition(name: string): string {
  // eslint-disable-next-line no-control-regex
  const fallback = name.replace(/[^\x20-\x7e]|["\\%;]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  html: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  epub: 'application/epub+zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function mimeFor(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return MIME[ext] ?? 'application/octet-stream';
}

export function downloadRouter({ tempStore, jobQueue }: DownloadRouteDeps): Router {
  const router = Router();

  const remove = async (ids: string[]): Promise<void> => {
    for (const id of ids) {
      jobQueue.delete(id);
      try {
        await tempStore.removeJobDir(id);
      } catch {
        // best effort; the sweeper removes leftovers
      }
    }
  };

  const afterResponse = (res: Response, ids: string[]): void => {
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      void remove(ids);
    };
    res.once('close', run);
  };

  router.get('/api/download/:id', async (req, res) => {
    const id = String(req.params.id);
    const job = jobQueue.get(id);
    if (!job || job.status !== 'done' || !job.outputPath) {
      res.status(404).json({ error: 'File not found or expired' });
      return;
    }
    let size: number;
    try {
      size = (await fs.promises.stat(job.outputPath)).size;
    } catch {
      res.status(404).json({ error: 'File not found or expired' });
      return;
    }
    const name = jobOutputName(job);
    res.status(200);
    res.setHeader('Content-Type', mimeFor(name));
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', contentDisposition(name));
    if (req.query.keep !== '1') afterResponse(res, [id]);
    const stream = fs.createReadStream(job.outputPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'Failed to read file' });
      else res.destroy();
    });
    stream.pipe(res);
  });

  router.post('/api/download-zip', json({ limit: '1mb' }), (req, res) => {
    const ids: unknown = (req.body as { ids?: unknown } | undefined)?.ids;
    if (!Array.isArray(ids) || !ids.every((i) => typeof i === 'string')) {
      res.status(400).json({ error: 'Body must be { ids: string[] }' });
      return;
    }
    const jobs = (ids as string[]).flatMap((id) => {
      const j = jobQueue.get(id);
      return j ? [j] : [];
    });
    const entries = buildZipEntries(jobs).filter((e) => fs.existsSync(e.filePath));
    if (entries.length === 0) {
      res.status(404).json({ error: 'No finished files to download' });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', contentDisposition('morphdeck-converted.zip'));
    afterResponse(res, entries.map((e) => e.jobId));

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', () => res.destroy());
    archive.pipe(res);
    for (const e of entries) archive.file(e.filePath, { name: e.name });
    void archive.finalize();
  });

  return router;
}
