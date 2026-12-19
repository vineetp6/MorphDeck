import { Router } from 'express';
import type { JobQueue } from '../jobs.js';

export function jobsRouter(queue: JobQueue): Router {
  const router = Router();
  router.get('/api/jobs/:id', (req, res) => {
    const job = queue.get(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    const body: Record<string, unknown> = { id: job.id, status: job.status, progress: job.progress };
    if (job.error !== undefined) body.error = job.error;
    if (job.notices.length > 0) body.notices = job.notices;
    if (job.outputName !== undefined) body.outputName = job.outputName;
    res.json(body);
  });
  return router;
}
