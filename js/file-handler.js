/*
 * Thrash PDF — file-handler.js
 * File picking, drag-and-drop (optional), validation, and the reusable
 * reorderable file list used by Merge and Images → PDF.
 */

import { friendlyError, status as setStatus } from './core.js';

/* ---------- reading ---------- */

export function readFileBytes(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsArrayBuffer(file);
  });
}

const PDF_TYPES = ['application/pdf'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];
const IMAGE_NAME_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

export function isPdfFile(file) {
  const name = (file.name || '').toLowerCase();
  return PDF_TYPES.includes(file.type) || name.endsWith('.pdf');
}

export function isImageFile(file) {
  if (IMAGE_TYPES.includes(file.type)) return true;
  return IMAGE_NAME_RE.test(file.name || '');
}

/** Reject empty selections and files with the wrong type before any work starts. */
export function validateFiles(files, kind) {
  if (!files || !files.length) throw new Error('No files selected.');
  for (const file of files) {
    if (!file.size) throw new Error(`"${file.name}" is empty.`);
    if (kind === 'pdf' && !isPdfFile(file)) {
      throw new Error(`"${file.name}" is not a PDF file.`);
    }
    if (kind === 'image' && !isImageFile(file)) {
      throw new Error(`"${file.name}" is not a supported image. Use JPG, PNG, WebP, GIF, BMP, or AVIF.`);
    }
  }
  return Array.from(files);
}

/**
 * Read a PDF and sanity-check its header. PDF spec allows junk before the
 * header within the first 1024 bytes, so search a prefix rather than offset 0.
 */
export async function readPdfBytes(file) {
  validateFiles([file], 'pdf');
  const bytes = await readFileBytes(file);
  const head = new Uint8Array(bytes, 0, Math.min(1024, bytes.byteLength));
  let found = false;
  const magic = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  outer: for (let i = 0; i <= head.length - magic.length; i++) {
    for (let j = 0; j < magic.length; j++) {
      if (head[i + j] !== magic[j]) continue outer;
    }
    found = true;
    break;
  }
  if (!found) throw new Error(`"${file.name}" doesn't appear to be a valid PDF document.`);
  return bytes;
}

/* ---------- drag & drop (optional enhancement) ---------- */

/**
 * Bind a panel's drop zone + file input to handler(fileList).
 * Drag-and-drop is never required — the label/file input always works.
 */
export function bindPicker(panel, kind, handler) {
  const zone = panel.querySelector('[data-drop]');
  const input = panel.querySelector('.file-input');
  if (!input) return;

  input.addEventListener('change', async () => {
    const files = Array.from(input.files || []); // copy: live FileList empties on value reset
    input.value = ''; // allow re-picking the same file later
    try {
      await handler(validateFiles(files, kind));
    } catch (err) {
      handlerError(panel, err);
    }
  });

  if (!zone) return;
  zone.addEventListener('click', (e) => { // a click beside the button also opens the picker
    if (!e.target.closest('label, input')) input.click();
  });
  let depth = 0;
  zone.addEventListener('dragenter', (e) => {
    e.preventDefault();
    depth++;
    zone.classList.add('dragover');
  });
  zone.addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0;
      zone.classList.remove('dragover');
    }
  });
  zone.addEventListener('dragover', (e) => e.preventDefault());
  zone.addEventListener('drop', async (e) => {
    e.preventDefault();
    depth = 0;
    zone.classList.remove('dragover');
    try {
      await handler(validateFiles(e.dataTransfer && e.dataTransfer.files, kind));
    } catch (err) {
      handlerError(panel, err);
    }
  });
}

function handlerError(panel, err) {
  setStatus(panel, friendlyError(err), 'error');
}

/* ---------- reorderable file list ---------- */

/**
 * Render a list of File objects with move/remove controls.
 * opts.thumbnail — show a preview image (image files only)
 * opts.onChange  — called after any list mutation
 */
export function createFileList(container, opts = {}) {
  let entries = []; // { file, url }

  function revokeAll() {
    for (const e of entries) if (e.url) URL.revokeObjectURL(e.url);
  }

  function render() {
    container.textContent = '';
    entries.forEach((entry, i) => {
      const li = document.createElement('li');

      if (opts.thumbnail && isImageFile(entry.file)) {
        const img = document.createElement('img');
        img.className = 'thumb';
        img.alt = '';
        img.src = entry.url;
        li.appendChild(img);
      }

      const name = document.createElement('span');
      name.className = 'fname';
      name.textContent = entry.file.name;
      name.title = entry.file.name;
      li.appendChild(name);

      const size = document.createElement('span');
      size.className = 'fsize';
      size.textContent = formatSize(entry.file.size);
      li.appendChild(size);

      li.appendChild(iconBtn('↑', `Move ${entry.file.name} up`, i === 0, () => move(i, -1)));
      li.appendChild(iconBtn('↓', `Move ${entry.file.name} down`, i === entries.length - 1, () => move(i, 1)));
      li.appendChild(iconBtn('✕', `Remove ${entry.file.name}`, false, () => removeAt(i)));

      container.appendChild(li);
    });
  }

  function iconBtn(glyph, label, disabled, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-btn';
    b.textContent = glyph;
    b.setAttribute('aria-label', label);
    b.title = label;
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  function move(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= entries.length) return;
    [entries[i], entries[j]] = [entries[j], entries[i]];
    render();
    opts.onChange && opts.onChange();
  }

  function removeAt(i) {
    if (entries[i].url) URL.revokeObjectURL(entries[i].url);
    entries.splice(i, 1);
    render();
    opts.onChange && opts.onChange();
  }

  function changed() {
    opts.onChange && opts.onChange();
  }

  return {
    add(files) {
      for (const file of files) {
        const entry = { file, url: null };
        if (opts.thumbnail && isImageFile(file)) {
          entry.url = URL.createObjectURL(file);
        }
        entries.push(entry);
      }
      render();
      changed();
    },
    getFiles() {
      return entries.map((e) => e.file);
    },
    count() {
      return entries.length;
    },
    clear() {
      revokeAll();
      entries = [];
      render();
      changed();
    }
  };
}

function formatSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / (1024 * 1024)).toFixed(1) + ' MB';
}
