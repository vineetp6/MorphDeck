# Design Document

## Overview

MorphDeck is one TypeScript codebase delivered three ways. An Express server (the Conversion_Server) performs all conversions locally and serves the built React Frontend. In Web_Mode a browser talks to it directly. In Desktop_Mode, Electron starts the same server on a free loopback port and loads the Frontend from it. `electron-builder` packages the result as an NSIS installer and a ZIP.

Key decisions:

- **Single server, two shells.** The Frontend only speaks HTTP, so Web_Mode and Desktop_Mode share all code. Desktop-only features are exposed through a `window.morphdeck` bridge (preload script). The Frontend hides those controls when the bridge is absent (Requirement 13.3, 10.5).
- **Registry-driven conversion.** A single Format_Registry maps `(input, output)` pairs to a converter function. `/api/formats`, the Frontend dropdown, and request validation all read from it, so they cannot disagree (Requirement 3).
- **Pure-JS first, optional native tools.** LibreOffice and `pdf2docx` are detected at runtime and preferred when present. Pure-JS fallbacks always exist so conversions work offline and without extras (Requirement 5).
- **PDF rendering without a bundled browser.** HTML-to-PDF in Web_Mode and in the fallback path uses `pdfkit` with a simple layout from extracted text and images. In Desktop_Mode the server may use a hidden Electron `printToPDF` window for higher fidelity (Requirement 6.3). The server accepts an optional `htmlToPdf` function injected by the Desktop_Shell, and otherwise falls back to `pdfkit`.
- **Polling for progress.** The Frontend polls `GET /api/jobs/:id` (a supporting endpoint) for Job_Status and progress. This is simpler than WebSockets and works identically in both modes.
- **Target runtime.** Node 20 LTS, Electron current stable, Windows x64.

## Architecture

```mermaid
flowchart LR
  subgraph Desktop_Mode
    M[Electron main] -->|spawn in-process| S
    M -->|BrowserWindow loads| UI
    P[preload bridge] --- UI
    M --- P
  end
  subgraph Web_Mode
    B[Browser] --> UI
  end
  UI[React Frontend] -->|HTTP /api| S[Express Conversion_Server]
  S --> R[Format_Registry]
  R --> CI[image.ts]
  R --> CP[pdf.ts]
  R --> CE[epub.ts]
  R --> CW[word.ts]
  CW -.optional.-> LO[LibreOffice soffice]
  CW -.optional.-> PY[pdf2docx sidecar]
  S --> T[(Temp_Store)]
  S --> Q[Job queue and cleanup]
```

Folder structure:

```
MorphDeck/
├─ package.json
├─ electron-builder.yml
├─ tsconfig.json / tsconfig.node.json
├─ vite.config.ts / tailwind.config.ts / postcss.config.js
├─ assets/            icon.ico, icon.png
├─ scripts/           dev-desktop.mjs, build-all.mjs
├─ src/
│  ├─ shared/         types.ts, options.ts (validation), naming.ts
│  ├─ main/           main.ts, preload.ts, settings.ts
│  ├─ server/
│  │  ├─ index.ts, app.ts, config.ts
│  │  ├─ registry.ts, jobs.ts, tempStore.ts, tools.ts, zip.ts
│  │  ├─ routes/      convert.ts, download.ts, formats.ts, jobs.ts
│  │  └─ converters/  image.ts, pdf.ts, epub.ts, word.ts
│  └─ renderer/
│     ├─ index.html, main.tsx, App.tsx, api.ts, state.ts
│     └─ components/  Header, Dropzone, FileQueue, FormatSelector, Settings, ThemeToggle
└─ release/           build output (git-ignored)
```

## Components and Interfaces

### Shared types and validation (`src/shared`)

```ts
type Format = 'png'|'jpg'|'webp'|'gif'|'bmp'|'tiff'|'avif'|'ico'|'svg'|'pdf'|'docx'|'epub'|'txt'|'html';
type JobStatus = 'pending'|'converting'|'done'|'error';

interface ConvertOptions {
  quality?: number;        // 1..100
  width?: number;          // 1..16384
  height?: number;         // 1..16384
  svgThreshold?: number;   // 0..255
  svgDetail?: number;      // 1..100
  pageSize?: 'A4'|'Letter';
  fontSize?: number;       // 6..72
  title?: string;          // max 200 chars
  author?: string;         // max 200 chars
}

function validateOptions(o: unknown): { ok: true; value: ConvertOptions } | { ok: false; errors: string[] };
function outputName(inputName: string, target: Format): string;   // base name + new extension
function uniqueNames(names: string[]): string[];                  // adds " (n)" before the extension on collisions
```

The Frontend and server both import `validateOptions`, so client and server validation agree (Requirements 7.4, 7.5).

### Format_Registry (`registry.ts`)

```ts
interface ConverterEntry {
  from: Format; to: Format;
  run(ctx: ConvertContext): Promise<ConvertResult>;
}
interface ConvertContext { inputPath: string; outputDir: string; options: ConvertOptions; onProgress(pct: number): void; tools: ToolInfo; }
interface ConvertResult { outputPath: string; notices: string[]; }

function targetsFor(from: Format): Format[];
function lookup(from: Format, to: Format): ConverterEntry | undefined;
function detectFormat(filename: string, mime?: string): Format | undefined;
```

Image inputs (png, jpg, webp, gif, bmp, tiff, avif, ico, svg) map to all other image formats plus PDF. Raster to svg uses vectorization. Svg to raster uses resvg. ICO is accepted as input but listed as output for raster inputs and SVG. Document pairs are those in Requirement 3.5.

### Converters (`src/server/converters`)

| File | Responsibility | Libraries |
|---|---|---|
| `image.ts` | raster↔raster, raster→svg, svg→raster, image→pdf, ico encode | `sharp`, `imagetracerjs` (pure JS, chosen over `potrace` to avoid native build steps), `@resvg/resvg-js`, `pdfkit`, `png-to-ico` |
| `pdf.ts` | PDF text/image extraction and PDF writing helpers shared by word and epub | `pdfjs-dist` (legacy build), `pdfkit` |
| `word.ts` | DOCX→PDF, PDF→DOCX | `mammoth`, `pdfkit`/injected renderer, `docx`, LibreOffice and `pdf2docx` via `child_process.execFile` |
| `epub.ts` | EPUB→TXT/HTML/PDF, TXT→EPUB, PDF→EPUB | `jszip`, `cheerio`, `epub-gen-memory`, `pdf.ts` helpers |

Animated GIF input is read with `sharp(input, { pages: 1 })` for non-animated targets (Requirement 4.9). ICO output builds sizes up to the source size, capped at 256 (Requirement 4.8).

### Tool detection (`tools.ts`)

`detectTools()` looks for `soffice` in `PATH` and in `C:\Program Files\LibreOffice\program\` and its x86 variant, and for a bundled `resources/sidecar/pdf2docx.exe`. Results are cached and re-checked per request when absent. Missing tools never throw. Instead, converters add a `notices` entry, and `/api/formats` reports `tools: { libreoffice: boolean, pdf2docx: boolean }` so the UI can explain how to install LibreOffice (Requirements 5.2, 5.3, 8.8).

### HTTP API (`routes`)

| Route | Behavior |
|---|---|
| `GET /api/formats` | Returns `{ formats: Record<Format, Format[]>, tools, limits }`. |
| `POST /api/convert` | `multipart/form-data` (`multer`): `file`, `target`, `options` (JSON). Validates target against the registry and options with `validateOptions`, enforces max size (default 200 MB) with HTTP 413, creates a Job, returns `{ id }` with 202. |
| `GET /api/jobs/:id` | Returns `{ id, status, progress, error?, notices?, outputName? }`. |
| `GET /api/download/:id` | Streams the output for a done Job with `Content-Disposition`. Deletes the Job files after the response finishes. Returns 404 for unknown or expired ids. |
| `POST /api/download-zip` | Body `{ ids: string[] }`. Streams a ZIP via `archiver` with names made unique by `uniqueNames`. Deletes included Jobs after the stream finishes. |

Download-after-delete (Requirement 11.1): the Frontend's "Download" saves the file, and the server deletes it after sending. In Desktop_Mode the Desktop_Shell instead copies the converted file into the Output_Directory (via the bridge `saveToOutputDir(jobId)`), which makes Show in Folder possible after the Temp_Store copy is deleted.

### Job queue and Temp_Store (`jobs.ts`, `tempStore.ts`)

- `JobQueue` holds an in-memory `Map<id, Job>` and runs at most `MAX_CONCURRENCY` Jobs (default `min(4, cpus)`). A Job moves `pending → converting → done|error`. An exception in one Job is caught and recorded only on that Job.
- `TempStore` owns `os.tmpdir()/morphdeck/<id>/`. `sweep(now)` removes entries whose mtime is older than 1 hour. It runs every 5 minutes, at startup (which removes everything left from earlier runs), and on shutdown (`SIGINT`, `SIGTERM`, and Electron `before-quit`).
- A failed Job's input is removed immediately (Requirement 11.5).

### Desktop_Shell (`src/main`)

- `main.ts`: calls `startServer({ port: 0 })`, which listens on `127.0.0.1` and resolves with the chosen port. It creates a `BrowserWindow` (`contextIsolation: true`, `nodeIntegration: false`, preload script) that loads `http://127.0.0.1:<port>`. If startup fails, it calls `dialog.showErrorBox` and `app.exit(1)`. On `window-all-closed`, it stops the server and quits.
- `preload.ts` exposes through `contextBridge`:

```ts
interface MorphDeckBridge {
  isDesktop: true;
  chooseOutputDir(): Promise<string | null>;
  getOutputDir(): Promise<string>;
  saveToOutputDir(jobId: string): Promise<string>;   // returns saved path
  showInFolder(path: string): Promise<void>;        // shell.showItemInFolder
}
```

- `settings.ts` stores `outputDir` in `app.getPath('userData')/settings.json` (Requirement 10.4). If the directory is not writable, it reports an error and falls back to `app.getPath('downloads')` (Requirement 10.6).
- The shell injects `htmlToPdf` (hidden `BrowserWindow` plus `webContents.printToPDF`) into the server.

### Frontend (`src/renderer`)

- `state.ts`: a reducer for the queue: `addFiles`, `setTarget`, `setTargetForAll`, `jobUpdate`, `remove`. It is pure and independent of React so it can be tested directly.
- `Dropzone`: handles drop and click-to-pick, and dispatches `addFiles`. Unsupported formats produce an Error entry (Requirement 2.4).
- `FormatSelector`: renders `targetsFor(inputFormat)` from the cached `/api/formats` response, plus an "apply to all" action.
- `Settings`: collapsible Options_Panel. It shows image or document groups based on the selected Job and validates through `validateOptions`.
- `FileQueue`: rows with status, progress bar, error text, Download, and (desktop only) Show in Folder. Footer has Download All and the Output_Directory control (desktop only).
- `ThemeToggle`: toggles the `dark` class on `<html>`, stores the choice in `localStorage`, and defaults to `prefers-color-scheme`.
- Tailwind uses `darkMode: 'class'`. Fonts and icons are bundled (Lucide as React components, no CDN).

### Build and scripts

```json
{
  "scripts": {
    "dev:web": "concurrently -k \"tsx watch src/server/index.ts\" \"vite\"",
    "dev:desktop": "concurrently -k \"vite build --watch\" \"wait-on dist/renderer/index.html && electron .\"",
    "build:renderer": "vite build",
    "build:main": "tsc -p tsconfig.node.json",
    "build:win": "npm run build:renderer && npm run build:main && electron-builder --win nsis zip --x64"
  }
}
```

`electron-builder.yml` key settings:

```yaml
appId: com.morphdeck.app
productName: MorphDeck
directories: { output: release }
files: [ "dist/**", "package.json" ]
asar: true
asarUnpack: [ "**/node_modules/sharp/**", "**/node_modules/@img/**", "**/node_modules/@resvg/**" ]
win:
  icon: assets/icon.ico
  target: [ { target: nsis, arch: [x64] }, { target: zip, arch: [x64] } ]
  artifactName: "${productName}-${version}-win-x64.${ext}"
nsis:
  oneClick: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  artifactName: "${productName}-Setup-${version}.${ext}"
```

In dev:web the Vite dev server proxies `/api` to the Express port. In production the Express server serves `dist/renderer` statically. The zip target contains `MorphDeck.exe` and runs without install.

## Data Models

```ts
interface Job {
  id: string;                 // random UUID
  inputName: string;
  from: Format;
  to: Format;
  options: ConvertOptions;
  status: JobStatus;
  progress: number;           // 0..100
  error?: string;
  notices: string[];
  inputPath: string;
  outputPath?: string;
  outputName?: string;
  createdAt: number;          // ms epoch
}

interface QueueItem {         // Frontend
  localId: string;
  file: File;
  from?: Format;
  to?: Format;
  options: ConvertOptions;
  status: JobStatus;
  progress: number;
  error?: string;
  serverId?: string;
  notices: string[];
  savedPath?: string;         // desktop only
}
```

## Error Handling

| Condition | Result |
|---|---|
| Unsupported input extension | Queue item set to `error` with "Unsupported format: .xyz" (client, no upload). |
| Invalid options | Client blocks submit. Server returns 400 with the `errors` list. |
| Upload over limit | 413 with "File exceeds the N MB limit". |
| `(from, to)` pair not in registry | 400 with "Cannot convert X to Y". |
| Converter throws | Job `error` with a short message, full stack only in the server log. Input deleted. Other Jobs continue. |
| LibreOffice missing | Fallback path used, notice "LibreOffice not found. Output was produced with the built-in converter and fidelity may be reduced. Install LibreOffice for best results." |
| Scanned PDF | Error "No extractable text found. Scanned PDFs are not supported." |
| Malformed or DRM EPUB | Error naming the cause (`invalid ZIP`, `missing container.xml`, `encrypted content`). |
| Unknown or expired download id | 404 `{ error }`. |
| Output_Directory not writable | Error toast and fallback to Downloads. |
| Server fails to start in Desktop_Mode | Native error dialog, exit code 1. |

Subprocess calls use `execFile` with argument arrays, a timeout (120 s), and temp paths created by the server, never raw user filenames, to avoid command injection. Uploaded filenames are sanitized and used only for display and `Content-Disposition`.

## Testing Strategy

- **Property-based tests** with `fast-check` under Vitest, at least 100 iterations each, for pure logic and for converters on generated small inputs. Each test carries a tag comment `Feature: morphdeck-file-converter, Property N: <text>`.
- **Example tests** (Vitest + Supertest) for API routes, converter fixtures (PNG→JPG, SVG→PNG, ICO header, PDF header, DOCX fallback, scanned-PDF error, malformed EPUB, animated GIF), tool-missing fallbacks (mock `detectTools`), and Settings persistence.
- **Component tests** (Vitest + React Testing Library) for Options_Panel collapsed state, option groups per Job type, hidden desktop controls in Web_Mode, theme persistence and default. These are UI rendering checks, so they use examples and not property tests.
- **Integration tests**: Electron main starts the server on a free port and stops it on close (Playwright for Electron or a script-level smoke test), offline conversion with network blocked, Show in Folder and folder dialog via a mocked `shell` and `dialog`.
- **Smoke checks** (manual or CI script): `npm run build:win` produces both artifacts, `electron-builder.yml` contains NSIS options and `asarUnpack`, icons exist, the extracted ZIP launches `MorphDeck.exe`, `dev:web` and `dev:desktop` start. Packaging and configuration are verified this way and not with property tests.

## Correctness Properties

*A property is a characteristic that must hold for all valid inputs. Each property below is implemented by one property-based test.*

### Property 1: One Job per added file

*For any* list of N files added, the queue SHALL contain exactly N new items, one per file.

**Validates: Requirements 2.2**

### Property 2: Format detection is extension-driven and case-insensitive

*For any* filename ending in a supported extension in any letter case, `detectFormat` SHALL return that format. *For any* filename with an unsupported extension, it SHALL return undefined and the queue item SHALL be in the `error` state with a message containing the extension.

**Validates: Requirements 2.3, 2.4**

### Property 3: Offered targets equal registry targets

*For any* input format, the targets shown by FormatSelector SHALL equal `targetsFor(format)` and every offered pair SHALL have a converter in the registry.

**Validates: Requirements 3.2**

### Property 4: Target changes are scoped

*For any* queue and any item, `setTarget` SHALL change the target of that item only. *For any* queue and target, `setTargetForAll` SHALL change exactly the items whose registry targets include that target.

**Validates: Requirements 3.6, 3.7**

### Property 5: Raster conversion produces the requested format

*For any* generated raster image and any raster target format, the output SHALL decode as that format.

**Validates: Requirements 4.1**

### Property 6: Resize honors dimensions and aspect ratio

*For any* image and any width and/or height within range, the output dimensions SHALL equal the supplied values, and when only one is supplied the output aspect ratio SHALL match the input within one pixel of rounding.

**Validates: Requirements 4.6**

### Property 7: EPUB text round trip

*For any* generated text, converting TXT to EPUB and then EPUB to TXT SHALL yield text equal to the original after whitespace normalization, and the intermediate EPUB SHALL contain the required package files.

**Validates: Requirements 6.1, 6.2**

### Property 8: EPUB metadata preserved

*For any* title and author strings (including XML special characters), the generated EPUB's package metadata SHALL contain them after XML unescaping.

**Validates: Requirements 6.5**

### Property 9: Options validation accepts exactly the valid range

*For any* options object, `validateOptions` SHALL accept it if and only if every present field is within its defined range, and the server SHALL reject exactly the objects the Frontend rejects.

**Validates: Requirements 7.4, 7.5**

### Property 10: Job status follows the legal state machine

*For any* sequence of Job events, the status SHALL move only along `pending → converting → done` or `pending → converting → error`, and a failing converter SHALL produce `error` with a non-empty message.

**Validates: Requirements 8.3, 8.4, 8.5**

### Property 11: Failures are isolated

*For any* batch containing a mix of succeeding and failing converters, every succeeding Job SHALL end in `done`.

**Validates: Requirements 8.6**

### Property 12: Concurrency never exceeds the limit

*For any* batch of Jobs and any configured limit L, the number of Jobs in `converting` SHALL never exceed L at any time.

**Validates: Requirements 8.7**

### Property 13: Output naming

*For any* input filename and target format, `outputName` SHALL equal the input's base name with the target extension.

**Validates: Requirements 9.2**

### Property 14: ZIP contains every done Job with unique names

*For any* set of done Jobs, including ones whose output names collide, the ZIP SHALL contain exactly one entry per Job and all entry names SHALL be distinct.

**Validates: Requirements 9.3, 9.5**

### Property 15: Unknown download ids return 404

*For any* identifier that is not a live Job id, `GET /api/download/:id` SHALL respond 404 with an error message.

**Validates: Requirements 9.4**

### Property 16: Sweep removes exactly the expired entries

*For any* set of Temp_Store entries with arbitrary ages and any current time, `sweep` SHALL delete exactly the entries older than 1 hour and keep all others.

**Validates: Requirements 11.2**
