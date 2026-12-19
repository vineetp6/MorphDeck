import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import * as cheerio from 'cheerio';
import type { ConvertOptions, Format } from '../../shared/index.js';
import { outputName } from '../../shared/index.js';
import { registerConverter } from '../registry.js';
import type { ConvertContext, ConvertResult, ConverterEntry } from '../registry.js';
import { extractPdfText, getHtmlToPdf } from './pdf.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

export interface EpubChapter {
  title: string;
  /** Inner XHTML of the chapter body. */
  html: string;
}

interface ParsedEpub {
  title: string;
  chapters: EpubChapter[];
}

/** Font obfuscation / embedding algorithms are not DRM. */
const FONT_ALGORITHMS = new Set([
  'http://www.idpf.org/2008/embedding',
  'http://ns.adobe.com/pdf/enc#RC',
]);

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Remove characters that are illegal in XML 1.0. */
function stripInvalidXmlChars(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Resolve an href relative to a zip-internal base file path. */
function resolveZipPath(baseFile: string, href: string): string {
  const clean = safeDecode(href.split('#')[0] ?? '');
  const dir = path.posix.dirname(baseFile);
  return path.posix.normalize(dir === '.' ? clean : path.posix.join(dir, clean)).replace(/^\/+/, '');
}

function findFile(zip: JSZip, name: string): JSZip.JSZipObject | null {
  const direct = zip.file(name);
  if (direct) return direct;
  const lower = name.toLowerCase();
  return zip.file(new RegExp('.*')).find((f) => f.name.toLowerCase() === lower) ?? null;
}

// ---------------------------------------------------------------------------
// EPUB reading
// ---------------------------------------------------------------------------

async function parseEpub(input: Buffer): Promise<ParsedEpub> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input);
  } catch {
    throw new Error('Invalid EPUB: not a valid ZIP archive');
  }

  // DRM check
  const enc = findFile(zip, 'META-INF/encryption.xml');
  if (enc) {
    const $enc = cheerio.load(await enc.async('string'), { xmlMode: true });
    let drm = false;
    $enc('EncryptionMethod').each((_, el) => {
      const alg = ($enc(el).attr('Algorithm') ?? '').trim();
      if (!FONT_ALGORITHMS.has(alg)) drm = true;
    });
    if (drm) throw new Error('EPUB is DRM-protected and cannot be converted');
  }

  const container = findFile(zip, 'META-INF/container.xml');
  if (!container) throw new Error('Invalid EPUB: META-INF/container.xml is missing');
  const $c = cheerio.load(await container.async('string'), { xmlMode: true });
  const opfRel = $c('rootfile').first().attr('full-path');
  if (!opfRel) throw new Error('Invalid EPUB: container.xml does not reference an OPF package file');
  const opfPath = safeDecode(opfRel).replace(/^\/+/, '');
  const opfFile = findFile(zip, opfPath);
  if (!opfFile) throw new Error(`Invalid EPUB: OPF package file not found (${opfPath})`);

  const $o = cheerio.load(await opfFile.async('string'), { xmlMode: true });
  const manifest = new Map<string, string>();
  $o('manifest > item').each((_, el) => {
    const id = $o(el).attr('id');
    const href = $o(el).attr('href');
    if (id && href) manifest.set(id, href);
  });
  const spineIds: string[] = [];
  $o('spine > itemref').each((_, el) => {
    const idref = $o(el).attr('idref');
    if (idref) spineIds.push(idref);
  });
  if (spineIds.length === 0) throw new Error('Invalid EPUB: OPF spine is empty or missing');

  const title = $o('metadata > *')
    .filter((_, el) => (el.type === 'tag' ? el.name.toLowerCase().endsWith('title') : false))
    .first()
    .text()
    .trim();

  const chapters: EpubChapter[] = [];
  let index = 0;
  for (const idref of spineIds) {
    const href = manifest.get(idref);
    if (!href) continue;
    const file = findFile(zip, resolveZipPath(opfPath, href));
    if (!file) continue;
    index++;
    const $ = cheerio.load(await file.async('string'));
    $('script,style').remove();
    const chTitle = $('title').first().text().trim() || $('h1,h2').first().text().trim() || `Chapter ${index}`;
    chapters.push({ title: chTitle, html: $('body').html() ?? '' });
  }
  if (chapters.length === 0) throw new Error('Invalid EPUB: no readable content found in spine');
  return { title, chapters };
}

const BLOCKS = 'p,div,h1,h2,h3,h4,h5,h6,li,tr,blockquote,pre,section,article,ul,ol,table,hr,dt,dd,figure';

function htmlToText(html: string): string {
  const $ = cheerio.load(`<body>${html}</body>`);
  $('script,style,head,title').remove();
  $('br').replaceWith('\u0001');
  $(BLOCKS).each((_, el) => {
    $(el).append('\u0002');
  });
  return $('body')
    .text()
    .replace(/[ \t\r\n\f\v\u00a0]+/g, ' ')
    .replace(/ ?\u0001 ?/g, '\n')
    .replace(/ ?\u0002 ?/g, '\n\n')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function readInput(ctx: ConvertContext): Promise<Buffer> {
  return fs.readFile(ctx.inputPath);
}

async function writeOut(ctx: ConvertContext, to: Format, data: Buffer | string): Promise<string> {
  const outputPath = path.join(ctx.outputDir, outputName(path.basename(ctx.inputPath), to));
  await fs.writeFile(outputPath, data);
  return outputPath;
}

function combinedHtml(epub: ParsedEpub, fallbackTitle: string): string {
  const title = escapeXml(epub.title || fallbackTitle);
  const sections = epub.chapters.map((c) => `<section>\n${c.html}\n</section>`).join('\n');
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head>\n<body>\n${sections}\n</body></html>\n`;
}

function baseName(p: string): string {
  const b = path.basename(p);
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(0, i) : b;
}

// ---------------------------------------------------------------------------
// EPUB writing (EPUB3, built with jszip)
// ---------------------------------------------------------------------------

interface BuildEpubInput {
  title: string;
  author: string;
  chapters: { title: string; paragraphs: string[] }[];
}

function paragraphXhtml(text: string): string {
  const lines = stripInvalidXmlChars(text).split(/\r?\n/).map(escapeXml);
  return `<p>${lines.join('<br/>')}</p>`;
}

function chapterXhtml(title: string, paragraphs: string[]): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!DOCTYPE html>\n` +
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">\n` +
    `<head><meta charset="utf-8"/><title>${escapeXml(stripInvalidXmlChars(title))}</title></head>\n` +
    `<body>\n${paragraphs.map(paragraphXhtml).join('\n')}\n</body>\n</html>\n`
  );
}

async function buildEpub(input: BuildEpubInput): Promise<Buffer> {
  const title = escapeXml(stripInvalidXmlChars(input.title));
  const author = escapeXml(stripInvalidXmlChars(input.author));
  const uid = `urn:uuid:${randomUUID()}`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n` +
      `  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>\n` +
      `</container>\n`,
  );

  const manifestItems: string[] = [`<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`];
  const spineItems: string[] = [];
  const navItems: string[] = [];
  input.chapters.forEach((ch, i) => {
    const id = `chap${i + 1}`;
    const file = `${id}.xhtml`;
    zip.file(`OEBPS/${file}`, chapterXhtml(ch.title, ch.paragraphs));
    manifestItems.push(`<item id="${id}" href="${file}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navItems.push(`<li><a href="${file}">${escapeXml(stripInvalidXmlChars(ch.title))}</a></li>`);
  });

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n` +
      `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">\n` +
      `<head><meta charset="utf-8"/><title>${title}</title></head>\n` +
      `<body>\n<nav epub:type="toc" id="toc"><h1>${title}</h1>\n<ol>\n${navItems.join('\n')}\n</ol></nav>\n</body>\n</html>\n`,
  );

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="en">\n` +
      `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n` +
      `  <dc:identifier id="bookid">${uid}</dc:identifier>\n` +
      `  <dc:title>${title}</dc:title>\n` +
      `  <dc:creator>${author}</dc:creator>\n` +
      `  <dc:language>en</dc:language>\n` +
      `  <meta property="dcterms:modified">${modified}</meta>\n` +
      `</metadata>\n` +
      `<manifest>\n${manifestItems.join('\n')}\n</manifest>\n` +
      `<spine>\n${spineItems.join('\n')}\n</spine>\n</package>\n`,
  );

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', mimeType: 'application/epub+zip' });
}

function metaFor(options: ConvertOptions, inputPath: string): { title: string; author: string } {
  return {
    title: options.title?.trim() || baseName(inputPath),
    author: options.author?.trim() || 'Unknown',
  };
}

/** Split text into paragraphs on blank lines. */
function splitParagraphs(text: string): string[] {
  const parts = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim().length > 0);
  return parts;
}

// ---------------------------------------------------------------------------
// Converters
// ---------------------------------------------------------------------------

async function epubToTxt(ctx: ConvertContext): Promise<ConvertResult> {
  ctx.onProgress(5);
  const epub = await parseEpub(await readInput(ctx));
  ctx.onProgress(60);
  const text = epub.chapters
    .map((c) => htmlToText(c.html))
    .filter((t) => t.length > 0)
    .join('\n\n');
  const outputPath = await writeOut(ctx, 'txt', text + '\n');
  ctx.onProgress(100);
  return { outputPath, notices: [] };
}

async function epubToHtml(ctx: ConvertContext): Promise<ConvertResult> {
  ctx.onProgress(5);
  const epub = await parseEpub(await readInput(ctx));
  ctx.onProgress(60);
  const outputPath = await writeOut(ctx, 'html', combinedHtml(epub, baseName(ctx.inputPath)));
  ctx.onProgress(100);
  return { outputPath, notices: [] };
}

async function epubToPdf(ctx: ConvertContext): Promise<ConvertResult> {
  ctx.onProgress(5);
  const epub = await parseEpub(await readInput(ctx));
  ctx.onProgress(40);
  const html = combinedHtml(epub, baseName(ctx.inputPath));
  const pdf = await getHtmlToPdf()(html, { pageSize: ctx.options.pageSize ?? 'A4' });
  const outputPath = await writeOut(ctx, 'pdf', pdf);
  ctx.onProgress(100);
  return { outputPath, notices: [] };
}

async function txtToEpub(ctx: ConvertContext): Promise<ConvertResult> {
  ctx.onProgress(5);
  const raw = (await readInput(ctx)).toString('utf8').replace(/^\uFEFF/, '');
  const meta = metaFor(ctx.options, ctx.inputPath);
  const paragraphs = splitParagraphs(raw);
  const epub = await buildEpub({
    ...meta,
    chapters: [{ title: meta.title, paragraphs: paragraphs.length ? paragraphs : [''] }],
  });
  const outputPath = await writeOut(ctx, 'epub', epub);
  ctx.onProgress(100);
  return { outputPath, notices: [] };
}

async function pdfToEpub(ctx: ConvertContext): Promise<ConvertResult> {
  ctx.onProgress(5);
  const pages = await extractPdfText(ctx.inputPath);
  ctx.onProgress(60);
  const meta = metaFor(ctx.options, ctx.inputPath);
  const chapters = pages.map((text, i) => {
    const paragraphs = splitParagraphs(text);
    return { title: `Page ${i + 1}`, paragraphs: paragraphs.length ? paragraphs : [''] };
  });
  if (chapters.length === 0) chapters.push({ title: 'Page 1', paragraphs: [''] });
  const epub = await buildEpub({ ...meta, chapters });
  const outputPath = await writeOut(ctx, 'epub', epub);
  ctx.onProgress(100);
  return { outputPath, notices: [] };
}

export const epubConverters: ConverterEntry[] = [
  { from: 'epub', to: 'txt', run: epubToTxt },
  { from: 'epub', to: 'html', run: epubToHtml },
  { from: 'epub', to: 'pdf', run: epubToPdf },
  { from: 'txt', to: 'epub', run: txtToEpub },
  { from: 'pdf', to: 'epub', run: pdfToEpub },
];

export function registerEpubConverters(): void {
  for (const entry of epubConverters) registerConverter(entry);
}
