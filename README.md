# PressFlow VDP — Client-Side Variable Data Printing

A 100% client-side, static-hostable Variable Data Printing (VDP) web application built for commercial print production facilities. Designed as a clean, fast, modern replacement for PrintShop Mail 7 for everyday mail-merge, ticketing, numbering, QR/barcode, and N-Up imposition jobs.

## Core Prepress Guarantees
- **Non-Destructive PDFs:** Input PDFs are never rasterised, flattened, or altered. Base pages are embedded once per output file as untouched PDF Form XObjects via `pdf-lib`, preserving all original vectors, embedded fonts, CMYK colour profiles, and `MediaBox`/`CropBox`/`TrimBox`/`BleedBox`/`Rotate` metadata.
- **True CMYK Variable Overlays:** Variable text, vector QR codes, and vector Code 128 barcodes are drawn in true `cmyk()` (defaulting to pure `0/0/0/100` K-only black, with custom CMYK % inputs). Crop marks use `100/100/100/100` Registration Black hairlines.
- **100% Client-Side:** Runs entirely in the browser with no backend required—files never leave the user's machine. Ready for static hosting (e.g., GitHub Pages).

## Features
1. **Base PDF Upload & Inspection:** Multi-page PDF drag-and-drop, mm dimensions, TrimBox/BleedBox detection, rotation support, and one-click sample 2-page PDF + data loader.
2. **Data Sources & Sequential Numbering:** `.csv`, `.xlsx`, and `.xls` import via SheetJS plus standalone or combined multi-counter sequential numbering (prefix, start, step, count, zero-padding, suffix).
3. **Visual Drag-and-Drop Editor:** Millimetre-based positioning, drag/resize/rotate (0°/90°/180°/270° or arbitrary angle), TrimBox/BleedBox overlays, snap-to-align guides, `{{Placeholder}}` templates with postal blank-line suppression, custom `.ttf`/`.otf` font embedding (`@pdf-lib/fontkit`), vector QR codes & Code 128 barcodes, live record scrubbing, **"Preview Longest Values"**, and real-time overflow warnings.
4. **Job Presets:** Save/load portable `.json` presets and quick-access browser `localStorage` recents with automatic missing-column detection.
5. **Press-Ready Export:** Single-up output or **N-Up Imposition** (SRA3, A3, A4, custom mm) with auto-fit/manual grid, gutters, registration-black crop marks, **Cut & Stack** sequential ordering, duplex back-side mirroring, live progress, and chunked file splitting.

## Development & Static Build

```bash
npm install
npm run dev      # Start local dev server
npm test         # Run unit tests (coordinates, templates, Cut & Stack, pdf-lib export)
npm run build    # Type-check and build static bundle into dist/
```

The Vite config uses `base: './'`, so the `dist/` folder can be deployed directly to GitHub Pages or any static web server.
