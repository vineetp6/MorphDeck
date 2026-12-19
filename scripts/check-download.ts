import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { JobQueue, type Job } from '../src/server/jobs.js';
import { TempStore } from '../src/server/tempStore.js';
import { buildZipEntries } from '../src/server/zip.js';

function assert(c: unknown, m: string): void {
  if (!c) throw new Error('FAIL: ' + m);
  console.log('ok -', m);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'md-dl-'));
const tempStore = new TempStore(root);
await tempStore.init();
const jobQueue = new JobQueue({ tempStore });
const app = createApp({ tempStore, jobQueue, staticDir: root });

async function mk(id: string, outName: string, content: string, status: Job['status'] = 'done'): Promise<void> {
  const dir = await tempStore.createJobDir(id);
  const p = path.join(dir, 'out.bin');
  fs.writeFileSync(p, content);
  jobQueue.enqueue(
    { id, inputName: 'in', from: 'png', to: 'jpg', options: {}, status: 'pending', progress: 0, notices: [], inputPath: p, createdAt: 0 } as Job,
    async () => ({ outputPath: p, outputName: outName }),
  );
  await jobQueue.onIdle();
  if (status !== 'done') jobQueue.get(id)!.status = status;
}

console.log(buildZipEntries([
  { id: 'a', status: 'done', outputName: 'x.png', outputPath: '/a' },
  { id: 'b', status: 'done', outputName: 'X.png', outputPath: '/b' },
  { id: 'c', status: 'error', outputName: 'y.png', outputPath: '/c' },
]).map((e) => e.name));

await mk('j1', 'résumé "a".pdf', 'hello');
let r = await request(app).get('/api/download/j1?keep=1');
assert(r.status === 200 && r.headers['content-disposition']?.includes("filename*=UTF-8''r%C3%A9sum%C3%A9%20%22a%22.pdf"), 'download w/ RFC5987 name: ' + r.headers['content-disposition']);
assert(jobQueue.get('j1') !== undefined, 'keep=1 retains job');
r = await request(app).get('/api/download/j1');
assert(r.status === 200 && r.body.toString() === 'hello', 'download body');
await new Promise((res) => setTimeout(res, 200));
assert(!jobQueue.get('j1') && !fs.existsSync(path.join(root, 'j1')), 'deleted after finish');
r = await request(app).get('/api/download/j1');
assert(r.status === 404 && r.body.error, '404 after delete');

await mk('p1', 'same.txt', 'one');
await mk('p2', 'same.txt', 'two');
await mk('p3', 'bad.txt', 'x', 'error');
r = await request(app).post('/api/download-zip').send({ ids: ['p1', 'p2', 'p3', 'nope'] }).buffer(true).parse((res, cb) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});
const buf = r.body as Buffer;
assert(r.status === 200 && buf.subarray(0, 2).toString() === 'PK', 'zip response');
const text = buf.toString('latin1');
assert(text.includes('same.txt') && text.includes('same (1).txt') && !text.includes('bad.txt'), 'zip unique names');
await new Promise((res) => setTimeout(res, 200));
assert(!jobQueue.get('p1') && !jobQueue.get('p2') && jobQueue.get('p3'), 'zip jobs deleted');
r = await request(app).post('/api/download-zip').send({ ids: ['p3', 'zzz'] });
assert(r.status === 404 && r.body.error, 'zip 404 when none done');

await fs.promises.rm(root, { recursive: true, force: true });
console.log('ALL OK');
