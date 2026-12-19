import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { epubConverters } from './epub.js';
import type { ConvertContext } from '../registry.js';
import type { ConvertOptions } from '../../shared/index.js';

const run = async (from: string, to: string, inputPath: string, outputDir: string, options: ConvertOptions = {}) => {
  const entry = epubConverters.find((e) => e.from === from && e.to === to)!;
  const ctx: ConvertContext = { inputPath, outputDir, options, onProgress() {}, tools: {} as never };
  return entry.run(ctx);
};

describe('epub converters', () => {
  it('round-trips txt -> epub -> txt and writes metadata', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'epub-'));
    const src = path.join(dir, 'book.txt');
    const text = 'First para\nline two & <b>\n\nSecond para';
    await fs.writeFile(src, text);
    const e = await run('txt', 'epub', src, dir, { title: 'T & "Q"', author: 'A<B' });
    const zip = await JSZip.loadAsync(await fs.readFile(e.outputPath));
    const opf = await zip.file('OEBPS/content.opf')!.async('string');
    expect(opf).toContain('<dc:title>T &amp; &quot;Q&quot;</dc:title>');
    expect(opf).toContain('<dc:creator>A&lt;B</dc:creator>');
    expect(zip.file('OEBPS/nav.xhtml')).toBeTruthy();

    const out = path.join(dir, 'out');
    await fs.mkdir(out);
    const t = await run('epub', 'txt', e.outputPath, out);
    expect((await fs.readFile(t.outputPath, 'utf8')).trim()).toBe(text);
  });

  it('rejects invalid zip, missing container and DRM', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'epub-'));
    const bad = path.join(dir, 'bad.epub');
    await fs.writeFile(bad, 'nope');
    await expect(run('epub', 'txt', bad, dir)).rejects.toThrow('Invalid EPUB: not a valid ZIP archive');

    const z = new JSZip();
    z.file('x.txt', 'x');
    const nc = path.join(dir, 'nc.epub');
    await fs.writeFile(nc, await z.generateAsync({ type: 'nodebuffer' }));
    await expect(run('epub', 'txt', nc, dir)).rejects.toThrow('container.xml');

    z.file(
      'META-INF/encryption.xml',
      '<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>',
    );
    const drm = path.join(dir, 'drm.epub');
    await fs.writeFile(drm, await z.generateAsync({ type: 'nodebuffer' }));
    await expect(run('epub', 'txt', drm, dir)).rejects.toThrow('EPUB is DRM-protected and cannot be converted');
  });

  it('converts epub to html and pdf', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'epub-'));
    const src = path.join(dir, 'b.txt');
    await fs.writeFile(src, 'Hello world\n\nBye');
    const e = await run('txt', 'epub', src, dir);
    const h = await run('epub', 'html', e.outputPath, dir);
    expect(await fs.readFile(h.outputPath, 'utf8')).toContain('Hello world');
    const p = await run('epub', 'pdf', e.outputPath, dir, { pageSize: 'Letter' });
    expect((await fs.readFile(p.outputPath)).subarray(0, 4).toString()).toBe('%PDF');
  });
});
