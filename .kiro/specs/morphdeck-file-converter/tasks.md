# Implementation Plan: MorphDeck File Converter

## Overview

Implementation language is TypeScript throughout. Build order: project scaffold and shared logic, server core and converters, API routes, React Frontend, Electron shell, then packaging. Tests use Vitest, Supertest, React Testing Library, and `fast-check` (at least 100 iterations per property).

## Notes

- Tasks marked with `*` are optional tests and can be skipped for a faster MVP.
- Each property test references one design property and runs at least 100 iterations.
- Checkpoints pause for user feedback.

## Tasks

- [x] 1. Scaffold the project and shared module
  - [x] 1.1 Create project configuration and assets
    - Create `package.json` with all runtime and dev dependencies and the scripts `dev:web`, `dev:desktop`, `build:renderer`, `build:main`, and `build:win`
    - Create `tsconfig.json`, `tsconfig.node.json`, `vite.config.ts` (with `/api` proxy), `tailwind.config.ts` (`darkMode: 'class'`), and `postcss.config.js`
    - Create the folder structure under `src/shared`, `src/main`, `src/server`, `src/renderer`, and `scripts`
    - Add `assets/icon.ico` and `assets/icon.png`
    - _Requirements: 13.1, 13.2, 14.6, 15.1_
  - [x] 1.2 Implement shared types and helpers in `src/shared`
    - Define `Format`, `JobStatus`, and `ConvertOptions`
    - Implement `validateOptions`, `outputName`, and `uniqueNames`
    - _Requirements: 7.4, 7.5, 9.2, 9.5_
  - [ ]* 1.3 Write property test for options validation
    - **Property 9: Options validation accepts exactly the valid range**
    - **Validates: Requirements 7.4, 7.5**
  - [ ]* 1.4 Write property test for output naming
    - **Property 13: Output naming**
    - **Validates: Requirements 9.2**

- [x] 2. Implement server core
  - [x] 2.1 Implement the Format_Registry and `detectFormat`
    - Register all image, document, and EPUB pairs from Requirement 3 and expose `targetsFor` and `lookup`
    - _Requirements: 2.3, 3.1, 3.3, 3.4, 3.5_
  - [x] 2.2 Implement tool detection in `tools.ts`
    - Detect LibreOffice in `PATH` and standard Windows install paths and detect the bundled `pdf2docx` sidecar, never throwing when absent
    - _Requirements: 5.1, 5.5, 8.8_
  - [x] 2.3 Implement `TempStore` with `sweep`, startup cleanup, and shutdown cleanup
    - Use `os.tmpdir()/morphdeck/<id>/` and a 5-minute sweep interval with a 1-hour expiry
    - _Requirements: 11.2, 11.3, 11.4_
  - [ ]* 2.4 Write property test for sweep
    - **Property 16: Sweep removes exactly the expired entries**
    - **Validates: Requirements 11.2**
  - [x] 2.5 Implement `JobQueue`
    - Provide the status state machine, a configurable concurrency limit, per-Job error capture, and input deletion on failure
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 11.5_
  - [ ]* 2.6 Write property test for the Job state machine
    - **Property 10: Job status follows the legal state machine**
    - **Validates: Requirements 8.3, 8.4, 8.5**
  - [ ]* 2.7 Write property test for failure isolation
    - **Property 11: Failures are isolated**
    - **Validates: Requirements 8.6**
  - [ ]* 2.8 Write property test for the concurrency limit
    - **Property 12: Concurrency never exceeds the limit**
    - **Validates: Requirements 8.7**

- [x] 3. Implement converters
  - [x] 3.1 Implement `converters/image.ts`
    - Raster to raster with `sharp` (quality, resize, first frame for animated GIF), raster to SVG with `imagetracerjs` (threshold and detail), SVG to raster with `@resvg/resvg-js`, image to PDF with `pdfkit`, and ICO output
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9_
  - [ ]* 3.2 Write property test for raster conversion
    - **Property 5: Raster conversion produces the requested format**
    - **Validates: Requirements 4.1**
  - [ ]* 3.3 Write property test for resize
    - **Property 6: Resize honors dimensions and aspect ratio**
    - **Validates: Requirements 4.6**
  - [x] 3.4 Implement `converters/pdf.ts`
    - Text and image extraction with `pdfjs-dist`, plus `pdfkit` writing helpers with page size and font size, and an injectable `htmlToPdf` function
    - _Requirements: 5.6, 5.7, 6.3_
  - [x] 3.5 Implement `converters/word.ts`
    - DOCX to PDF using LibreOffice when detected, else `mammoth` plus renderer with a fidelity notice
    - PDF to DOCX using the `pdf2docx` sidecar when present, else `docx` generation, with an error for PDFs lacking extractable text
    - Use `execFile` with argument arrays and a timeout
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_
  - [x] 3.6 Implement `converters/epub.ts`
    - EPUB to TXT, HTML, and PDF with `jszip` and `cheerio`, TXT and PDF to EPUB3 with `epub-gen-memory` and Title and Author metadata
    - Return clear errors for malformed or DRM-protected EPUB
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6_
  - [ ]* 3.7 Write property test for the EPUB text round trip
    - **Property 7: EPUB text round trip**
    - **Validates: Requirements 6.1, 6.2**
  - [ ]* 3.8 Write property test for EPUB metadata
    - **Property 8: EPUB metadata preserved**
    - **Validates: Requirements 6.5**
  - [ ]* 3.9 Write example tests for converters
    - Cover SVG vectorization and rendering, image to PDF, ICO header, animated GIF, DOCX fallback with notice, page size, font size, PDF to DOCX, scanned PDF error, EPUB to PDF, PDF to EPUB, malformed EPUB, and LibreOffice and sidecar selection using mocked tool detection
    - _Requirements: 4.2, 4.3, 4.4, 4.7, 4.8, 4.9, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 6.3, 6.4, 6.6_

- [x] 4. Checkpoint: server core and converters
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Implement the HTTP API
  - [x] 5.1 Implement the Express app, config, and `startServer`
    - Bind to `127.0.0.1` with an optional port of 0, serve `dist/renderer` statically, and implement `GET /api/formats`, `POST /api/convert` (multer, size limit with 413, registry and options validation), and `GET /api/jobs/:id`
    - Register the four converters in the registry
    - _Requirements: 1.2, 2.5, 3.1, 8.1, 15.2, 15.3_
  - [x] 5.2 Implement download routes
    - `GET /api/download/:id` with 404 handling and delete-after-send, and `POST /api/download-zip` using `archiver` with unique names
    - _Requirements: 9.1, 9.3, 9.4, 9.5, 11.1_
  - [ ]* 5.3 Write property test for ZIP contents
    - **Property 14: ZIP contains every done Job with unique names**
    - **Validates: Requirements 9.3, 9.5**
  - [ ]* 5.4 Write property test for unknown download ids
    - **Property 15: Unknown download ids return 404**
    - **Validates: Requirements 9.4**
  - [ ]* 5.5 Write API example tests with Supertest
    - Cover `/api/formats` content, convert and poll flow, 413 on oversize upload, 400 on invalid options or pair, download then deletion, and loopback binding
    - _Requirements: 1.2, 2.5, 3.1, 3.3, 3.4, 3.5, 8.1, 9.1, 11.1_

- [x] 6. Implement the React Frontend
  - [x] 6.1 Implement the queue reducer in `state.ts`
    - Actions: `addFiles`, `setTarget`, `setTargetForAll`, `jobUpdate`, `remove`, with unsupported formats set to `error`
    - _Requirements: 2.2, 2.3, 2.4, 3.6, 3.7_
  - [ ]* 6.2 Write property test for one Job per file
    - **Property 1: One Job per added file**
    - **Validates: Requirements 2.2**
  - [ ]* 6.3 Write property test for format detection
    - **Property 2: Format detection is extension-driven and case-insensitive**
    - **Validates: Requirements 2.3, 2.4**
  - [ ]* 6.4 Write property test for offered targets
    - **Property 3: Offered targets equal registry targets**
    - **Validates: Requirements 3.2**
  - [ ]* 6.5 Write property test for scoped target changes
    - **Property 4: Target changes are scoped**
    - **Validates: Requirements 3.6, 3.7**
  - [x] 6.6 Implement `api.ts`, theme handling, and the Header
    - Typed API client with polling of job status, `ThemeToggle` with `localStorage` and OS default, and a Header with the MorphDeck name and geometric logo using Lucide icons
    - _Requirements: 1.4, 12.1, 12.2, 12.3, 12.4, 12.6_
  - [x] 6.7 Implement `Dropzone` and `FormatSelector`
    - Drag-and-drop and click-to-pick for multiple files, per-file target dropdown from the registry, and an apply-to-all action
    - _Requirements: 2.1, 2.2, 3.2, 3.7, 12.5_
  - [x] 6.8 Implement the `Settings` Options_Panel
    - Collapsed by default, image group (quality, width, height, SVG threshold and detail) and document group (page size, font size, EPUB Title and Author), with inline validation via `validateOptions`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 12.5_
  - [x] 6.9 Implement `FileQueue` and wire the App
    - Status badge, progress bar, error and notice text, missing-tool message, per-file Download, Download All as ZIP, and desktop-only Show in Folder and Output_Directory controls shown only when `window.morphdeck` exists
    - _Requirements: 8.2, 8.8, 9.2, 9.3, 10.1, 10.3, 10.5, 12.5_
  - [ ]* 6.10 Write component tests
    - Cover Options_Panel collapsed default and per-type groups, theme persistence and default, and desktop controls hidden without the bridge
    - _Requirements: 7.1, 7.2, 7.3, 10.1, 10.5, 12.3, 12.4_

- [x] 7. Checkpoint: web app complete
  - Ensure all tests pass and `npm run dev:web` serves a working app, ask the user if questions arise.

- [x] 8. Implement the Electron Desktop_Shell
  - [x] 8.1 Implement `main.ts`, `preload.ts`, and `settings.ts`
    - Start the server on a free loopback port, create a hardened `BrowserWindow`, stop the server on window close, show an error dialog on start failure, expose the `MorphDeckBridge` (choose folder, save to output directory, show in folder), and persist the output directory with a Downloads fallback
    - _Requirements: 10.2, 10.3, 10.4, 10.6, 13.2, 13.4, 13.5, 13.6_
  - [x] 8.2 Inject the Electron `printToPDF` renderer into the server
    - Use a hidden `BrowserWindow` for `htmlToPdf` with `pdfkit` fallback
    - _Requirements: 6.3_
  - [ ]* 8.3 Write desktop integration tests
    - Cover start on a free port, stop on close, settings persistence, mocked `shell.showItemInFolder` and folder dialog, and the unwritable directory fallback
    - _Requirements: 10.2, 10.3, 10.4, 10.6, 13.4, 13.5, 13.6_

- [x] 9. Packaging and documentation
  - [x] 9.1 Create `electron-builder.yml`
    - NSIS (non-one-click, desktop shortcut, custom icon) and ZIP targets for x64, `asarUnpack` for `sharp`, `@img`, and `@resvg`, and artifact names `MorphDeck-Setup-${version}.exe` and `MorphDeck-${version}-win-x64.zip` into `release`
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5_
  - [x] 9.2 Write `README.md` with Windows commands
    - Cover dependency install, `dev:web`, `dev:desktop`, `build:win`, and optional LibreOffice install
    - _Requirements: 15.4_
  - [x] 9.3 Run `npm run build:win` and verify the artifacts
    - Confirm both files in `release`, that the extracted ZIP launches `MorphDeck.exe`, and that `sharp` loads in the packaged app
    - _Requirements: 1.3, 14.1, 14.3, 14.4_

- [x] 10. Final checkpoint
  - Ensure all tests pass and both packages build, ask the user if questions arise.

## Task Dependency Graph

```json
{
"waves": [
  { "id": 0, "tasks": ["1.1"] },
  { "id": 1, "tasks": ["1.2"] },
  { "id": 2, "tasks": ["1.3", "1.4", "2.1", "2.2", "2.3"] },
  { "id": 3, "tasks": ["2.4", "2.5", "3.1", "3.4", "6.1"] },
  { "id": 4, "tasks": ["2.6", "2.7", "2.8", "3.2", "3.3", "3.5", "3.6", "6.2", "6.3", "6.4", "6.5"] },
  { "id": 5, "tasks": ["3.7", "3.8", "3.9"] },
  { "id": 6, "tasks": ["4"] },
  { "id": 7, "tasks": ["5.1"] },
  { "id": 8, "tasks": ["5.2", "6.6"] },
  { "id": 9, "tasks": ["5.3", "5.4", "5.5", "6.7", "6.8"] },
  { "id": 10, "tasks": ["6.9"] },
  { "id": 11, "tasks": ["6.10", "7"] },
  { "id": 12, "tasks": ["8.1"] },
  { "id": 13, "tasks": ["8.2", "9.1"] },
  { "id": 14, "tasks": ["8.3", "9.2", "9.3"] },
  { "id": 15, "tasks": ["10"] }
]
}
```
