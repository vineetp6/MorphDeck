import { Router } from 'express';
import type { Format } from '../../shared/index.js';
import { TARGETS, targetsFor } from '../../shared/formats.js';
import { detectTools, type ToolInfo } from '../tools.js';

export interface FormatsRouteDeps {
  tools?: ToolInfo;
  maxUploadMb: number;
}

export function formatsRouter(deps: FormatsRouteDeps): Router {
  const router = Router();
  router.get('/api/formats', async (_req, res) => {
    const formats = {} as Record<Format, Format[]>;
    for (const from of TARGETS.keys()) formats[from] = targetsFor(from);
    const t = deps.tools ?? (await detectTools());
    res.json({
      formats,
      tools: { libreoffice: Boolean(t.libreoffice), pdf2docx: Boolean(t.pdf2docx) },
      limits: { maxUploadMb: deps.maxUploadMb },
    });
  });
  return router;
}
