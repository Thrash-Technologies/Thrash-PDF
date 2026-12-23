/* Thrash PDF — feature: Compress PDF (single or batch) */
import {
  status, progress, download, formatBytes, nowStamp,
  runOp, friendlyError, openPdfJs, renderPageToCanvas, rememberOptions, uniqueName
} from '../core.js';
import { bindPicker, createFileList, readPdfBytes } from '../file-handler.js';

const LEVELS = {
  medium: { scale: 1.5, quality: 0.7 },
  high: { scale: 1.0, quality: 0.5 }
};

export async function init(panel) {
  const meta = panel.querySelector('[data-file-meta]');
  rememberOptions(panel, 'pdf-compress');

  const list = createFileList(panel.querySelector('[data-file-list]'), {
    onChange: () => {
      const n = list.count();
      meta.textContent = n ? `${n} file(s) selected` : '';
      if (n) status(panel, `${n} file(s) selected.`, 'ok');
      else status(panel, '');
    }
  });

  bindPicker(panel, 'pdf', (files) => {
    list.add(files);
  });

  function level() {
    return panel.querySelector('input[name="compress-level"]:checked').value;
  }

  /** Level "medium"/"high": re-render each page to JPEG, rebuild as image PDF. */
  async function renderCompressed(bytes, file, cfg, onFrac) {
    const doc = await openPdfJs(bytes);
    try {
      const items = [];
      for (let i = 1; i <= doc.numPages; i++) {
        status(panel, `${file.name}: rendering page ${i} of ${doc.numPages}…`);
        onFrac && onFrac((i - 1) / doc.numPages);
        const page = await doc.getPage(i);
        const canvas = await renderPageToCanvas(page, cfg.scale);
        const blob = await new Promise((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode page image.'))), 'image/jpeg', cfg.quality));
        // Keep the page's real size in points; the canvas is larger at scale > 1.
        const size = page.getViewport({ scale: 1 });
        items.push({
          bytes: new Uint8Array(await blob.arrayBuffer()),
          width: size.width,
          height: size.height,
          mime: 'image/jpeg'
        });
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
      onFrac && onFrac(0.95);
      status(panel, `${file.name}: rebuilding document…`);
      const result = await runOp('imagesToPdf', items, { size: 'fit', orientation: 'auto' });
      items.length = 0;
      return new Blob([result], { type: 'application/pdf' });
    } finally {
      doc.destroy();
    }
  }

  async function compressFile(file, chosen, onFrac) {
    const bytes = await readPdfBytes(file);
    let blob;
    if (chosen === 'low') {
      status(panel, `${file.name}: re-saving with structural optimization…`);
      onFrac && onFrac(0.3);
      const result = await runOp('reSave', bytes);
      onFrac && onFrac(0.95);
      blob = new Blob([result], { type: 'application/pdf' });
    } else {
      blob = await renderCompressed(bytes, file, LEVELS[chosen], onFrac);
    }
    return { blob, originalSize: file.size };
  }

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    const files = list.getFiles();
    if (!files.length) {
      status(panel, 'Choose a PDF file first.', 'error');
      return;
    }
    const chosen = level();

    if (files.length === 1) {
      const file = files[0];
      try {
        progress(panel, 0);
        const { blob, originalSize } = await compressFile(file, chosen, (frac) => progress(panel, frac * 100));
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
            (chosen === 'low' ? '.' : ' — try Low compression, which keeps the original page structure.'), 'error');
        }
      } catch (err) {
        status(panel, friendlyError(err), 'error');
      } finally {
        progress(panel, null);
      }
      return;
    }

    const results = [];
    const failed = [];
    let totalIn = 0;
    let totalOut = 0;
    try {
      progress(panel, 0);
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        status(panel, `Compressing ${file.name} (${i + 1} of ${files.length})…`);
        try {
          const { blob, originalSize } = await compressFile(file, chosen, (frac) =>
            progress(panel, ((i + frac) / files.length) * 95));
          totalIn += originalSize;
          results.push({
            name: `${file.name.replace(/\.pdf$/i, '') || 'document'}_compressed.pdf`,
            blob
          });
        } catch (err) {
          failed.push(`${file.name}: ${friendlyError(err)}`);
        }
      }
      if (!results.length) throw new Error(failed[0] || 'No files were compressed.');

      status(panel, 'Packing ZIP…');
      progress(panel, 97);
      const JSZip = await window.ThrashLibs.loadJSZip();
      const zip = new JSZip();
      const used = new Set();
      for (const r of results) {
        zip.file(uniqueName(r.name, used), r.blob);
        totalOut += r.blob.size;
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      download(panel, zipBlob, `compressed-${nowStamp()}.zip`,
        `${results.length} PDF(s) in ZIP, ${formatBytes(totalIn)} → ${formatBytes(totalOut)}`);
      if (failed.length) {
        status(panel, `Compressed ${results.length} file(s); ${failed.length} failed (${failed[0]}).`, 'error');
      } else {
        status(panel, `Compressed ${results.length} file(s) into ZIP. Original files are unchanged.`, 'ok');
      }
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
