# MorphDeck

MorphDeck is a local file converter for documents, images, and ebooks. It ships as a web app (React UI plus a local Express server) and as a Windows desktop app (Electron). All conversion happens on your machine.

## Folder structure

```
assets/             App icons used by the installer
scripts/            Build helpers (preload bundling)
src/
  main/             Electron main process and preload (desktop shell)
  renderer/         React UI (Vite, Tailwind)
  server/           Express API, job queue, converters, temp storage
  shared/           Types, format tables, options and naming shared by all layers
dist/               Build output (renderer, main, server, shared). Git-ignored
release/            Installer and zip output from build:win. Git-ignored
electron-builder.yml  Packaging configuration
```

## Prerequisites

- Windows 10 or 11 (x64)
- Node.js 20 or newer, with npm
- Optional: LibreOffice (see below)

Check your Node version in PowerShell:

```powershell
node --version
```

## Install dependencies

From the repository root:

```powershell
npm install
```

## Run the web app (development)

```powershell
npm run dev:web
```

This starts the API server (`tsx watch src/server/index.ts`, default port 3001) and the Vite dev server together. Open <http://localhost:5173>. Vite proxies `/api` to the API server.

To use a different API port:

```powershell
$env:MORPHDECK_PORT = "3002"; npm run dev:web
```

## Run the desktop app (development)

```powershell
npm run dev:desktop
```

This builds the renderer in watch mode, compiles the main process, waits for `dist/renderer/index.html`, then launches Electron.

If the `ELECTRON_RUN_AS_NODE` environment variable is set, Electron runs as plain Node and the app will not start. Unset it first:

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm run dev:desktop
```

## Build the Windows installer

```powershell
npm run build:win
```

This runs `build:renderer`, `build:main`, then `electron-builder --win nsis zip --x64`. Outputs are written to `release/`:

- `release/MorphDeck-Setup-x.x.x.exe` (NSIS installer; lets you pick the install directory and creates a desktop shortcut)
- `release/MorphDeck-x.x.x-win-x64.zip` (portable build; unzip and run `MorphDeck.exe`)

`x.x.x` is the `version` in `package.json`.

## Run the production server standalone

The server can serve the built UI without Electron. Build first, then start the compiled server:

```powershell
npm run build:renderer
npm run build:main
node dist/server/index.js
```

It prints `MorphDeck server listening on http://127.0.0.1:<port>`. Open that address in a browser. The server binds to `127.0.0.1` only.

Environment variables (all optional):

| Variable | Default | Purpose |
| --- | --- | --- |
| `MORPHDECK_PORT` | `3001` | Port to listen on (`0` picks a free port) |
| `MORPHDECK_STATIC_DIR` | `dist/renderer` | Folder with the built UI |
| `MAX_UPLOAD_MB` | `200` | Maximum upload size in MB |
| `MAX_CONCURRENCY` | based on CPU count | Number of conversions run at once |

Example:

```powershell
$env:MORPHDECK_PORT = "8080"; $env:MAX_UPLOAD_MB = "500"; node dist/server/index.js
```

## Tests

```powershell
npm test
```

## Optional: LibreOffice

LibreOffice gives the best fidelity for Word and document conversions. Install it from <https://www.libreoffice.org/download/> or with winget:

```powershell
winget install TheDocumentFoundation.LibreOffice
```

MorphDeck finds `soffice.exe` on `PATH` or in `C:\Program Files\LibreOffice\program` and `C:\Program Files (x86)\LibreOffice\program`. Restart the app after installing.

Without LibreOffice, MorphDeck uses its built-in converters and shows a notice that fidelity may be reduced. For PDF to Word, an optional `pdf2docx` sidecar executable (in `resources/sidecar`) is used when present; if it is missing or fails, the built-in converter produces a simpler layout and a notice is shown.

## Privacy

Files are processed locally. The server listens on `127.0.0.1` only, and MorphDeck makes no network calls to upload your files anywhere. No telemetry is collected.

## Cleanup behaviour

Uploads and results are stored in `%TEMP%\morphdeck`. A sweeper runs every 5 minutes and deletes entries older than 1 hour. The whole folder is removed when the server or app shuts down normally. After a crash, leftovers are removed by the next sweep or can be deleted by hand.

## Troubleshooting

- **Desktop window does not open or Electron behaves like Node:** `ELECTRON_RUN_AS_NODE` is set. Run `Remove-Item Env:ELECTRON_RUN_AS_NODE` and start again.
- **`EADDRINUSE` or "Failed to start server":** the port is taken. Set another one with `$env:MORPHDECK_PORT = "3002"`.
- **Web UI loads but conversions fail in `dev:web`:** the API server must run on the port Vite proxies to. Keep `MORPHDECK_PORT` the same for the whole command.
- **Standalone server shows a blank page or 404:** run `npm run build:renderer` first, or point `MORPHDECK_STATIC_DIR` at the built UI.
- **Upload rejected as too large:** raise `MAX_UPLOAD_MB`.
- **Notice about LibreOffice not found:** install LibreOffice, or accept the reduced-fidelity built-in output.
- **`npm install` fails on `sharp` or Electron downloads:** confirm Node 20+, then retry on a network that allows GitHub and npm downloads.
- **`build:win` fails with file-lock errors:** close any running MorphDeck instance and delete the `release` folder before rebuilding.
