/*
 * Thrash PDF — core.js
 * Shared UI helpers: status, progress, downloads, error wording,
 * and running PDF operations in a Web Worker (with inline fallback).
 */

const panelOf = (el) => el.closest('.tool');

/* ---------- status / progress ---------- */

export function status(panel, msg, type = '') {
  const el = panel.querySelector('[data-status]');
  if (!el) return;
  el.textContent = msg || '';
  el.classList.toggle('error', type === 'error');
  el.classList.toggle('ok', type === 'ok');
}

/**
 * progress(panel, number)       → determinate 0–100
 * progress(panel, 'indeterminate') → animated bar
 * progress(panel, null)         → hide
 */
export function progress(panel, value) {
  const wrap = panel.querySelector('[data-progress]');
  if (!wrap) return;
  if (value === null || value === undefined) {
    wrap.hidden = true;
    wrap.classList.remove('indeterminate');
    wrap.querySelector('.bar').style.width = '0%';
    return;
  }
  wrap.hidden = false;
  if (value === 'indeterminate') {
    wrap.classList.add('indeterminate');
    wrap.querySelector('.bar').style.width = '';
  } else {
    wrap.classList.remove('indeterminate');
    wrap.querySelector('.bar').style.width = Math.max(0, Math.min(100, value)) + '%';
  }
}

/* ---------- downloads ---------- */

const resultUrls = new WeakMap();

/**
 * Show the download box for a result blob and revoke any previous result URL.
 * Returns the object URL.
 */
export function download(panel, blob, filename, infoText = '') {
  clearResult(panel);
  const url = URL.createObjectURL(blob);
  resultUrls.set(panel, url);
  const box = panel.querySelector('[data-result]');
  const link = panel.querySelector('[data-download]');
  const info = panel.querySelector('[data-result-info]');
  link.href = url;
  link.download = filename;
  if (info) info.textContent = infoText;
  box.hidden = false;
  return url;
}

export function clearResult(panel) {
  const prev = resultUrls.get(panel);
  if (prev) {
    URL.revokeObjectURL(prev);
    resultUrls.delete(panel);
  }
  const box = panel.querySelector('[data-result]');
  if (box) box.hidden = true;
}

/** Release a result URL early (called when a panel is reset). */
export function releaseResult(panel) {
  clearResult(panel);
}

/** Return a unique file name, appending -2, -3, … when a name is already used. */
export function uniqueName(name, used) {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  let candidate = `${stem}-${n}${ext}`;
  while (used.has(candidate)) {
    n += 1;
    candidate = `${stem}-${n}${ext}`;
  }
  used.add(candidate);
  return candidate;
}

/* ---------- formatting ---------- */

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

export function nowStamp() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/* ---------- errors ---------- */

/** Convert technical failures into messages ordinary users can read. */
export function friendlyError(err) {
  const msg = String((err && err.message) || err || 'Unknown error');
  if (/password-protected|encrypted/i.test(msg)) return 'This PDF is password-protected. Remove the password before using it.';
  // Validation messages are already user-facing — pass them through unchanged.
  if (/Invalid page range|out of bounds|backwards|at least one page|at least two|no pages left|not a supported image|Unsupported image|Enter a valid|Enter some|Choose a|can only use Latin/i.test(msg)) return msg;
  if (/valid PDF|not a pdf|structure|parse|header/i.test(msg)) return "This file doesn't appear to be a valid PDF document.";
  if (/memory|allocation|RangeError/i.test(msg)) return 'Ran out of browser memory. Try a smaller document or fewer pages.';
  if (/worker/i.test(msg)) return 'Processing failed to start. Reload the page and try again.';
  if (/Failed to load/i.test(msg)) return 'A required library failed to load. Check your connection once, then reload.';
  if (msg.length > 220) return 'Unexpected error while processing the file.';
  return msg;
}

/* ---------- worker-backed operations ---------- */

let worker = null;
let seq = 0;
const pending = new Map();

function ensureWorker() {
  if (worker) return worker;
  try {
    worker = new Worker('js/worker.js');
    worker.onmessage = (e) => {
      const { id, ok, result, error } = e.data || {};
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      ok ? entry.resolve(result) : entry.reject(new Error(error || 'Operation failed.'));
    };
    worker.onerror = (e) => {
      const err = new Error('Worker failed: ' + (e.message || 'unknown'));
      for (const [, entry] of pending) entry.reject(err);
      pending.clear();
      worker.terminate();
      worker = null;
    };
  } catch {
    worker = null;
  }
  return worker;
}

/**
 * Run a ThrashOps operation off the main thread when possible.
 * Arguments are structured-cloned to the worker; results come back as bytes.
 */
export function runOp(op, ...args) {
  const w = ensureWorker();
  if (w && typeof window.ThrashOps === 'object' && window.ThrashOps[op]) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        w.postMessage({ id, op, args });
      } catch (err) {
        pending.delete(id);
        reject(err);
      }
    });
  }
  // Fallback: run inline (also covers worker creation failures)
  if (typeof window.ThrashOps === 'object' && window.ThrashOps[op]) {
    return Promise.resolve().then(async () => {
      if (window.ThrashLibs && typeof window.ThrashLibs.loadPdfLib === 'function') {
        await window.ThrashLibs.loadPdfLib();
      }
      return window.ThrashOps[op](...args);
    });
  }
  return Promise.reject(new Error('Operation unavailable.'));
}

/* ---------- page-range scope toggle ("All pages" / "Selected pages") ---------- */

/** Wires a scope <select> to its range <input>: disables input unless scope=range. */
export function bindScope(select, input) {
  const sync = () => { input.disabled = select.value !== 'range'; };
  select.addEventListener('change', () => {
    sync();
    if (!input.disabled) input.focus();
  });
  sync();
  return sync;
}

/** Read the page spec from a scope select + range input. Returns 'all' or the text. */
export function pageSpec(select, input) {
  return select.value === 'all' ? 'all' : input.value;
}

/* ---------- remembered settings ---------- */

const STORE_PREFIX = 'thrash-pdf:';

/**
 * Persist simple option controls in localStorage and restore them on load.
 * Text inputs and file inputs are never stored. Storage failures are ignored.
 */
export function rememberOptions(panel, key) {
  const selector = 'select[id], input[type="radio"][name], input[type="checkbox"][id], input[type="number"][id], input[type="range"][id]';
  const controls = () => [...panel.querySelectorAll(selector)];
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE_PREFIX + key) || '{}') || {}; } catch { saved = {}; }

  controls().forEach((el) => {
    if (el.type === 'radio') {
      const v = saved['radio:' + el.name];
      if (v !== undefined && el.value === v) el.checked = true;
    } else if (el.type === 'checkbox') {
      if (saved['check:' + el.id] !== undefined) el.checked = !!saved['check:' + el.id];
    } else if (saved[el.id] !== undefined) {
      if (el.tagName === 'SELECT') {
        if ([...el.options].some((o) => o.value === saved[el.id])) el.value = saved[el.id];
      } else {
        el.value = saved[el.id];
      }
    }
  });

  const save = () => {
    const data = {};
    controls().forEach((el) => {
      if (el.type === 'radio') {
        if (el.checked) data['radio:' + el.name] = el.value;
      } else if (el.type === 'checkbox') {
        data['check:' + el.id] = el.checked;
      } else {
        data[el.id] = el.value;
      }
    });
    try { localStorage.setItem(STORE_PREFIX + key, JSON.stringify(data)); } catch { /* storage blocked */ }
  };
  controls().forEach((el) => {
    el.addEventListener('change', save);
    el.addEventListener('input', save);
  });
}

/** Ctrl/Cmd+Enter runs the primary action of the visible tool. */
export function bindShortcut() {
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return;
    const target = e.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      if (!(target.tagName === 'INPUT' && target.type === 'file')) return;
    }
    const panel = [...document.querySelectorAll('.tool')].find((p) => !p.hidden);
    if (!panel) return;
    const btn = panel.querySelector('.actions .btn.primary');
    if (!btn || btn.disabled) return;
    e.preventDefault();
    btn.click();
  });
}

/* ---------- PDF.js (rendering) ---------- */

/**
 * Open a document with the bundled PDF.js. Passes a copy of the bytes
 * because PDF.js may detach the buffer when handing it to its worker.
 * Caller should `destroy()` the document when done.
 */
export async function openPdfJs(bytes) {
  const pdfjs = await window.ThrashLibs.loadPdfJs();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes).slice(0) });
  return task.promise;
}

/** Render one PDF.js page to a canvas at the given viewport scale. */
export async function renderPageToCanvas(page, scale) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}
