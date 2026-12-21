/* Thrash PDF — feature: Compress PDF */
import {
  status, progress, download, formatBytes, nowStamp,
  runOp, friendlyError, openPdfJs, renderPageToCanvas, rememberOptions
} from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

const LEVELS = {
  medium: { scale: 1.5, quality: 0.7 },
  high: { scale: 1.0, quality: 0.5 }
};

export async function init(panel) {
  let bytes = null;
  let fileName = 'document.pdf';
  let originalSize = 0;
  let pageCount = 0;

  const meta = panel.querySelector('[data-file-meta]');
  rememberOptions(panel, 'pdf-compress');

  bindPicker(panel, 'pdf', async (files) => {
    const file = files[0];
    status(panel, 'Reading document…');
    try {
      bytes = await readPdfBytes(file);
      fileName = file.name;
      originalSize = file.size;
      pageCount = await runOp('getPageCount', bytes);
      meta.textContent = `${fileName} — ${pageCount} page(s), ${formatBytes(originalSize)}`;
      status(panel, 'Ready.', 'ok');
    } catch (err) {
      bytes = null;
      meta.textContent = '';
      status(panel, friendlyError(err), 'error');
    }
  });

  function level() {
    return panel.querySelector('input[name="compress-level"]:checked').value;
  }

  /** Level "medium"/"high": re-render each page to JPEG, rebuild as image PDF. */
  async function renderCompressed(cfg) {
    const doc = await openPdfJs(bytes);
    try {
      const items = [];
      for (let i = 1; i <= doc.numPages; i++) {
        status(panel, `Rendering page ${i} of ${doc.numPages}…`);
        progress(panel, ((i - 1) / doc.numPages) * 100);
        const page = await doc.getPage(i);
        const canvas = await renderPageToCanvas(page, cfg.scale);
        const blob = await new Promise((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode page image.'))), 'image/jpeg', cfg.quality));
        items.push({
          bytes: new Uint8Array(await blob.arrayBuffer()),
          width: canvas.width,
          height: canvas.height,
          mime: 'image/jpeg'
        });
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
      progress(panel, 90);
      status(panel, 'Rebuilding document…');
      const result = await runOp('imagesToPdf', items, { size: 'fit', orientation: 'auto' });
      items.length = 0;
      return new Blob([result], { type: 'application/pdf' });
    } finally {
      doc.destroy();
    }
  }

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    if (!bytes) {
      status(panel, 'Choose a PDF file first.', 'error');
      return;
    }
    const chosen = level();
    try {
      let blob;
      if (chosen === 'low') {
        status(panel, 'Re-saving with structural optimization…');
        progress(panel, 'indeterminate');
        const result = await runOp('reSave', bytes);
        blob = new Blob([result], { type: 'application/pdf' });
      } else {
        progress(panel, 0);
        blob = await renderCompressed(LEVELS[chosen]);
      }

      const smaller = blob.size < originalSize;
      const delta = originalSize - blob.size;
      const pct = originalSize ? Math.round((delta / originalSize) * 100) : 0;
      const info = `${formatBytes(originalSize)} → ${formatBytes(blob.size)}`;

      download(panel, blob, `compressed-${nowStamp()}.pdf`, info);

      if (smaller) {
        status(panel, `Compressed: ${info} (${pct}% smaller).`, 'ok');
      } else {
        status(panel,
          `No reduction achieved: the result (${formatBytes(blob.size)}) is not smaller than the original ` +
          `(${formatBytes(originalSize)}). This document was likely already optimized` +
          (chosen === 'low' ? '.' : ' — try Low compression, which keeps the original page structure.'),
          'error');
      }
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
