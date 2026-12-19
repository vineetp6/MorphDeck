import { readFile } from 'node:fs/promises';
import PDFDocument from 'pdfkit';
import * as cheerio from 'cheerio';

export type PdfPageSize = 'A4' | 'Letter';

export interface WriteTextPdfOptions {
  paragraphs?: string[];
  text?: string;
  pageSize?: PdfPageSize;
  fontSize?: number;
}

export type HtmlToPdfFn = (html: string, opts: { pageSize: PdfPageSize }) => Promise<Buffer>;

/** Extract text per page (index 0 = page 1). Accepts a Buffer/Uint8Array or a file path. */
export async function extractPdfText(input: Buffer | Uint8Array | string): Promise<string[]> {
  const raw = typeof input === 'string' ? await readFile(input) : input;
  // pdfjs transfers/detaches the buffer, so always hand it a copy.
  const data = new Uint8Array(raw.byteLength);
  data.set(raw);

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;

  const pages: string[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let out = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        out += item.str;
        if (item.hasEOL) out += '\n';
      }
      pages.push(out.replace(/[ \t]+\n/g, '\n').trim());
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pages;
}

function collect(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

/** Write plain paragraphs to a PDF using the built-in Helvetica font. */
export async function writeTextPdf(opts: WriteTextPdfOptions): Promise<Buffer> {
  const pageSize = opts.pageSize ?? 'A4';
  const fontSize = opts.fontSize ?? 12;
  const paragraphs =
    opts.paragraphs ?? (opts.text ?? '').split(/\r?\n\s*\r?\n/).map((p) => p.replace(/\r?\n/g, ' ').trim());

  const doc = new PDFDocument({ size: pageSize, margin: 56 });
  doc.font('Helvetica').fontSize(fontSize);
  const done = collect(doc);
  for (const p of paragraphs) {
    doc.fontSize(fontSize).text(p, { paragraphGap: fontSize * 0.6 });
  }
  doc.end();
  return done;
}

const HEADING_SCALE: Record<string, number> = { h1: 2, h2: 1.6, h3: 1.35, h4: 1.2, h5: 1.1, h6: 1 };
const BLOCK_SELECTOR = 'h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,tr';

/** pdfkit fallback: renders headings and text blocks extracted from HTML. */
async function fallbackHtmlToPdf(html: string, opts: { pageSize: PdfPageSize }): Promise<Buffer> {
  const $ = cheerio.load(html);
  $('script,style,head,noscript').remove();
  const base = 12;
  const doc = new PDFDocument({ size: opts.pageSize, margin: 56 });
  const done = collect(doc);

  let wrote = false;
  $(BLOCK_SELECTOR).each((_, el) => {
    // skip containers whose text is rendered by a nested block (e.g. li > p, blockquote > p)
    if ($(el).find(BLOCK_SELECTOR).length > 0) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!text) return;
    const tag = el.type === 'tag' ? el.name : 'p';
    const scale = HEADING_SCALE[tag];
    const size = base * (scale ?? 1);
    doc.font(scale ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    doc.text(tag === 'li' ? `\u2022 ${text}` : text, { paragraphGap: size * 0.5 });
    wrote = true;
  });
  if (!wrote) {
    const text = $('body').text().replace(/\s+/g, ' ').trim() || $.root().text().replace(/\s+/g, ' ').trim();
    doc.font('Helvetica').fontSize(base).text(text);
  }
  doc.end();
  return done;
}

let injected: HtmlToPdfFn | null = null;

/** Inject a higher-fidelity renderer (e.g. Electron printToPDF). Pass null to reset. */
export function setHtmlToPdf(fn: HtmlToPdfFn | null): void {
  injected = fn;
}

/** Returns the injected renderer, or the pdfkit-based fallback. */
export function getHtmlToPdf(): HtmlToPdfFn {
  return injected ?? fallbackHtmlToPdf;
}
