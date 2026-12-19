import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mammoth from 'mammoth';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { outputName } from '../../shared/index.js';
import { registerConverter } from '../registry.js';
import type { ConvertContext, ConvertResult, ConverterEntry } from '../registry.js';
import { runTool } from '../tools.js';
import { extractPdfText, getHtmlToPdf } from './pdf.js';

export const LIBREOFFICE_NOTICE =
  'LibreOffice not found. Output was produced with the built-in converter and fidelity may be reduced. Install LibreOffice for best results.';
export const NO_TEXT_ERROR = 'No extractable text found. Scanned PDFs are not supported.';

const DEFAULT_FONT_SIZE = 12;
// Page sizes in twips (1/20 pt).
const DOCX_PAGE = {
  A4: { width: 11906, height: 16838 },
  Letter: { width: 12240, height: 15840 },
} as const;

async function mammothFallback(ctx: ConvertContext, outputPath: string): Promise<void> {
  const { value: html } = await mammoth.convertToHtml({ path: ctx.inputPath });
  ctx.onProgress(50);
  const pdf = await getHtmlToPdf()(html, { pageSize: ctx.options.pageSize ?? 'A4' });
  await fs.writeFile(outputPath, pdf);
}

async function docxToPdf(ctx: ConvertContext): Promise<ConvertResult> {
  const outputPath = path.join(ctx.outputDir, outputName(path.basename(ctx.inputPath), 'pdf'));
  const notices: string[] = [];
  ctx.onProgress(5);

  const soffice = ctx.tools.libreoffice;
  if (soffice) {
    const work = await fs.mkdtemp(path.join(ctx.outputDir, 'lo-'));
    try {
      const outDir = path.join(work, 'out');
      const profile = path.join(work, 'profile');
      await fs.mkdir(outDir, { recursive: true });
      const input = path.resolve(ctx.inputPath);
      await runTool(soffice, [
        `-env:UserInstallation=${pathToFileURL(profile).href}`,
        '--headless',
        '--convert-to',
        'pdf',
        '--outdir',
        outDir,
        input,
      ]);
      const produced = path.join(outDir, `${path.parse(input).name}.pdf`);
      await fs.rename(produced, outputPath);
      ctx.onProgress(100);
      return { outputPath, notices };
    } catch {
      notices.push(LIBREOFFICE_NOTICE);
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => undefined);
    }
  } else {
    notices.push(LIBREOFFICE_NOTICE);
  }

  await mammothFallback(ctx, outputPath);
  ctx.onProgress(100);
  return { outputPath, notices };
}

export async function buildDocxFromPages(
  pages: string[],
  opts: { pageSize?: 'A4' | 'Letter'; fontSize?: number },
): Promise<Buffer> {
  const size = (opts.fontSize ?? DEFAULT_FONT_SIZE) * 2; // half-points
  const page = DOCX_PAGE[opts.pageSize ?? 'A4'];
  const paragraphs = pages.flatMap((text, i) => {
    const lines = text.split(/\r?\n/);
    return lines.map(
      (line, j) =>
        new Paragraph({
          pageBreakBefore: i > 0 && j === 0,
          children: [new TextRun({ text: line, size })],
        }),
    );
  });
  const doc = new Document({
    sections: [{ properties: { page: { size: page } }, children: paragraphs }],
  });
  return Packer.toBuffer(doc);
}

async function pdfToDocx(ctx: ConvertContext): Promise<ConvertResult> {
  const outputPath = path.join(ctx.outputDir, outputName(path.basename(ctx.inputPath), 'docx'));
  const notices: string[] = [];
  ctx.onProgress(5);

  const sidecar = ctx.tools.pdf2docx;
  if (sidecar) {
    try {
      await runTool(sidecar, ['convert', path.resolve(ctx.inputPath), outputPath]);
      ctx.onProgress(100);
      return { outputPath, notices };
    } catch {
      await fs.rm(outputPath, { force: true }).catch(() => undefined);
      notices.push('The pdf2docx converter failed. Output was produced with the built-in converter and layout may be simplified.');
    }
  }

  const pages = await extractPdfText(ctx.inputPath);
  ctx.onProgress(60);
  if (pages.every((p) => p.trim().length === 0)) throw new Error(NO_TEXT_ERROR);
  const buf = await buildDocxFromPages(pages, ctx.options);
  await fs.writeFile(outputPath, buf);
  ctx.onProgress(100);
  return { outputPath, notices };
}

export const wordConverters: ConverterEntry[] = [
  { from: 'docx', to: 'pdf', run: docxToPdf },
  { from: 'pdf', to: 'docx', run: pdfToDocx },
];

export function registerWordConverters(): void {
  for (const e of wordConverters) registerConverter(e);
}
