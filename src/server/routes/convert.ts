import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { detectFormat, TARGETS } from '../../shared/formats.js';
import { outputName, validateOptions, type ConvertOptions, type Format } from '../../shared/index.js';
import type { Job, JobQueue } from '../jobs.js';
import { isSupportedPair, lookup } from '../registry.js';
import type { TempStore } from '../tempStore.js';
import { detectTools, type ToolInfo } from '../tools.js';

export interface ConvertRouteDeps {
  tempStore: TempStore;
  jobQueue: JobQueue;
  maxUploadMb: number;
  tools?: ToolInfo;
}

/** Strips directories, control and reserved characters; never returns an empty name. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  let clean = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  if (clean.length > 200) {
    const ext = path.extname(clean);
    clean = clean.slice(0, 200 - ext.length) + ext;
  }
  return clean || 'file';
}

type JobRequest = Request & { jobId?: string };

export function convertRouter(deps: ConvertRouteDeps): Router {
  const { tempStore, jobQueue, maxUploadMb } = deps;
  const router = Router();

  const storage = multer.diskStorage({
    destination: (req, _file, cb) => {
      const id = randomUUID();
      (req as JobRequest).jobId = id;
      tempStore.createJobDir(id).then((dir) => cb(null, dir), (e: Error) => cb(e, ''));
    },
    filename: (_req, file, cb) => {
      // Safe generated name; the uploaded name is never used on disk.
      const fmt = detectFormat(file.originalname, file.mimetype);
      cb(null, `input.${fmt ?? 'bin'}`);
    },
  });
  const upload = multer({
    storage,
    limits: { fileSize: maxUploadMb * 1024 * 1024, files: 1 },
  }).single('file');

  const cleanup = async (req: Request): Promise<void> => {
    const id = (req as JobRequest).jobId;
    if (id) await tempStore.removeJobDir(id).catch(() => undefined);
  };

  const parse = (req: Request, res: Response, next: NextFunction): void => {
    upload(req, res, (err?: unknown) => {
      if (!err) return next();
      void cleanup(req).then(() => {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: `File exceeds the ${maxUploadMb} MB limit` });
        } else if (err instanceof multer.MulterError) {
          res.status(400).json({ error: err.message });
        } else {
          next(err);
        }
      });
    });
  };

  router.post('/api/convert', parse, async (req: Request, res: Response) => {
    const jobId = (req as JobRequest).jobId;
    const file = req.file;
    const fail = async (status: number, body: Record<string, unknown>): Promise<void> => {
      await cleanup(req);
      res.status(status).json(body);
    };

    if (!file || !jobId) return fail(400, { error: 'No file uploaded' });

    const body = (req.body ?? {}) as Record<string, unknown>;
    const inputName = sanitizeFilename(Buffer.from(file.originalname, 'latin1').toString('utf8'));
    const from = detectFormat(inputName, file.mimetype);
    const target = typeof body.target === 'string' ? body.target.toLowerCase() : '';
    const to = [...TARGETS.values()].flat().includes(target as Format) ? (target as Format) : undefined;

    if (!from || !to || !isSupportedPair(from, to) || !lookup(from, to)) {
      const ext = path.extname(inputName).slice(1).toLowerCase() || '(unknown)';
      return fail(400, { error: `Cannot convert ${from ?? ext} to ${target || '(none)'}` });
    }

    let rawOptions: unknown = {};
    if (typeof body.options === 'string' && body.options.trim() !== '') {
      try {
        rawOptions = JSON.parse(body.options);
      } catch {
        return fail(400, { errors: ['options must be valid JSON'] });
      }
    }
    const validated = validateOptions(rawOptions);
    if (!validated.ok) return fail(400, { errors: validated.errors });
    const options: ConvertOptions = validated.value;

    const entry = lookup(from, to)!;
    const outDir = path.dirname(file.path);
    const job: Job = {
      id: jobId,
      inputName,
      from,
      to,
      options,
      status: 'pending',
      progress: 0,
      notices: [],
      inputPath: file.path,
      createdAt: Date.now(),
    };

    jobQueue.enqueue(job, async (j, onProgress) => {
      const tools = deps.tools ?? (await detectTools());
      const result = await entry.run({
        inputPath: j.inputPath,
        outputDir: outDir,
        options: j.options,
        onProgress,
        tools,
      });
      return {
        outputPath: result.outputPath,
        outputName: outputName(j.inputName, j.to),
        notices: result.notices,
      };
    });

    res.status(202).json({ id: jobId });
  });

  return router;
}
