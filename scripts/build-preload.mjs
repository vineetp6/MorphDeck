// The package is "type":"module", but Electron's sandboxed preload must be CommonJS.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main/preload.ts'],
  outfile: 'dist/main/preload.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['electron'],
});
