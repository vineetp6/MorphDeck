import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.js';
import { HOST, maxConcurrency, resolveStaticDir, serverPort } from './config.js';
import type { HtmlToPdfFn } from './converters/pdf.js';
import { setHtmlToPdf } from './converters/pdf.js';
import { JobQueue } from './jobs.js';
import { TempStore } from './tempStore.js';

export interface StartServerOptions {
  /** 0 picks a free port. Defaults to MORPHDECK_PORT or 3001. */
  port?: number;
  staticDir?: string;
  /** Higher fidelity HTML to PDF renderer injected by the Desktop_Shell. */
  htmlToPdf?: HtmlToPdfFn;
}

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

export async function startServer(opts: StartServerOptions = {}): Promise<RunningServer> {
  const tempStore = new TempStore();
  await tempStore.init();
  tempStore.startSweeper();
  const unregister = tempStore.registerShutdownHooks();

  if (opts.htmlToPdf) setHtmlToPdf(opts.htmlToPdf);

  const jobQueue = new JobQueue({
    maxConcurrency: maxConcurrency(),
    tempStore,
    onError: (job, err) => console.error(`Job ${job.id} failed:`, err),
  });
  const app = createApp({ tempStore, jobQueue, staticDir: resolveStaticDir(opts.staticDir) });

  let server: import('node:http').Server;
  try {
    server = await new Promise<import('node:http').Server>((resolve, reject) => {
      const s = app.listen(opts.port ?? serverPort(), HOST);
      s.once('listening', () => resolve(s));
      s.once('error', reject);
    });
  } catch (e) {
    unregister();
    await tempStore.cleanupAll();
    throw e;
  }

  let closing: Promise<void> | undefined;
  return {
    port: (server.address() as AddressInfo).port,
    close: () => {
      closing ??= (async () => {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        });
        unregister();
        await tempStore.cleanupAll();
      })();
      return closing;
    },
  };
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  startServer()
    .then((s) => console.log(`MorphDeck server listening on http://${HOST}:${s.port}`))
    .catch((e) => {
      console.error('Failed to start server:', e);
      process.exit(1);
    });
}
