// Generates assets/icon.png (512x512) and assets/icon.ico (16..256) from an SVG logo.
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = path.join(root, 'assets');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#6366f1"/>
      <stop offset="1" stop-color="#8b5cf6"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#g)"/>
  <polygon points="96,384 96,128 176,128 256,272 336,128 416,128 416,384 344,384 344,264 280,372 232,372 168,264 168,384" fill="#ffffff"/>
</svg>`;

await mkdir(assets, { recursive: true });
const base = Buffer.from(svg);
await sharp(base).resize(512, 512).png().toFile(path.join(assets, 'icon.png'));

const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = await Promise.all(sizes.map((s) => sharp(base).resize(s, s).png().toBuffer()));
await writeFile(path.join(assets, 'icon.ico'), await pngToIco(pngs));
console.log('Icons written to', assets);
