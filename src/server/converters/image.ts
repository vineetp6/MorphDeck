import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { Sharp } from 'sharp';
import { Resvg } from '@resvg/resvg-js';
import ImageTracer from 'imagetracerjs';
import pngToIco from 'png-to-ico';
import PDFDocument from 'pdfkit';
import type { ConvertOptions, Format } from '../../shared/index.js';
import { outputName } from '../../shared/index.js';
import { PAIRS, registerConverter } from '../registry.js';
import type { ConvertContext, ConvertResult, ConverterEntry } from '../registry.js';

const IMAGE_SET: ReadonlySet<Format> = new Set<Format>([
  'png', 'jpg', 'webp', 'gif', 'bmp', 'tiff', 'avif', 'ico', 'svg',
]);
const ICO_SIZES = [16, 32, 48, 64, 128, 256];

interface Raw {
  data: Buffer; // RGBA, 4 bytes/pixel
  width: number;
  height: number;
}

// ---------- BMP (libvips has no BMP support) ----------

function decodeBmp(buf: Buffer): Raw {
  if (buf.length < 54 || buf.toString('latin1', 0, 2) !== 'BM') throw new Error('Invalid BMP file');
  const dataOffset = buf.readUInt32LE(10);
  return decodeDib(buf, 14, dataOffset, false);
}

/** Decode a DIB (BITMAPINFOHEADER) at `start`. For ICO entries the height includes the AND mask. */
function decodeDib(buf: Buffer, start: number, pixelOffset: number | null, isIco: boolean): Raw {
  const headerSize = buf.readUInt32LE(start);
  const width = buf.readInt32LE(start + 4);
  let height = buf.readInt32LE(start + 8);
  const bpp = buf.readUInt16LE(start + 14);
  const compression = headerSize >= 40 ? buf.readUInt32LE(start + 16) : 0;
  const colorsUsed = headerSize >= 40 ? buf.readUInt32LE(start + 32) : 0;
  const topDown = height < 0;
  height = Math.abs(height);
  if (isIco) height = Math.floor(height / 2);
  if (compression !== 0 && compression !== 3) throw new Error('Compressed BMP is not supported');
  if (![1, 4, 8, 24, 32].includes(bpp)) throw new Error(`Unsupported BMP bit depth: ${bpp}`);

  let palette: Buffer | null = null;
  let paletteEnd = start + headerSize;
  if (bpp <= 8) {
    const n = colorsUsed || 1 << bpp;
    palette = buf.subarray(start + headerSize, start + headerSize + n * 4);
    paletteEnd += n * 4;
  } else if (compression === 3 && headerSize === 40) {
    paletteEnd += 12;
  }
  const offset = pixelOffset ?? paletteEnd;
  const stride = Math.floor((width * bpp + 31) / 32) * 4;
  const out = Buffer.alloc(width * height * 4);
  let hasAlpha = false;
  for (let y = 0; y < height; y++) {
    const srcRow = offset + (topDown ? y : height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (bpp === 32 || bpp === 24) {
        const p = srcRow + x * (bpp / 8);
        out[o] = buf[p + 2]!;
        out[o + 1] = buf[p + 1]!;
        out[o + 2] = buf[p]!;
        out[o + 3] = bpp === 32 ? buf[p + 3]! : 255;
        if (bpp === 32 && buf[p + 3]) hasAlpha = true;
      } else {
        const bitPos = x * bpp;
        const byte = buf[srcRow + (bitPos >> 3)]!;
        const idx = (byte >> (8 - bpp - (bitPos & 7))) & ((1 << bpp) - 1);
        const pe = idx * 4;
        out[o] = palette![pe + 2] ?? 0;
        out[o + 1] = palette![pe + 1] ?? 0;
        out[o + 2] = palette![pe] ?? 0;
        out[o + 3] = 255;
      }
    }
  }
  if (bpp === 32 && !hasAlpha && !isIco) {
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
  }
  if (isIco) {
    // AND mask follows the pixel data; applies when there is no per-pixel alpha.
    if (bpp !== 32 || !hasAlpha) {
      const maskOffset = offset + stride * height;
      const maskStride = Math.floor((width + 31) / 32) * 4;
      for (let y = 0; y < height; y++) {
        const row = maskOffset + (topDown ? y : height - 1 - y) * maskStride;
        for (let x = 0; x < width; x++) {
          const bit = ((buf[row + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;
          out[(y * width + x) * 4 + 3] = bit ? 0 : 255;
        }
      }
    }
  }
  return { data: out, width, height };
}

function encodeBmp(raw: Raw): Buffer {
  const { width, height, data } = raw;
  const pixelBytes = width * height * 4;
  const headerSize = 14 + 40;
  const out = Buffer.alloc(headerSize + pixelBytes);
  out.write('BM', 0, 'latin1');
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(headerSize, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(32, 28);
  out.writeUInt32LE(0, 30); // BI_RGB (32bpp BGRA)
  out.writeUInt32LE(pixelBytes, 34);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++) {
      const s = src + x * 4;
      const d = headerSize + (y * width + x) * 4;
      out[d] = data[s + 2]!;
      out[d + 1] = data[s + 1]!;
      out[d + 2] = data[s]!;
      out[d + 3] = data[s + 3]!;
    }
  }
  return out;
}

function rawToPng(raw: Raw): Promise<Buffer> {
  return sharp(raw.data, { raw: { width: raw.width, height: raw.height, channels: 4 } }).png().toBuffer();
}

// ---------- ICO input (libvips has no ICO support) ----------

/** Decode the largest image in an ICO file to PNG. */
async function icoToPng(buf: Buffer): Promise<Buffer> {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) {
    throw new Error('Invalid ICO file');
  }
  const count = buf.readUInt16LE(4);
  let best: { size: number; bytes: number; offset: number } | null = null;
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    const size = (buf[e] || 256) * (buf[e + 1] || 256);
    const bytes = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    if (!best || size > best.size) best = { size, bytes, offset };
  }
  if (!best) throw new Error('ICO file contains no images');
  const payload = buf.subarray(best.offset, best.offset + best.bytes);
  if (payload.subarray(1, 4).toString('latin1') === 'PNG') return Buffer.from(payload);
  return rawToPng(decodeDib(payload, 0, null, true));
}

// ---------- shared helpers ----------

function renderSvg(svg: Buffer, opts: ConvertOptions): Promise<Buffer> {
  const fitTo =
    opts.width && !opts.height
      ? { mode: 'width' as const, value: opts.width }
      : opts.height && !opts.width
        ? { mode: 'height' as const, value: opts.height }
        : { mode: 'original' as const };
  const png = new Resvg(svg, { fitTo }).render().asPng();
  return Promise.resolve(Buffer.from(png));
}

/** Load any input image as a PNG/raster buffer sharp can read (first frame for GIF handled by sharp). */
async function loadSource(from: Format, inputPath: string, opts: ConvertOptions): Promise<Buffer> {
  const buf = await fs.readFile(inputPath);
  if (from === 'svg') return renderSvg(buf, opts);
  if (from === 'ico') return icoToPng(buf);
  if (from === 'bmp') return rawToPng(decodeBmp(buf));
  return buf;
}

function applyResize(img: Sharp, opts: ConvertOptions): Sharp {
  const { width, height } = opts;
  if (!width && !height) return img;
  if (width && height) return img.resize(width, height, { fit: 'fill' });
  return img.resize({ width, height, withoutEnlargement: false });
}

async function encode(img: Sharp, to: Format, opts: ConvertOptions): Promise<Buffer> {
  const q = opts.quality;
  switch (to) {
    case 'png':
      return img.png().toBuffer();
    case 'jpg':
      return img.flatten({ background: '#ffffff' }).jpeg(q ? { quality: q } : {}).toBuffer();
    case 'webp':
      return img.webp(q ? { quality: q } : {}).toBuffer();
    case 'avif':
      return img.avif(q ? { quality: q } : {}).toBuffer();
    case 'tiff':
      return img.tiff().toBuffer();
    case 'gif':
      return img.gif().toBuffer();
    case 'bmp': {
      const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      return encodeBmp({ data, width: info.width, height: info.height });
    }
    default:
      throw new Error(`Unsupported raster target: ${to}`);
  }
}

async function toIco(png: Buffer, opts: ConvertOptions): Promise<Buffer> {
  void opts;
  const meta = await sharp(png).metadata();
  const max = Math.min(Math.max(meta.width ?? 1, meta.height ?? 1), 256);
  let sizes = ICO_SIZES.filter((s) => s <= max);
  if (sizes.length === 0) sizes = [max];
  const images = await Promise.all(
    sizes.map((s) =>
      sharp(png, { pages: 1 })
        .resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer(),
    ),
  );
  return pngToIco(images);
}

async function toPdf(png: Buffer, opts: ConvertOptions): Promise<Buffer> {
  const meta = await sharp(png).metadata();
  const w = meta.width ?? 1;
  const h = meta.height ?? 1;
  const doc = new PDFDocument({
    size: [w, h],
    margin: 0,
    info: { Title: opts.title ?? '', Author: opts.author ?? '' },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.image(png, 0, 0, { width: w, height: h });
  doc.end();
  return done;
}

async function toSvg(png: Buffer, opts: ConvertOptions): Promise<Buffer> {
  let img = sharp(png, { pages: 1 }).ensureAlpha();
  // Keep tracing tractable for very large rasters.
  img = img.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  let imgd = { width: info.width, height: info.height, data: new Uint8ClampedArray(data) };

  const tracer: Record<string, unknown> = { viewbox: true };
  if (opts.svgThreshold !== undefined) {
    // Binarize at the threshold, then trace as two colours (black/white).
    const t = opts.svgThreshold;
    const px = imgd.data;
    for (let i = 0; i < px.length; i += 4) {
      const lum = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
      const v = lum >= t ? 255 : 0;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    tracer.numberofcolors = 2;
    tracer.colorsampling = 0;
    tracer.pal = [
      { r: 0, g: 0, b: 0, a: 255 },
      { r: 255, g: 255, b: 255, a: 255 },
    ];
  } else {
    tracer.numberofcolors = 16;
  }
  if (opts.svgDetail !== undefined) {
    // detail 1..100: higher detail -> smaller error thresholds and fewer omitted paths.
    const d = opts.svgDetail;
    tracer.ltres = Math.max(0.1, 5 - (d / 100) * 4.9);
    tracer.qtres = tracer.ltres;
    tracer.pathomit = Math.max(0, Math.round(16 * (1 - d / 100)));
  }
  imgd = { ...imgd };
  return Buffer.from(ImageTracer.imagedataToSVG(imgd, tracer), 'utf8');
}

async function isAnimatedGif(file: string): Promise<boolean> {
  const meta = await sharp(file, { animated: true }).metadata();
  return (meta.pages ?? 1) > 1;
}

// ---------- converter ----------

async function convertImage(from: Format, to: Format, ctx: ConvertContext): Promise<ConvertResult> {
  const { inputPath, outputDir, options } = ctx;
  const notices: string[] = [];
  ctx.onProgress(5);

  let out: Buffer;
  if (from === 'gif' && to === 'gif') {
    // Keep animation: resize/re-encode all frames.
    let img = sharp(inputPath, { animated: true });
    if (options.width || options.height) {
      const animated = await isAnimatedGif(inputPath);
      if (animated && options.width && options.height) img = img.resize(options.width, options.height, { fit: 'fill' });
      else img = applyResize(img, options);
    }
    out = await img.gif().toBuffer();
  } else {
    if (from === 'gif' && to !== 'svg' && (await isAnimatedGif(inputPath))) {
      if (to !== 'webp') notices.push('Animated GIF: only the first frame was converted.');
    }
    const src = await loadSource(from, inputPath, options);
    ctx.onProgress(30);
    if (to === 'svg') {
      out = await toSvg(src, options);
    } else if (to === 'pdf') {
      const resized = await applyResize(sharp(src, { pages: 1 }), options).png().toBuffer();
      out = await toPdf(resized, options);
    } else if (to === 'ico') {
      out = await toIco(src, options);
    } else {
      // SVG sources with a single dimension were already rendered at size.
      const skipResize = from === 'svg' && !(options.width && options.height);
      const img = sharp(src, { pages: 1 });
      out = await encode(skipResize ? img : applyResize(img, options), to, options);
    }
  }

  ctx.onProgress(90);
  const outputPath = path.join(outputDir, outputName(path.basename(inputPath), to));
  await fs.writeFile(outputPath, out);
  ctx.onProgress(100);
  return { outputPath, notices };
}

/** All image-source converter entries derived from the static pair table. */
export const imageConverters: ConverterEntry[] = PAIRS.filter(
  ([from, to]) => IMAGE_SET.has(from) && (IMAGE_SET.has(to) || to === 'pdf'),
).map(([from, to]) => ({ from, to, run: (ctx: ConvertContext) => convertImage(from, to, ctx) }));

export function registerImageConverters(): void {
  for (const entry of imageConverters) registerConverter(entry);
}
