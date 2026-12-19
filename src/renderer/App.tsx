import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ConvertOptions, Format } from '../shared/types.js';
import { convert, downloadZip, getFormats, pollJob } from './api.js';
import type { FormatsResponse } from './api.js';
import { initialState, queueReducer } from './state.js';
import type { QueueAction, QueueItem } from './state.js';

type JobPatch = Extract<QueueAction, { type: 'jobUpdate' }>['patch'];
import { Header } from './components/Header.js';
import { Dropzone } from './components/Dropzone.js';
import { ApplyToAll } from './components/FormatSelector.js';
import { Settings, optionKinds } from './components/Settings.js';
import { FileQueue } from './components/FileQueue.js';

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function App() {
  const [items, dispatch] = useReducer(queueReducer, initialState);
  const [options, setOptions] = useState<ConvertOptions>({});
  const [optionsValid, setOptionsValid] = useState(true);
  const [formats, setFormats] = useState<FormatsResponse>();
  const [busy, setBusy] = useState(false);
  const [downloaded, setDownloaded] = useState<ReadonlySet<string>>(new Set());
  const [outputDir, setOutputDir] = useState<string>();
  const [globalError, setGlobalError] = useState<string>();
  const runningRef = useRef(0);

  useEffect(() => {
    getFormats().then(setFormats).catch((e) => setGlobalError(`Could not load formats: ${msg(e)}`));
    void window.morphdeck?.getOutputDir().then(setOutputDir).catch(() => undefined);
  }, []);

  const kinds = useMemo(() => optionKinds(items.filter((i) => i.status !== 'error')), [items]);
  const onValidity = useCallback((v: boolean) => setOptionsValid(v), []);

  const runItem = useCallback(async (item: QueueItem, opts: ConvertOptions) => {
    const patch = (p: JobPatch) =>
      dispatch({ type: 'jobUpdate', localId: item.localId, patch: p });
    patch({ status: 'converting', progress: 0, error: undefined });
    try {
      const serverId = await convert(item.file, item.to as Format, opts);
      patch({ serverId });
      const job = await pollJob(serverId, (j) =>
        patch({ status: j.status, progress: j.progress, error: j.error, notices: j.notices ?? [] }),
      );
      if (job.status === 'done' && window.morphdeck) {
        // Desktop: the server deletes the file after download, so save via the bridge instead.
        try {
          const savedPath = await window.morphdeck.saveToOutputDir(serverId);
          patch({ savedPath });
        } catch (e) {
          patch({ status: 'error', error: `Could not save to output folder: ${msg(e)}` });
        }
      }
    } catch (e) {
      patch({ status: 'error', error: msg(e) });
    }
  }, []);

  const onConvert = async () => {
    const pending = items.filter((i) => i.status === 'pending' && i.to);
    if (pending.length === 0 || !optionsValid) return;
    runningRef.current += 1;
    setBusy(true);
    await Promise.all(pending.map((i) => runItem(i, options)));
    runningRef.current -= 1;
    if (runningRef.current === 0) setBusy(false);
  };

  const onDownloadAll = async () => {
    const ids = items
      .filter((i) => i.status === 'done' && i.serverId && !downloaded.has(i.serverId))
      .map((i) => i.serverId as string);
    if (ids.length === 0) return;
    try {
      await downloadZip(ids);
      setDownloaded((s) => new Set([...s, ...ids]));
    } catch (e) {
      setGlobalError(msg(e));
    }
  };

  const onChooseDir = async () => {
    try {
      const dir = await window.morphdeck?.chooseOutputDir();
      if (dir) setOutputDir(dir);
    } catch (e) {
      setGlobalError(msg(e));
    }
  };

  return (
    <div className="min-h-screen">
      <Header />
      <main className="mx-auto max-w-4xl space-y-5 p-6">
        {globalError && (
          <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
            {globalError}
          </p>
        )}
        <Dropzone onFiles={(files) => dispatch({ type: 'addFiles', files })} />
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ApplyToAll items={items} onApplyAll={(to) => dispatch({ type: 'setTargetForAll', to })} />
          </div>
        )}
        {kinds.kind && (
          <Settings
            kind={kinds.kind}
            showSvg={kinds.svg}
            showEpub={kinds.epub}
            options={options}
            onChange={setOptions}
            onValidityChange={onValidity}
          />
        )}
        <FileQueue
          items={items}
          tools={formats?.tools}
          optionsValid={optionsValid}
          busy={busy}
          downloaded={downloaded}
          outputDir={outputDir}
          onSetTarget={(localId, to) => dispatch({ type: 'setTarget', localId, to })}
          onRemove={(localId) => dispatch({ type: 'remove', localId })}
          onConvert={() => void onConvert()}
          onDownload={(item) => item.serverId && setDownloaded((s) => new Set([...s, item.serverId as string]))}
          onDownloadAll={() => void onDownloadAll()}
          onChooseDir={() => void onChooseDir()}
        />
      </main>
    </div>
  );
}
