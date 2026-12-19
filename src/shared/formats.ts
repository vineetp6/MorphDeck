import type { Format } from './types.js';

// Pure format tables and detection. No Node-only imports: used by both server and renderer.

export const IMAGE_FORMATS = ['png', 'jpg', 'webp', 'gif', 'bmp', 'tiff', 'avif', 'ico', 'svg'] as const satisfies readonly Format[];
const RASTER_FORMATS = ['png', 'jpg', 'webp', 'gif', 'bmp', 'tiff', 'avif', 'ico'] as const satisfies readonly Format[];

function buildPairs(): ReadonlyArray<readonly [Format, Format]> {
  const pairs: Array<[Format, Format]> = [];
  for (const from of IMAGE_FORMATS) {
    for (const to of IMAGE_FORMATS) {
      if (from === to) continue; // excludes svg->svg and ico->ico
      // ICO output is offered for raster inputs and SVG (always true here); all others are plain targets.
      pairs.push([from, to]);
    }
    pairs.push([from, 'pdf']);
  }
  pairs.push(
    ['docx', 'pdf'],
    ['pdf', 'docx'],
    ['epub', 'txt'],
    ['epub', 'html'],
    ['epub', 'pdf'],
    ['txt', 'epub'],
    ['pdf', 'epub'],
  );
  return pairs;
}

/** Static (from, to) pair table. Independent of converter registration. */
export const PAIRS: ReadonlyArray<readonly [Format, Format]> = buildPairs();

/** Raster image formats (inputs that may be vectorized to SVG). */
export const RASTER: readonly Format[] = RASTER_FORMATS;

export const TARGETS: ReadonlyMap<Format, readonly Format[]> = (() => {
  const m = new Map<Format, Format[]>();
  for (const [from, to] of PAIRS) {
    const list = m.get(from) ?? [];
    list.push(to);
    m.set(from, list);
  }
  return m;
})();

/** Valid output formats for an input format, derived from the static pair table. */
export function targetsFor(from: Format): Format[] {
  return [...(TARGETS.get(from) ?? [])];
}
/** Lowercase extension without the dot, mirroring path.extname (pure, works with / and \ separators). */
function extname(filename: string): string {
  const base = filename.slice(Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\')) + 1);
  const i = base.lastIndexOf('.');
  if (i <= 0) return '';
  return base.slice(i + 1).toLowerCase();
}
const EXT_ALIASES: Readonly<Record<string, Format>> = {
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  bmp: 'bmp',
  tif: 'tiff',
  tiff: 'tiff',
  avif: 'avif',
  ico: 'ico',
  svg: 'svg',
  pdf: 'pdf',
  docx: 'docx',
  epub: 'epub',
  txt: 'txt',
  html: 'html',
  htm: 'html',
};

const MIME_MAP: Readonly<Record<string, Format>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/avif': 'avif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/epub+zip': 'epub',
  'text/plain': 'txt',
  'text/html': 'html',
};

/**
 * Detect a format from the file extension (case-insensitive). The extension
 * wins; the MIME type is used only when the filename has no recognized extension
 * and no extension at all.
 */
export function detectFormat(filename: string, mime?: string): Format | undefined {
  const ext = extname(filename);
  if (ext) return Object.hasOwn(EXT_ALIASES, ext) ? EXT_ALIASES[ext] : undefined;
  if (mime) {
    const m = mime.split(';')[0]!.trim().toLowerCase();
    return Object.hasOwn(MIME_MAP, m) ? MIME_MAP[m] : undefined;
  }
  return undefined;
}
