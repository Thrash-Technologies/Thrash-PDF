/* Thrash PDF — feature: Split PDF */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, uniqueName } from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  let bytes = null;
  let fileName = 'document.pdf';
  let pageCount = 0;

  const meta = panel.querySelector('[data-file-meta]');
  const rangesInput = panel.querySelector('[data-ranges]');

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

  function requireDoc() {
    if (!bytes) throw new Error('Choose a PDF file first.');
    return bytes;
  }

  function parsedRanges() {
    return window.ThrashOps.parseRanges(rangesInput.value, pageCount);
  }

  function parsedGroups() {
    return window.ThrashOps.parseRangeGroups(rangesInput.value, pageCount);
  }

  async function zipEntries(entries) {
    const JSZip = await window.ThrashLibs.loadJSZip();
    const zip = new JSZip();
    const used = new Set();
    for (const entry of entries) zip.file(uniqueName(`${entry.label}.pdf`, used), entry.data);
    return zip.generateAsync({ type: 'blob' });
  }

  panel.querySelector('[data-action="extract"]').addEventListener('click', async () => {
    try {
      const src = requireDoc();
      const pages = parsedRanges();
      status(panel, `Extracting ${pages.length} page(s)…`);
      progress(panel, 'indeterminate');
      const result = await runOp('extractPages', src, pages);
      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `extracted-${nowStamp()}.pdf`, `${pages.length} page(s), ${formatBytes(blob.size)}`);
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });

  panel.querySelector('[data-action="ranges-zip"]').addEventListener('click', async () => {
    try {
      const src = requireDoc();
      const groups = parsedGroups();
      status(panel, `Splitting into ${groups.length} file(s)…`);
      progress(panel, 'indeterminate');
      const entries = await runOp('splitRanges', src, groups);
      const zipBlob = await zipEntries(entries);
      download(panel, zipBlob, `ranges-${nowStamp()}.zip`, `${entries.length} PDF(s) in ZIP, ${formatBytes(zipBlob.size)}`);
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });

  panel.querySelector('[data-action="pages-zip"]').addEventListener('click', async () => {
    try {
      const src = requireDoc();
      status(panel, `Splitting ${pageCount} page(s)…`);
      progress(panel, 'indeterminate');
      const entries = await runOp('splitEveryPage', src);
      const zipBlob = await zipEntries(entries);
      download(panel, zipBlob, `all-pages-${nowStamp()}.zip`, `${entries.length} PDF(s) in ZIP, ${formatBytes(zipBlob.size)}`);
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
