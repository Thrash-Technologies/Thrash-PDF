/* Thrash PDF — feature: Images → PDF (contact-sheet builder) */
import { status, progress, download, formatBytes, nowStamp, friendlyError, rememberOptions } from '../core.js';
import { isImageFile } from '../file-handler.js';

const PAPER_MM = {
  a4: [210, 297],
  f4: [215, 330],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
  a3: [297, 420],
  a5: [148, 210],
};
const MAX_PREVIEW_PAGES = 24;
const MAX_CELL_PIXELS = 24000000; // 24 MP cap per raster cell
const MM_TO_PT = 72 / 25.4;
const JPEG_QUALITY = 0.9;

function rotatedDims(img) {
  return img.rotation % 180 === 0 ? [img.width, img.height] : [img.height, img.width];
}

function exportName(raw) {
  let name = String(raw || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^\.+/, '');
  if (!name) name = `images-${nowStamp()}`;
  if (!/\.pdf$/i.test(name)) name += '.pdf';
  return name;
}

/** Draw one image rotated into a clipped cell rect on a 2D canvas. */
function drawImageInCell(ctx, img, cell, fit, capNatural) {
  const iw = img.width;
  const ih = img.height;
  const rot = img.rotation;
  const rw = rot % 180 === 0 ? iw : ih;
  const rh = rot % 180 === 0 ? ih : iw;
  let scale = fit === 'cover'
    ? Math.max(cell.w / rw, cell.h / rh)
    : Math.min(cell.w / rw, cell.h / rh);
  if (capNatural) scale = Math.min(scale, 1); // never upscale beyond the image's own resolution
  ctx.save();
  ctx.beginPath();
  ctx.rect(cell.x, cell.y, cell.w, cell.h);
  ctx.clip();
  ctx.translate(cell.x + cell.w / 2, cell.y + cell.h / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img.el, (-iw * scale) / 2, (-ih * scale) / 2, iw * scale, ih * scale);
  ctx.restore();
}

function orientPairs(base, pref) {
  const shortSide = Math.min(base[0], base[1]);
  const longSide = Math.max(base[0], base[1]);
  const portrait = [shortSide, longSide];
  const landscape = [longSide, shortSide];
  if (pref === 'portrait') return [portrait];
  if (pref === 'landscape') return [landscape];
  return [portrait, landscape];
}

function cellsFor(pageW, pageH, cols, rows, margin, gap) {
  const cellW = (pageW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (pageH - margin * 2 - gap * (rows - 1)) / rows;
  if (!(cellW > 0.5) || !(cellH > 0.5)) return null;
  return { cellW, cellH };
}

/** Pick the grid and orientation with the best fit for the images' aspect ratios. */
function computeLayout(settings, images) {
  const margin = settings.margin;
  const gap = settings.gap;
  if (settings.paper === 'fit') return { fit: true, margin, gap };

  const base = PAPER_MM[settings.paper];
  const per = settings.perSheet;
  const sample = images.slice(0, 12);

  const avgScore = (cellW, cellH) => {
    if (!sample.length) return 1;
    let total = 0;
    for (const img of sample) {
      const [rw, rh] = rotatedDims(img);
      if (settings.fit === 'contain') {
        const s = Math.min(cellW / rw, cellH / rh);
        total += (s * rw * s * rh) / (cellW * cellH);
      } else {
        const s = Math.max(cellW / rw, cellH / rh);
        total += (cellW * cellH) / (s * rw * s * rh);
      }
    }
    return total / sample.length;
  };

  let best = null;
  if (settings.layout === 'fixed') {
    const cols = settings.cols;
    const rows = settings.rows;
    if (cols * rows < per) {
      throw new Error(`The fixed grid ${cols} × ${rows} holds fewer than ${per} images per sheet.`);
    }
    for (const [pageW, pageH] of orientPairs(base, settings.orientation)) {
      const cell = cellsFor(pageW, pageH, cols, rows, margin, gap);
      if (!cell) continue;
      const score = avgScore(cell.cellW, cell.cellH);
      if (!best || score > best.score) best = { cols, rows, pageW, pageH, cell, score };
    }
  } else {
    for (const [pageW, pageH] of orientPairs(base, settings.orientation)) {
      for (let cols = 1; cols <= per; cols++) {
        const rows = Math.ceil(per / cols);
        if (cols * rows < per) continue;
        const cell = cellsFor(pageW, pageH, cols, rows, margin, gap);
        if (!cell) continue;
        const waste = (cols * rows - per) / (cols * rows);
        const score = avgScore(cell.cellW, cell.cellH) - waste * 0.05;
        if (!best || score > best.score) best = { cols, rows, pageW, pageH, cell, score };
      }
    }
  }
  if (!best) {
    throw new Error('Margin and gap leave no room for images on this paper. Reduce them or choose a larger paper.');
  }
  return {
    fit: false,
    cols: best.cols,
    rows: best.rows,
    pageW: best.pageW,
    pageH: best.pageH,
    cellW: best.cell.cellW,
    cellH: best.cell.cellH,
    margin,
    gap,
  };
}

/** Turn images into sheets of placed cells (all sizes in mm). */
function buildPages(settings, images, layout) {
  const pages = [];
  if (layout.fit) {
    const m = settings.margin;
    for (const img of images) {
      const [rw, rh] = rotatedDims(img);
      const s = 297 / Math.max(rw, rh);
      const pageW = rw * s;
      const pageH = rh * s;
      const w = pageW - 2 * m;
      const h = pageH - 2 * m;
      if (w <= 1 || h <= 1) throw new Error('Margin is too large for this image. Reduce the margin.');
      pages.push({ pageW, pageH, cells: [{ img, x: m, y: m, w, h }] });
    }
    return pages;
  }

  const per = settings.perSheet;
  for (let start = 0; start < images.length; start += per) {
    const chunk = images.slice(start, start + per);
    const cells = chunk.map((img, k) => ({
      img,
      x: layout.margin + (k % layout.cols) * (layout.cellW + layout.gap),
      y: layout.margin + Math.floor(k / layout.cols) * (layout.cellH + layout.gap),
      w: layout.cellW,
      h: layout.cellH,
    }));
    pages.push({ pageW: layout.pageW, pageH: layout.pageH, cells });
  }
  return pages;
}

async function rasterizeCell(cell, settings) {
  const pxPerMm = settings.dpi / 25.4;
  let cw = Math.max(1, Math.round(cell.w * pxPerMm));
  let ch = Math.max(1, Math.round(cell.h * pxPerMm));
  const area = cw * ch;
  if (area > MAX_CELL_PIXELS) {
    const k = Math.sqrt(MAX_CELL_PIXELS / area);
    cw = Math.max(1, Math.round(cw * k));
    ch = Math.max(1, Math.round(ch * k));
  }
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  drawImageInCell(ctx, cell.img, { x: 0, y: 0, w: cw, h: ch }, settings.fit, true);
  const blob = await new Promise((resolve, reject) => canvas.toBlob(
    (b) => (b ? resolve(b) : reject(new Error('Could not encode page image.'))),
    'image/jpeg',
    JPEG_QUALITY
  ));
  canvas.width = canvas.height = 0; // release backing store
  return new Uint8Array(await blob.arrayBuffer());
}

export async function init(panel) {
  const listEl = panel.querySelector('[data-image-list]');
  const summaryEl = panel.querySelector('[data-image-summary]');
  const previewEl = panel.querySelector('[data-preview-pages]');
  const moreEl = panel.querySelector('[data-preview-more]');
  const runBtn = panel.querySelector('[data-action="run"]');
  const clearBtn = panel.querySelector('[data-action="clear"]');
  const input = panel.querySelector('.file-input');

  const paperSel = panel.querySelector('#img-paper');
  const orientationSel = panel.querySelector('#img-orientation');
  const layoutSel = panel.querySelector('#img-layout');
  const colsInput = panel.querySelector('#img-cols');
  const rowsInput = panel.querySelector('#img-rows');
  const perInput = panel.querySelector('#img-per-sheet');
  const fitSel = panel.querySelector('#img-fit');
  const marginInput = panel.querySelector('#img-margin');
  const gapInput = panel.querySelector('#img-gap');
  const qualitySel = panel.querySelector('#img-quality');
  const filenameInput = panel.querySelector('#img-filename');
  const fixedField = panel.querySelector('[data-fixed-layout]');
  const perLabel = panel.querySelector('[data-per-value]');
  const marginLabel = panel.querySelector('[data-margin-value]');
  const gapLabel = panel.querySelector('[data-gap-value]');

  rememberOptions(panel, 'pdf-images');

  let images = [];
  let nextId = 0;
  let dragFrom = null;
  let clearTimer = null;
  let previewPages = [];
  let exporting = false;

  function readSettings() {
    const int = (el, min, max, fallback) => {
      const v = parseInt(el.value, 10);
      return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
    };
    return {
      paper: paperSel.value,
      orientation: orientationSel.value,
      layout: layoutSel.value === 'fixed' ? 'fixed' : 'auto',
      cols: int(colsInput, 1, 20, 2),
      rows: int(rowsInput, 1, 20, 2),
      perSheet: int(perInput, 1, 30, 4),
      fit: fitSel.value === 'cover' ? 'cover' : 'contain',
      margin: int(marginInput, 0, 50, 10),
      gap: int(gapInput, 0, 40, 5),
      dpi: int(qualitySel, 120, 300, 200),
      filename: filenameInput.value,
    };
  }

  function syncSettingUi(settings) {
    perLabel.textContent = perInput.value;
    marginLabel.textContent = marginInput.value;
    gapLabel.textContent = gapInput.value;
    const fitPage = settings.paper === 'fit';
    fixedField.hidden = fitPage || settings.layout !== 'fixed';
    perInput.disabled = fitPage;
    panel.querySelectorAll('[data-per], [data-per-preset]').forEach((b) => { b.disabled = fitPage; });
    layoutSel.disabled = fitPage;
    colsInput.disabled = fitPage;
    rowsInput.disabled = fitPage;
  }

  function renderList() {
    listEl.textContent = '';
    images.forEach((img, i) => {
      const li = document.createElement('li');
      li.draggable = true;

      const thumb = document.createElement('img');
      thumb.className = 'thumb';
      thumb.src = img.url;
      thumb.alt = '';
      li.appendChild(thumb);

      const order = document.createElement('span');
      order.className = 'order';
      order.textContent = String(i + 1);
      li.appendChild(order);

      const name = document.createElement('span');
      name.className = 'fname';
      name.textContent = img.name;
      name.title = img.name;
      li.appendChild(name);

      const dims = document.createElement('span');
      dims.className = 'fsize';
      const [rw, rh] = rotatedDims(img);
      dims.textContent = `${rw} × ${rh} px`;
      li.appendChild(dims);

      const rotateBtn = document.createElement('button');
      rotateBtn.type = 'button';
      rotateBtn.className = 'icon-btn';
      rotateBtn.textContent = '↻';
      rotateBtn.title = `Rotate ${img.name} 90°`;
      rotateBtn.setAttribute('aria-label', `Rotate ${img.name} 90 degrees`);
      rotateBtn.addEventListener('click', () => {
        img.rotation = (img.rotation + 90) % 360;
        renderList();
        refreshPreview();
      });
      li.appendChild(rotateBtn);

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'icon-btn';
      upBtn.textContent = '↑';
      upBtn.title = `Move ${img.name} up`;
      upBtn.setAttribute('aria-label', `Move ${img.name} up`);
      upBtn.disabled = i === 0;
      upBtn.addEventListener('click', () => moveImage(i, -1));
      li.appendChild(upBtn);

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'icon-btn';
      downBtn.textContent = '↓';
      downBtn.title = `Move ${img.name} down`;
      downBtn.setAttribute('aria-label', `Move ${img.name} down`);
      downBtn.disabled = i === images.length - 1;
      downBtn.addEventListener('click', () => moveImage(i, 1));
      li.appendChild(downBtn);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'icon-btn';
      removeBtn.textContent = '✕';
      removeBtn.title = `Remove ${img.name}`;
      removeBtn.setAttribute('aria-label', `Remove ${img.name}`);
      removeBtn.addEventListener('click', () => removeImage(i));
      li.appendChild(removeBtn);

      li.addEventListener('dragstart', (e) => {
        dragFrom = i;
        li.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', String(i)); } catch { /* ignore */ }
        }
      });
      li.addEventListener('dragend', () => {
        dragFrom = null;
        li.classList.remove('dragging');
      });
      li.addEventListener('dragover', (e) => e.preventDefault());
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (dragFrom == null || dragFrom === i) return;
        const [moved] = images.splice(dragFrom, 1);
        images.splice(i, 0, moved);
        dragFrom = null;
        renderList();
        refreshPreview();
      });

      listEl.appendChild(li);
    });
    summaryEl.textContent = images.length ? `${images.length} image(s)` : 'No images yet.';
  }

  function moveImage(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= images.length) return;
    [images[i], images[j]] = [images[j], images[i]];
    renderList();
    refreshPreview();
  }

  function removeImage(i) {
    const [img] = images.splice(i, 1);
    if (img) URL.revokeObjectURL(img.url);
    renderList();
    refreshPreview();
  }

  async function loadImageFor(file) {
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.decoding = 'async';
    try {
      await new Promise((resolve, reject) => {
        el.onload = resolve;
        el.onerror = () => reject(new Error(`Could not read image "${file.name}".`));
        el.src = url;
      });
      if (!el.naturalWidth || !el.naturalHeight) throw new Error(`Could not read image "${file.name}".`);
      return { url, el, width: el.naturalWidth, height: el.naturalHeight };
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let added = 0;
    const skipped = [];
    for (const file of files) {
      if (!file.size || !isImageFile(file)) {
        skipped.push(file.name);
        continue;
      }
      try {
        status(panel, `Reading ${file.name}…`);
        const loaded = await loadImageFor(file);
        images.push({ id: ++nextId, name: file.name, rotation: 0, ...loaded });
        added++;
      } catch {
        skipped.push(file.name);
      }
    }
    renderList();
    refreshPreview();
    if (skipped.length) {
      status(panel, `Added ${added} image(s); skipped ${skipped.length} (${skipped[0]}).`, added ? 'ok' : 'error');
    } else if (added) {
      status(panel, `${added} image(s) added.`, 'ok');
    }
  }

  function renderPreview(settings, pages) {
    previewEl.textContent = '';
    const shown = pages.slice(0, MAX_PREVIEW_PAGES);
    shown.forEach((page, index) => {
      const figure = document.createElement('figure');
      figure.className = 'sheet-page';
      const canvas = document.createElement('canvas');
      const pxPerMm = 250 / page.pageW;
      canvas.width = Math.max(1, Math.round(page.pageW * pxPerMm));
      canvas.height = Math.max(1, Math.round(page.pageH * pxPerMm));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const cell of page.cells) {
        drawImageInCell(ctx, cell.img, {
          x: cell.x * pxPerMm,
          y: cell.y * pxPerMm,
          w: cell.w * pxPerMm,
          h: cell.h * pxPerMm,
        }, settings.fit, false);
      }
      const caption = document.createElement('figcaption');
      caption.className = 'sheet-caption';
      caption.textContent = `Page ${index + 1} · ${page.cells.length} image${page.cells.length === 1 ? '' : 's'}`;
      figure.append(canvas, caption);
      previewEl.appendChild(figure);
    });
    const remaining = pages.length - shown.length;
    moreEl.hidden = remaining <= 0;
    moreEl.textContent = remaining > 0 ? `+${remaining} more page(s) (all still included in the PDF)` : '';
  }

  function refreshPreview() {
    const settings = readSettings();
    syncSettingUi(settings);
    previewPages = [];
    previewEl.textContent = '';
    moreEl.hidden = true;
    if (!images.length) {
      summaryEl.textContent = 'No images yet.';
      runBtn.disabled = true;
      status(panel, '');
      return;
    }
    try {
      const layout = computeLayout(settings, images);
      previewPages = buildPages(settings, images, layout);
      summaryEl.textContent = `${images.length} images → ${previewPages.length} pages`;
      runBtn.disabled = exporting;
      if (!exporting) status(panel, '');
      renderPreview(settings, previewPages);
    } catch (err) {
      summaryEl.textContent = friendlyError(err);
      runBtn.disabled = true;
      status(panel, friendlyError(err), 'error');
    }
  }

  function setPer(value) {
    const v = Math.min(30, Math.max(1, value));
    perInput.value = String(v);
    refreshPreview();
  }

  // ---- picker, drop and paste ----
  input.addEventListener('change', () => {
    const files = Array.from(input.files || []);
    input.value = '';
    addFiles(files);
  });

  panel.querySelector('[data-drop]').addEventListener('click', (e) => {
    if (!e.target.closest('label, input')) input.click();
  });

  panel.addEventListener('dragenter', (e) => {
    e.preventDefault();
    panel.classList.add('dragging-files');
  });
  panel.addEventListener('dragover', (e) => e.preventDefault());
  panel.addEventListener('dragleave', (e) => {
    if (!panel.contains(e.relatedTarget)) panel.classList.remove('dragging-files');
  });
  panel.addEventListener('drop', (e) => {
    e.preventDefault();
    panel.classList.remove('dragging-files');
    const dt = e.dataTransfer;
    if (dt && dt.files && dt.files.length) addFiles(dt.files);
  });

  document.addEventListener('paste', (e) => {
    if (panel.hidden) return;
    const data = e.clipboardData;
    if (!data) return;
    const files = [];
    for (const item of data.items || []) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  });

  // ---- list tools ----
  panel.querySelector('[data-action="sort"]').addEventListener('click', () => {
    images.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    renderList();
    refreshPreview();
  });
  panel.querySelector('[data-action="reverse"]').addEventListener('click', () => {
    images.reverse();
    renderList();
    refreshPreview();
  });
  clearBtn.addEventListener('click', () => {
    if (!images.length) return;
    if (!clearTimer) {
      clearBtn.textContent = 'Click again to clear all';
      clearTimer = setTimeout(() => {
        clearTimer = null;
        clearBtn.textContent = 'Clear all';
      }, 3000);
      return;
    }
    clearTimeout(clearTimer);
    clearTimer = null;
    clearBtn.textContent = 'Clear all';
    images.forEach((img) => URL.revokeObjectURL(img.url));
    images = [];
    renderList();
    refreshPreview();
  });

  // ---- settings ----
  [paperSel, orientationSel, layoutSel, colsInput, rowsInput, fitSel, qualitySel].forEach((el) => {
    el.addEventListener('change', refreshPreview);
  });
  [marginInput, gapInput, perInput].forEach((el) => {
    el.addEventListener('input', refreshPreview);
    el.addEventListener('change', refreshPreview);
  });
  panel.querySelectorAll('[data-per]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = parseInt(perInput.value, 10) || 4;
      setPer(cur + (btn.dataset.per === 'inc' ? 1 : -1));
    });
  });
  panel.querySelectorAll('[data-per-preset]').forEach((btn) => {
    btn.addEventListener('click', () => setPer(parseInt(btn.dataset.perPreset, 10) || 4));
  });

  // ---- export ----
  runBtn.addEventListener('click', async () => {
    if (exporting) return;
    if (!images.length) {
      status(panel, 'Add at least one image first.', 'error');
      return;
    }
    const settings = readSettings();
    let pages;
    try {
      const layout = computeLayout(settings, images);
      pages = buildPages(settings, images, layout);
    } catch (err) {
      status(panel, friendlyError(err), 'error');
      return;
    }

    const totalImages = pages.reduce((sum, p) => sum + p.cells.length, 0);
    let done = 0;
    exporting = true;
    runBtn.disabled = true;
    try {
      status(panel, 'Loading PDF library…');
      progress(panel, 0);
      const PDFLib = await window.ThrashLibs.loadPdfLib();
      const doc = await PDFLib.PDFDocument.create();

      for (const page of pages) {
        const pageObj = doc.addPage([page.pageW * MM_TO_PT, page.pageH * MM_TO_PT]);
        for (const cell of page.cells) {
          status(panel, `Processing image ${done + 1} of ${totalImages}: ${cell.img.name}`);
          progress(panel, (done / totalImages) * 95);
          const jpeg = await rasterizeCell(cell, settings);
          const embedded = await doc.embedJpg(jpeg);
          pageObj.drawImage(embedded, {
            x: cell.x * MM_TO_PT,
            y: (page.pageH - cell.y - cell.h) * MM_TO_PT,
            width: cell.w * MM_TO_PT,
            height: cell.h * MM_TO_PT,
          });
          done++;
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }

      status(panel, 'Saving PDF…');
      progress(panel, 97);
      const bytes = await doc.save();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const name = exportName(settings.filename);
      download(panel, blob, name, `${images.length} image(s) → ${pages.length} page(s), ${formatBytes(blob.size)}`);
      status(panel, 'Done. Original images are unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      exporting = false;
      progress(panel, null);
      if (images.length) runBtn.disabled = false;
    }
  });

  refreshPreview();
}
