import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { maxUploadMb } from './config.js';
import { registerEpubConverters } from './converters/epub.js';
import { registerImageConverters } from './converters/image.js';
import { registerWordConverters } from './converters/word.js';
import type { JobQueue } from './jobs.js';
import { convertRouter } from './routes/convert.js';
import { downloadRouter } from './routes/download.js';
import { formatsRouter } from './routes/formats.js';
import { jobsRouter } from './routes/jobs.js';
import type { TempStore } from './tempStore.js';
import type { ToolInfo } from './tools.js';

export interface AppDeps {
  tempStore: TempStore;
  jobQueue: JobQueue;
  staticDir: string;
  /** Overrides tool detection (tests). */
  tools?: ToolInfo;
  maxUploadMb?: number;
}

export function createApp(deps: AppDeps): Express {
  registerImageConverters();
  registerWordConverters();
  registerEpubConverters();

  const limit = deps.maxUploadMb ?? maxUploadMb();
  const app = express();
  app.disable('x-powered-by');

  const routeDeps = { tempStore: deps.tempStore, jobQueue: deps.jobQueue, maxUploadMb: limit };
  app.use(formatsRouter({ maxUploadMb: limit, ...(deps.tools ? { tools: deps.tools } : {}) }));
  app.use(convertRouter({ ...routeDeps, ...(deps.tools ? { tools: deps.tools } : {}) }));
  app.use(jobsRouter(deps.jobQueue));
  app.use(downloadRouter({ tempStore: deps.tempStore, jobQueue: deps.jobQueue }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const indexFile = path.join(deps.staticDir, 'index.html');
  app.use(express.static(deps.staticDir));
  // SPA fallback for non-API GET requests.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || !fs.existsSync(indexFile)) return next();
    res.sendFile(indexFile);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
