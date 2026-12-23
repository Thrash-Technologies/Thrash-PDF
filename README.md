<div align="left">

# Thrash PDF

**Lightweight browser-based PDF utilities — every operation runs on your device. No uploads, no accounts, no server.**

</div>

[![GitHub_Pages](https://img.shields.io/badge/GitHub_Pages-fed001?style=for-the-badge&logo=githubpages&logoColor=1a1a00)](https://pages.github.com/)
[![JavaScript](https://img.shields.io/badge/JavaScript-2d2d2d?style=for-the-badge&logo=javascript&logoColor=fed001)](https://developer.mozilla.org/docs/Web/JavaScript)
[![GPL-3.0](https://img.shields.io/badge/GPL--3.0-fed001?style=for-the-badge&logo=gnu&logoColor=1a1a00)](LICENSE)

## Preview

<p align="center">
  <img src="assets/preview-merge.png" width="48%" alt="Merge panel with three files queued">
  <img src="assets/preview-organize.png" width="48%" alt="Organize panel with page thumbnails">
</p>

> Merge queues files with reorder and remove controls — Organize renders draggable page thumbnails.

## Features

- **Local-first:** files are read with browser File APIs and processed in page memory — nothing is uploaded, ever.
- **Ten tools:** merge, split, compress, rotate, organize, images → PDF, PDF → images, watermark, page numbers, metadata editor.
- **Offline-ready:** a service worker caches application assets after the first visit and loads pages from the network first so a new deploy arrives on the next visit; user documents are never cached.
- **Honest compression:** the result is only reported as compressed when it is actually smaller than the original.
- **Bundled dependencies:** pdf-lib, PDF.js, and JSZip ship inside the repository — zero CDN or third-party requests.

> Initial load is ~18 KB gzipped; processing libraries load on demand when a tool first needs them.

## Installation

Requires any static file server — no build step, no package manager.

```bash
# 1. clone the repository
git clone https://github.com/Thrash-Technologies/Thrash-PDF.git
cd Thrash-PDF

# 2. serve the folder
python3 -m http.server 8080
```

Open <http://localhost:8080> and pick a tool from the nav bar.

## Usage

```bash
# re-serve an existing checkout after pulling changes
python3 -m http.server 8080   # browse to http://localhost:8080
```

Work any task the same way: choose a tool, load files, adjust options, press the action button, download the result. Drag-and-drop works everywhere but stays optional — every file picker uses the standard browser dialog.

Options are remembered in local storage for your next visit. Drop files anywhere on the page or paste them.

| Shortcut | Action |
| --- | --- |
| `Ctrl+O` | Choose files |
| `Ctrl+V` | Paste copied files or a screenshot |
| `Ctrl+Enter` | Run the active tool, also while typing in a field |

On macOS use `Cmd` instead of `Ctrl`.

> `npx serve`, nginx, and GitHub Pages work identically. Opening `index.html` via `file://` covers basic tools; service workers and workers require a real server.

## Tools

| Tool | What it does |
|------|--------------|
| **Merge** | Combine multiple PDFs in the order listed — reorder or remove files before merging. |
| **Split** | Extract ranges like `1-3, 5, 8-10` — one PDF, each range as its own PDF, or every page as its own PDF (ZIP). |
| **Compress** | Low: structural re-save that keeps text searchable. Medium/High: re-render pages as images — smaller file, text may stop being selectable. Accepts one or many PDFs; several results download as a ZIP. |
| **Rotate** | Rotate one PDF or several at once by 90° / 180° / 270°, all pages or a selected range. Multiple results download as a ZIP. |
| **Organize** | Thumbnail grid — drag to reorder, select, duplicate, delete pages, then export. |
| **Images → PDF** | Contact-sheet builder: JPG/PNG/WebP/GIF/BMP/AVIF images into one PDF with 1–30 images per sheet, automatic or fixed grid, A4 / F4 / Letter / Legal / A3 / A5 / fit-to-image, orientation, contain/cover, margin, gap, quality, live preview and 90° rotation. Add by picker, drag & drop or paste. |
| **PDF → Images** | Render pages as PNG or JPG at 1× / 1.5× / 2× scale; multiple pages download as a ZIP. |
| **Watermark** | Text or image watermark with opacity, position, rotation, and page selection — one or many PDFs at once (ZIP for several). Rotated watermarks are placed by their rotated bounds, so they stay inside the page margins. |
| **Page Numbers** | Configurable start, position, font size, and format — `1`, `1 / 20`, `Page 1 of 20` — one or many PDFs at once (ZIP for several). |
| **Metadata** | Read and edit title, author, subject, and keywords. |

## Project structure

```
thrash-pdf/
├── index.html                # app shell — nav plus one panel per tool
├── manifest.json             # PWA manifest
├── sw.js                     # service worker — app assets only, never user files
├── LICENSE                   # GPL-3.0
├── css/
│   ├── style.css             # dark & gold theme
│   └── shell.css             # header, tabs and drop zone shared by all Thrash tools
├── js/
│   ├── app.js                # navigation, lazy feature loading
│   ├── shell.js              # page-wide drop, paste and shortcuts, shared
│   ├── core.js               # status, progress, download, error helpers
│   ├── file-handler.js       # picking, drag-drop, validation, file lists
│   ├── pdf-operations.js     # all pdf-lib ops — DOM-free, shared with worker
│   ├── worker.js             # runs operations off the main thread
│   └── features/             # one module per tool, imported on first use
├── assets/                   # icon and preview images
└── vendor/                   # bundled pdf-lib, PDF.js, JSZip — no CDNs
```

> Dependencies load dynamically: pdf-lib, PDF.js (with its worker), and JSZip are fetched only when a tool first needs them.

## Browser support

Current versions of Chrome, Edge, Firefox, and Safari. Mobile browsers work; very large documents may hit device memory limits.

## License

[GPL-3.0](LICENSE) — Thrash Tech.

## Privacy

- Files are read with the browser's File APIs and processed in page memory or a Web Worker.
- Nothing is uploaded — there is no backend to upload to.
- Object URLs and buffers are released after use; documents are not persisted.
- PDF JavaScript embedded in documents is never executed.
- If a future feature ever required an external service, it would be disclosed here and in the in-app About section first.

## Connect

[![GitHub](https://img.shields.io/badge/GitHub-2d2d2d?style=for-the-badge&logo=github&logoColor=fed001)](https://github.com/Thrash-Technologies)
[![Thrash_Tech](https://img.shields.io/badge/Thrash_Tech-fed001?style=for-the-badge&logoColor=1a1a00)](https://github.com/Thrash-Technologies)
