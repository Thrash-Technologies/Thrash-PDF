/* Thrash PDF — feature: PDF → Images */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, openPdfJs, renderPageToCanvas, bindScope, pageSpec, rememberOptions } from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  let bytes = null;
  let fileName = 'document.pdf';
  let pageCount = 0;

  const meta = panel.querySelector('[data-file-meta]');
  const format = panel.querySelector('#pti-format');
  const scale = panel.querySelector('#pti-scale');
  const quality = panel.querySelector('#pti-quality');
  const qualityField = panel.querySelector('[data-quality-field]');
  const qualityValue = panel.querySelector('[data-quality-value]');
  const scope = panel.querySelector('#pti-scope');
  const rangeInput = panel.querySelector('#pti-pages');
  rememberOptions(panel, 'pdf-to-images');
  bindScope(scope, rangeInput); // after restoring, so the range field matches the saved scope

  const syncQuality = () => {
    qualityField.hidden = format.value !== 'jpeg';
    qualityValue.textContent = quality.value;
  };
  format.addEventListener('change', syncQuality);
  quality.addEventListener('input', syncQuality);
  syncQuality();

  bindPicker(panel, 'pdf', async (files) => {
    const file = files[0];
    status(panel, 'Reading document…');
    try {
      bytes = await readPdfBytes(file);
      fileName = file.name;
      pageCount = await runOp('getPageCount', bytes);
      meta.textContent = `${fileName} — ${pageCount} page(s)`;
      status(panel, 'Ready.', 'ok');
    } catch (err) {
      bytes = null;
      meta.textContent = '';
      status(panel, friendlyError(err), 'error');
    }
  });

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    if (!bytes) {
      status(panel, 'Choose a PDF file first.', 'error');
      return;
    }
    const ext = format.value === 'jpeg' ? 'jpg' : 'png';
    const mime = format.value === 'jpeg' ? 'image/jpeg' : 'image/png';
    const q = parseInt(quality.value, 10) / 100;
    const s = parseFloat(scale.value);
    let doc;

    try {
      const spec = pageSpec(scope, rangeInput);
      const pages = spec === 'all'
        ? Array.from({ length: pageCount }, (_, i) => i + 1)
        : window.ThrashOps.parseRanges(spec, pageCount);

      status(panel, 'Opening document…');
      doc = await openPdfJs(bytes);

      const entries = [];
      const zipName = `images-${nowStamp()}.zip`;
      const base = fileName.replace(/\.pdf$/i, '');

      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        status(panel, `Rendering page ${p} (${i + 1} of ${pages.length})…`);
        progress(panel, (i / pages.length) * 100);
        const page = await doc.getPage(p);
        const canvas = await renderPageToCanvas(page, s);
        page.cleanup();
        const blob = await new Promise((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode page image.'))), mime, q));
        entries.push({
          name: `${base}-page-${String(p).padStart(3, '0')}.${ext}`,
          blob
        });
        canvas.width = canvas.height = 0; // release backing store
      }

      if (entries.length === 1) {
        download(panel, entries[0].blob, entries[0].name, `${formatBytes(entries[0].blob.size)}`);
      } else {
        progress(panel, 95);
        status(panel, 'Packing ZIP…');
        const JSZip = await window.ThrashLibs.loadJSZip();
        const zip = new JSZip();
        for (const e of entries) zip.file(e.name, e.blob);
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        download(panel, zipBlob, zipName, `${entries.length} image(s) in ZIP, ${formatBytes(zipBlob.size)}`);
      }
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
      if (doc) doc.destroy();
    }
  });
}
