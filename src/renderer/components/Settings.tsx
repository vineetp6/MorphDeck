import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import type { ConvertOptions, Format } from '../../shared/types.js';
import { validateOptions } from '../../shared/options.js';
import { IMAGE_FORMATS } from '../../shared/formats.js';

export type OptionKind = 'image' | 'document' | 'mixed';

export interface OptionKinds {
  kind: OptionKind | null; // null when the queue has nothing to configure
  image: boolean;
  document: boolean;
  svg: boolean; // any target is svg
  epub: boolean; // any source or target is epub
}

const isImage = (f?: Format): boolean => f !== undefined && (IMAGE_FORMATS as readonly Format[]).includes(f);

/** Pure: decides which option groups apply to a queue, from each item's from/to formats. */
export function optionKinds(items: ReadonlyArray<{ from?: Format; to?: Format }>): OptionKinds {
  let image = false;
  let document = false;
  let svg = false;
  let epub = false;
  for (const { from, to } of items) {
    if (!from && !to) continue;
    if (isImage(from)) image = true;
    else if (from) document = true;
    if (to === 'svg') svg = true;
    if (from === 'epub' || to === 'epub') {
      epub = true;
      document = true;
    }
    if (!from && to) {
      if (isImage(to)) image = true;
      else document = true;
    }
  }
  const kind: OptionKind | null = image && document ? 'mixed' : image ? 'image' : document ? 'document' : null;
  return { kind, image, document, svg, epub };
}

export interface SettingsProps {
  kind: OptionKind;
  showSvg?: boolean;
  showEpub?: boolean;
  options: ConvertOptions;
  onChange: (options: ConvertOptions) => void;
  onValidityChange?: (valid: boolean) => void;
}

const FIELD_GROUPS = {
  image: ['quality', 'width', 'height'],
  svg: ['svgThreshold', 'svgDetail'],
  document: ['pageSize', 'fontSize'],
  epub: ['title', 'author'],
} as const;

const inputCls =
  'w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100';
const labelCls = 'block text-sm font-medium text-slate-700 dark:text-slate-300';
const errCls = 'mt-1 text-xs text-red-600 dark:text-red-400';

/** Maps validation errors (which start with the option key) to per-field messages. */
function errorsByKey(options: Record<string, unknown>, keys: readonly string[]): Record<string, string> {
  const picked: Record<string, unknown> = {};
  for (const k of keys) if (options[k] !== undefined) picked[k] = options[k];
  const res = validateOptions(picked);
  const out: Record<string, string> = {};
  if (!res.ok) {
    for (const e of res.errors) {
      const key = keys.find((k) => e.startsWith(k));
      out[key ?? '_'] = e;
    }
  }
  return out;
}

export function Settings({ kind, showSvg = false, showEpub = false, options, onChange, onValidityChange }: SettingsProps) {
  const [open, setOpen] = useState(false); // Req 7.1: collapsed by default
  const showImage = kind === 'image' || kind === 'mixed';
  const showDoc = kind === 'document' || kind === 'mixed';
  const svg = showImage && showSvg;
  const epub = showDoc && showEpub;

  const errors = useMemo(() => {
    const keys: string[] = [];
    if (showImage) keys.push(...FIELD_GROUPS.image);
    if (svg) keys.push(...FIELD_GROUPS.svg);
    if (showDoc) keys.push(...FIELD_GROUPS.document);
    if (epub) keys.push(...FIELD_GROUPS.epub);
    return errorsByKey(options as Record<string, unknown>, keys);
  }, [options, showImage, svg, showDoc, epub]);
  const valid = Object.keys(errors).length === 0;

  useEffect(() => {
    onValidityChange?.(valid);
  }, [valid, onValidityChange]);

  // Raw text kept so that invalid/NaN input stays visible and flagged instead of being dropped.
  const [raw, setRaw] = useState<Record<string, string>>({});

  const setNum = (key: keyof ConvertOptions, text: string) => {
    setRaw((r) => ({ ...r, [key]: text }));
    const next: Record<string, unknown> = { ...options };
    if (text.trim() === '') delete next[key];
    else next[key] = Number(text); // NaN is rejected by validateOptions
    onChange(next as ConvertOptions);
  };
  const setStr = (key: 'title' | 'author', text: string) => {
    const next: ConvertOptions = { ...options };
    if (text === '') delete next[key];
    else next[key] = text;
    onChange(next);
  };
  const numVal = (key: keyof ConvertOptions): string =>
    raw[key] !== undefined ? raw[key] : options[key] !== undefined ? String(options[key]) : '';

  const num = (key: keyof ConvertOptions, label: string, min: number, max: number) => (
    <div>
      <label className={labelCls} htmlFor={`opt-${key}`}>{label}</label>
      <input
        id={`opt-${key}`}
        type="number"
        min={min}
        max={max}
        className={inputCls}
        value={numVal(key)}
        onChange={(e) => setNum(key, e.target.value)}
        aria-invalid={errors[key] ? true : undefined}
      />
      {errors[key] && <p role="alert" className={errCls}>{errors[key]}</p>}
    </div>
  );

  const slider = (key: keyof ConvertOptions, label: string, min: number, max: number, def: number) => (
    <div>
      <label className={labelCls} htmlFor={`opt-${key}`}>
        {label}: {options[key] ?? def}
      </label>
      <input
        id={`opt-${key}`}
        type="range"
        min={min}
        max={max}
        className="w-full"
        value={Number(options[key] ?? def)}
        onChange={(e) => onChange({ ...options, [key]: Number(e.target.value) })}
      />
      {errors[key] && <p role="alert" className={errCls}>{errors[key]}</p>}
    </div>
  );

  const text = (key: 'title' | 'author', label: string) => (
    <div>
      <label className={labelCls} htmlFor={`opt-${key}`}>{label}</label>
      <input
        id={`opt-${key}`}
        type="text"
        className={inputCls}
        value={options[key] ?? ''}
        onChange={(e) => setStr(key, e.target.value)}
        aria-invalid={errors[key] ? true : undefined}
      />
      {errors[key] && <p role="alert" className={errCls}>{errors[key]}</p>}
    </div>
  );

  return (
    <section className="rounded-lg border border-slate-200 dark:border-slate-700" aria-label="Options">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="options-panel"
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-slate-800 dark:text-slate-100"
      >
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <SlidersHorizontal size={16} />
        Options
        {!valid && <span className="ml-auto text-xs text-red-600 dark:text-red-400">Fix invalid values</span>}
      </button>
      {open && (
        <div id="options-panel" className="grid gap-4 border-t border-slate-200 p-3 dark:border-slate-700 sm:grid-cols-2">
          {showImage && (
            <fieldset className="space-y-3">
              <legend className="mb-1 text-xs font-semibold uppercase text-slate-500">Image</legend>
              {slider('quality', 'Quality', 1, 100, 80)}
              <div className="grid grid-cols-2 gap-2">
                {num('width', 'Width (px)', 1, 16384)}
                {num('height', 'Height (px)', 1, 16384)}
              </div>
              {svg && (
                <>
                  {slider('svgThreshold', 'SVG threshold', 0, 255, 128)}
                  {slider('svgDetail', 'SVG detail', 1, 100, 50)}
                </>
              )}
            </fieldset>
          )}
          {showDoc && (
            <fieldset className="space-y-3">
              <legend className="mb-1 text-xs font-semibold uppercase text-slate-500">Document</legend>
              <div>
                <label className={labelCls} htmlFor="opt-pageSize">Page size</label>
                <select
                  id="opt-pageSize"
                  className={inputCls}
                  value={options.pageSize ?? 'A4'}
                  onChange={(e) => onChange({ ...options, pageSize: e.target.value as 'A4' | 'Letter' })}
                >
                  <option value="A4">A4</option>
                  <option value="Letter">Letter</option>
                </select>
              </div>
              {num('fontSize', 'Font size (pt)', 6, 72)}
              {epub && (
                <>
                  {text('title', 'EPUB title')}
                  {text('author', 'EPUB author')}
                </>
              )}
            </fieldset>
          )}
          {!showImage && !showDoc && (
            <p className="text-sm text-slate-500">Add files to see options.</p>
          )}
        </div>
      )}
    </section>
  );
}
