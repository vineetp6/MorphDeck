# Requirements Document

## Introduction

MorphDeck is a privacy-first, offline universal file converter. All conversions run locally with no cloud APIs. The same React UI is served by a local Express server and is delivered in three forms: a browser Web App at `http://localhost:PORT`, a Windows Desktop App wrapped in Electron with an NSIS installer, and a Portable ZIP that runs `MorphDeck.exe` without installation. Supported conversions cover raster and vector images, Word and PDF documents, and EPUB and text content.

## Glossary

- **MorphDeck**: The complete application, including the Frontend, Conversion_Server, and Desktop_Shell.
- **Frontend**: The React, TypeScript, Vite, and Tailwind CSS user interface.
- **Conversion_Server**: The local Node.js Express server that exposes the API and runs Converters.
- **Converter**: A modular Conversion_Server service for one format family (image, pdf, epub, or word).
- **Desktop_Shell**: The Electron main process that starts the Conversion_Server, creates the application window, and handles native dialogs.
- **Web_Mode**: Running MorphDeck in a browser against the Conversion_Server.
- **Desktop_Mode**: Running MorphDeck inside the Desktop_Shell.
- **Job**: One requested conversion of one input file to one target format.
- **Job_Status**: One of Pending, Converting, Done, or Error.
- **File_Queue**: The Frontend list showing every Job with its Job_Status and progress.
- **Format_Registry**: The Conversion_Server data that maps each supported input format to its valid output formats, served by `/api/formats`.
- **Options_Panel**: The collapsible Frontend panel for conversion options.
- **Temp_Store**: The Conversion_Server directory holding uploaded and converted files.
- **Output_Directory**: The folder in which Desktop_Mode saves converted files.
- **LibreOffice**: The optional external `soffice` command-line tool used for high-fidelity Word to PDF.
- **Installer**: The NSIS package `release/MorphDeck-Setup-x.x.x.exe`.
- **Portable_Archive**: The ZIP package `release/MorphDeck-x.x.x-win-x64.zip`.

## Requirements

### Requirement 1: Local, offline operation

**User Story:** As a privacy-conscious user, I want all conversions to run on my machine, so that my files never leave my computer.

#### Acceptance Criteria

1. THE Conversion_Server SHALL perform every conversion using locally installed libraries or locally detected tools.
2. THE Conversion_Server SHALL bind only to the loopback interface.
3. WHILE no internet connection is available, THE MorphDeck SHALL complete every supported conversion that does not require LibreOffice.
4. THE Frontend SHALL load all scripts, styles, fonts, and icons from local assets.

### Requirement 2: File input and batch upload

**User Story:** As a user, I want to drag and drop one or many files, so that I can convert them in a single session.

#### Acceptance Criteria

1. THE Frontend SHALL provide a drag-and-drop zone that also opens a file picker when clicked.
2. WHEN the user drops or selects multiple files, THE Frontend SHALL add one Job per file to the File_Queue.
3. WHEN a file is added, THE Frontend SHALL detect its input format from its extension and content type.
4. IF a file has a format that is not in the Format_Registry, THEN THE Frontend SHALL mark that file as Error with a message naming the unsupported format.
5. IF a file exceeds the configured maximum upload size, THEN THE Conversion_Server SHALL reject it with an error message stating the limit.

### Requirement 3: Target format selection

**User Story:** As a user, I want to see only valid output formats for each file, so that I cannot choose an impossible conversion.

#### Acceptance Criteria

1. THE Conversion_Server SHALL serve the Format_Registry at `/api/formats`.
2. WHEN a file is added, THE Frontend SHALL show a dropdown containing only the output formats the Format_Registry lists for that input format.
3. THE Format_Registry SHALL support these input formats: PNG, JPG, WebP, GIF, BMP, TIFF, AVIF, ICO, SVG, PDF, DOCX, EPUB, and TXT.
4. THE Format_Registry SHALL list the target formats for PNG input as at least JPG, WebP, GIF, BMP, TIFF, AVIF, ICO, SVG, and PDF.
5. THE Format_Registry SHALL list the following document conversions: DOCX to PDF, PDF to DOCX, EPUB to TXT, EPUB to HTML, EPUB to PDF, TXT to EPUB, and PDF to EPUB.
6. WHEN the user selects a target format, THE Frontend SHALL apply it to that Job only.
7. WHERE multiple files are selected, THE Frontend SHALL offer an action that applies one target format to all compatible Jobs.

### Requirement 4: Image conversion

**User Story:** As a user, I want to convert between image formats, so that I can use images in any context.

#### Acceptance Criteria

1. WHEN a raster image is converted to a raster format, THE Image Converter SHALL produce output in the target format using `sharp`.
2. WHEN a raster image is converted to SVG, THE Image Converter SHALL vectorize the image using `potrace` or `imagetracerjs`.
3. WHEN an SVG is converted to a raster format, THE Image Converter SHALL render it using `@resvg/resvg-js`.
4. WHEN an image is converted to PDF, THE Image Converter SHALL produce a PDF containing the image on one page.
5. WHEN a quality value from 1 to 100 is supplied for a lossy target format, THE Image Converter SHALL encode the output at that quality.
6. WHEN a width, a height, or both are supplied, THE Image Converter SHALL resize the output and preserve the aspect ratio when only one dimension is supplied.
7. WHEN a threshold or detail value is supplied for SVG output, THE Image Converter SHALL use it to control the vectorization.
8. WHEN an image is converted to ICO, THE Image Converter SHALL produce a valid ICO file containing at least a 256×256 image or the largest size the source allows.
9. WHEN an animated GIF is converted to a format that does not support animation, THE Image Converter SHALL output the first frame.

### Requirement 5: Word and PDF conversion

**User Story:** As a user, I want to convert between Word and PDF, so that I can share or edit documents.

#### Acceptance Criteria

1. WHEN a DOCX file is converted to PDF and LibreOffice is detected, THE Word Converter SHALL use LibreOffice for the conversion.
2. IF LibreOffice is not detected, THEN THE Word Converter SHALL convert DOCX to PDF using `mammoth` and a local HTML-to-PDF renderer.
3. IF the Word Converter uses the fallback path, THEN THE Conversion_Server SHALL include a notice in the Job result that fidelity may be reduced and that installing LibreOffice improves it.
4. WHEN a PDF is converted to DOCX, THE Word Converter SHALL extract text with `pdf-parse` and generate a DOCX file with the `docx` library.
5. WHERE a bundled `pdf2docx` sidecar is available, THE Word Converter SHALL prefer it for PDF to DOCX.
6. WHEN a page size of A4 or Letter is supplied, THE Word Converter SHALL use it for generated PDF output.
7. WHEN a font size is supplied, THE Word Converter SHALL apply it to generated document text.
8. IF a PDF contains no extractable text, THEN THE Word Converter SHALL return an error message stating that scanned PDFs are not supported.

### Requirement 6: EPUB conversion

**User Story:** As a reader, I want to convert between EPUB, text, and PDF, so that I can read content on any device.

#### Acceptance Criteria

1. WHEN an EPUB is converted to TXT or HTML, THE EPUB Converter SHALL extract the spine items in reading order and strip markup for TXT.
2. WHEN a TXT file is converted to EPUB, THE EPUB Converter SHALL produce a valid EPUB3 package with OPF, navigation, and XHTML content.
3. WHEN an EPUB is converted to PDF, THE EPUB Converter SHALL render the extracted chapters to PDF.
4. WHEN a PDF is converted to EPUB, THE EPUB Converter SHALL extract the text of each page and compile it into a valid EPUB.
5. WHEN a Title or Author is supplied, THE EPUB Converter SHALL write it to the EPUB metadata.
6. IF an EPUB file is malformed or DRM-protected, THEN THE EPUB Converter SHALL return an error message identifying the cause.

### Requirement 7: Conversion options panel

**User Story:** As a user, I want to tune conversion settings, so that I control output quality and layout.

#### Acceptance Criteria

1. THE Frontend SHALL provide the Options_Panel in a collapsed state by default.
2. WHEN the selected Job is an image conversion, THE Options_Panel SHALL show a quality slider from 1 to 100, width and height inputs, and an SVG threshold and detail slider.
3. WHEN the selected Job is a document or EPUB conversion, THE Options_Panel SHALL show a page size selector (A4 or Letter), a font size input, and EPUB Title and Author inputs.
4. IF an option value is outside its valid range, THEN THE Frontend SHALL show a validation message and prevent submission.
5. THE Conversion_Server SHALL validate every option and reject out-of-range values with an error message.

### Requirement 8: Processing, status, and queue

**User Story:** As a user, I want to see live progress for each file, so that I know what is happening.

#### Acceptance Criteria

1. THE Conversion_Server SHALL expose `POST /api/convert` accepting a file, a target format, and options, and returning a Job identifier.
2. THE File_Queue SHALL display each Job with its Job_Status and a progress indicator.
3. WHEN a Job starts, THE File_Queue SHALL change its Job_Status from Pending to Converting.
4. WHEN a Job finishes successfully, THE File_Queue SHALL change its Job_Status to Done.
5. IF a Job fails, THEN THE File_Queue SHALL change its Job_Status to Error and display the error message.
6. IF one Job fails, THEN THE Conversion_Server SHALL continue processing the other Jobs.
7. THE Conversion_Server SHALL limit the number of concurrent conversions to a configured value.
8. IF a required external tool is missing, THEN THE Frontend SHALL show a message naming the tool and how to install it.

### Requirement 9: Download

**User Story:** As a user, I want to download results individually or all at once, so that I can collect my files easily.

#### Acceptance Criteria

1. THE Conversion_Server SHALL expose `GET /api/download/:id` returning the converted file for a Done Job.
2. WHEN the user clicks Download on a Done Job, THE Frontend SHALL download that file with a name based on the original name and the new extension.
3. WHEN the user clicks Download All, THE Conversion_Server SHALL return a ZIP archive of all Done Jobs created with `archiver`.
4. IF the download identifier is unknown or expired, THEN THE Conversion_Server SHALL respond with HTTP 404 and an error message.
5. IF two output files in one ZIP would have the same name, THEN THE Conversion_Server SHALL make the names unique.

### Requirement 10: Desktop-only features

**User Story:** As a desktop user, I want native folder integration, so that I can save and find results on disk.

#### Acceptance Criteria

1. WHILE running in Desktop_Mode, THE Frontend SHALL show a Show in Folder button on each Done Job.
2. WHEN the user clicks Show in Folder, THE Desktop_Shell SHALL reveal the output file in Windows Explorer.
3. WHILE running in Desktop_Mode, THE Frontend SHALL let the user choose the Output_Directory through a native folder dialog.
4. WHEN the user chooses an Output_Directory, THE Desktop_Shell SHALL persist it across restarts.
5. WHILE running in Web_Mode, THE Frontend SHALL hide the Show in Folder and Output_Directory controls.
6. IF the Output_Directory is not writable, THEN THE Desktop_Shell SHALL report an error and use the default Downloads folder.

### Requirement 11: Temporary file cleanup

**User Story:** As a user, I want temporary files removed automatically, so that my disk stays clean and my data is not left behind.

#### Acceptance Criteria

1. WHEN a converted file has been downloaded, THE Conversion_Server SHALL delete the file from the Temp_Store.
2. WHEN a file in the Temp_Store is older than 1 hour, THE Conversion_Server SHALL delete it.
3. WHEN the Conversion_Server starts, THE Conversion_Server SHALL delete leftover files in the Temp_Store from earlier runs.
4. WHEN the Conversion_Server shuts down, THE Conversion_Server SHALL delete the Temp_Store contents.
5. IF a Job fails, THEN THE Conversion_Server SHALL delete that Job's uploaded input file.

### Requirement 12: User interface and theming

**User Story:** As a user, I want a clean, modern interface, so that the tool is pleasant to use.

#### Acceptance Criteria

1. THE Frontend SHALL show the MorphDeck name and a geometric logo in the header.
2. THE Frontend SHALL provide a Dark and Light theme toggle.
3. WHEN the user toggles the theme, THE Frontend SHALL persist the choice and restore it on next load.
4. WHEN no choice has been stored, THE Frontend SHALL use the operating system color scheme preference.
5. THE Frontend SHALL be organized into Dropzone, FileQueue, FormatSelector, and Settings components under `/src/renderer`.
6. THE Frontend SHALL use Lucide icons.

### Requirement 13: Mode parity and development scripts

**User Story:** As a developer, I want to run the app as a web app or desktop app from one codebase, so that I can test both easily.

#### Acceptance Criteria

1. WHEN `npm run dev:web` is run, THE MorphDeck SHALL start the Conversion_Server and the Vite dev server so the Frontend is usable in Chrome or Edge.
2. WHEN `npm run dev:desktop` is run, THE MorphDeck SHALL start the Desktop_Shell pointing to the local Conversion_Server.
3. THE Frontend SHALL use the same code and API in Web_Mode and Desktop_Mode, differing only in the desktop-only features of Requirement 10.
4. WHEN the Desktop_Shell starts, THE Desktop_Shell SHALL start the Conversion_Server on an available local port and load the Frontend from it.
5. WHEN the main window closes, THE Desktop_Shell SHALL stop the Conversion_Server.
6. IF the Conversion_Server fails to start, THEN THE Desktop_Shell SHALL show an error dialog with the cause and exit.

### Requirement 14: Windows packaging

**User Story:** As a distributor, I want one command to produce an installer and a portable archive, so that I can ship MorphDeck to Windows users.

#### Acceptance Criteria

1. WHEN `npm run build:win` is run, THE build SHALL write `release/MorphDeck-Setup-x.x.x.exe` and `release/MorphDeck-x.x.x-win-x64.zip`.
2. THE Installer SHALL be an NSIS installer with a desktop shortcut option and the MorphDeck custom icon.
3. WHEN the Portable_Archive is extracted, THE MorphDeck SHALL run by launching `MorphDeck.exe` without installation.
4. THE build SHALL unpack native modules, including `sharp`, from the asar archive so they load at runtime.
5. THE build SHALL be configured through `electron-builder.yml`.
6. THE repository SHALL contain `.ico` and `.png` icons in `/assets`.

### Requirement 15: Project structure and documentation

**User Story:** As a developer, I want a clean structure and clear instructions, so that I can build and extend the app.

#### Acceptance Criteria

1. THE repository SHALL place the Frontend in `/src/renderer`, the Conversion_Server in `/src/server`, and the Desktop_Shell in `/src/main`.
2. THE Conversion_Server SHALL implement Converters in `/src/server/converters/image.ts`, `pdf.ts`, `epub.ts`, and `word.ts`.
3. THE Conversion_Server SHALL expose `/api/convert`, `/api/download/:id`, and `/api/formats`.
4. THE repository SHALL include step-by-step Windows commands to install dependencies, run Web_Mode, run Desktop_Mode, and build the Installer and Portable_Archive.
