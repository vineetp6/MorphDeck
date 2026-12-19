import { AlertTriangle, Download, FolderOpen, Info, Loader2, X } from 'lucide-react';
import type { Format } from '../../shared/types.js';
import { downloadUrl } from '../api.js';
import type { FormatsResponse } from '../api.js';
import type { QueueItem } from '../state.js';
import { FormatSelector } from './FormatSelector.js';

const DOC_FORMATS: readonly Format[] = ['pdf', 'docx'];

/** Returns a hint when this item benefits from a tool that is not installed (Req 8.8, 5.3). */
export function missingToolHint(
  item: Pick<QueueItem, 'from' | 'to'>,
  tools: FormatsResponse['tools'] | undefined,
): string | null {
  if (!tools || !item.from || !item.to) return null;
  const wordPair = DOC_FORMATS.includes(item.from) && DOC_FORMATS.includes(item.to) && item.from !== item.to;
  if (wordPair && !tools.libreoffice) {
    return 'LibreOffice is not installed. Conversion will use the built-in converter and fidelity may be reduced. Install LibreOffice from libreoffice.org for best results.';
  }
  return null;
}

const BADGE: Record<QueueItem['status'], { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' },
  converting: { label: 'Converting...', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200' },
  done: { label: 'Done', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200' },
  error: { label: 'Error', cls: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-200' },
};

export function StatusBadge({ status }: { status: QueueItem['status'] }) {
  const b = BADGE[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${b.cls}`}>
      {status === 'converting' && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
      {b.label}
    </span>
  );
}

const btn =
  'inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-50';
const btnSecondary = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700`;
const btnPrimary = `${btn} bg-indigo-600 text-white hover:bg-indigo-500`;

export interface FileQueueProps {
  items: readonly QueueItem[];
  tools?: FormatsResponse['tools'];
  optionsValid: boolean;
  busy: boolean;
  /** Server ids already downloaded (the server deletes files after download). */
  downloaded: ReadonlySet<string>;
  outputDir?: string;
  onSetTarget: (localId: string, to: Format) => void;
  onRemove: (localId: string) => void;
  onConvert: () => void;
  onDownload: (item: QueueItem) => void;
  onDownloadAll: () => void;
  onChooseDir: () => void;
}

export function FileQueue(p: FileQueueProps) {
  const desktop = typeof window !== 'undefined' && window.morphdeck !== undefined;
  const pending = p.items.filter((i) => i.status === 'pending' && i.to);
  const downloadable = p.items.filter(
    (i) => i.status === 'done' && i.serverId && !i.savedPath && !p.downloaded.has(i.serverId),
  );

  if (p.items.length === 0 && !desktop) return null;

  return (
    <section aria-label="File queue" className="space-y-3">
      <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-800">
        {p.items.map((item) => {
          const hint = missingToolHint(item, p.tools);
          const canDownload = item.status === 'done' && item.serverId && !item.savedPath && !p.downloaded.has(item.serverId);
          return (
            <li key={item.localId} className="space-y-2 p-3" data-testid="queue-row">
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-0 flex-1 truncate font-medium" title={item.file.name}>
                  {item.file.name}
                </span>
                <FormatSelector item={item} onChange={(to) => p.onSetTarget(item.localId, to)} />
                <StatusBadge status={item.status} />
                {canDownload && (
                  <a
                    href={downloadUrl(item.serverId as string)}
                    download
                    onClick={() => p.onDownload(item)}
                    className={btnPrimary}
                  >
                    <Download size={14} aria-hidden="true" /> Download
                  </a>
                )}
                {desktop && item.status === 'done' && item.savedPath && (
                  <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void window.morphdeck?.showInFolder(item.savedPath as string)}
                  >
                    <FolderOpen size={14} aria-hidden="true" /> Show in Folder
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${item.file.name}`}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:bg-slate-700"
                  onClick={() => p.onRemove(item.localId)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              {(item.status === 'converting' || item.status === 'done') && (
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(item.progress)}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
                >
                  <div
                    className={`h-full transition-all ${item.status === 'done' ? 'bg-emerald-500' : 'bg-indigo-500'}`}
                    style={{ width: `${Math.min(100, Math.max(0, item.status === 'done' ? 100 : item.progress))}%` }}
                  />
                </div>
              )}
              {item.error && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {item.error}
                </p>
              )}
              {item.notices.map((n) => (
                <p key={n} className="flex items-start gap-1 text-sm text-amber-700 dark:text-amber-300">
                  <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {n}
                </p>
              ))}
              {hint && item.status !== 'done' && item.status !== 'error' && (
                <p className="flex items-start gap-1 text-sm text-amber-700 dark:text-amber-300">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {hint}
                </p>
              )}
              {desktop && item.savedPath && (
                <p className="truncate text-xs text-slate-500 dark:text-slate-400" title={item.savedPath}>
                  Saved to {item.savedPath}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <footer className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={btnPrimary}
          disabled={pending.length === 0 || !p.optionsValid || p.busy}
          onClick={p.onConvert}
        >
          {p.busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />} Convert
        </button>
        {!desktop && (
          <button type="button" className={btnSecondary} disabled={downloadable.length === 0} onClick={p.onDownloadAll}>
            <Download size={14} aria-hidden="true" /> Download All as ZIP
          </button>
        )}
        {!p.optionsValid && (
          <span className="text-sm text-red-600 dark:text-red-400">Fix invalid options to convert.</span>
        )}
        {desktop && (
          <div className="ml-auto flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            <span className="max-w-xs truncate" title={p.outputDir}>
              Output folder: {p.outputDir ?? '...'}
            </span>
            <button type="button" className={btnSecondary} onClick={p.onChooseDir}>
              <FolderOpen size={14} aria-hidden="true" /> Choose folder
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}
