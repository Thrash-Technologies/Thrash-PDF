/* Thrash PDF — feature: Add Page Numbers (single or batch) */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, bindScope, pageSpec, rememberOptions, uniqueName } from '../core.js';
import { bindPicker, createFileList, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  const meta = panel.querySelector('[data-file-meta]');
  const scope = panel.querySelector('#pn-scope');
  const rangeInput = panel.querySelector('#pn-pages');
  rememberOptions(panel, 'pdf-page-numbers');
  bindScope(scope, rangeInput); // after restoring, so the range field matches the saved scope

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

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    const files = list.getFiles();
    if (!files.length) return status(panel, 'Choose a PDF file first.', 'error');

    try {
      const spec = pageSpec(scope, rangeInput);
      const baseOpts = {
        start: parseInt(panel.querySelector('#pn-start').value, 10),
        fontSize: Math.max(6, parseInt(panel.querySelector('#pn-size').value, 10) || 12),
        position: panel.querySelector('#pn-position').value,
        format: panel.querySelector('#pn-format').value,
      };
      if (!Number.isFinite(baseOpts.start)) throw new Error('Enter a valid starting number.');

      if (files.length === 1) {
        const file = files[0];
        try {
          status(panel, 'Reading document…');
          const bytes = await readPdfBytes(file);
          const pageCount = await runOp('getPageCount', bytes);
          const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);
          status(panel, 'Adding page numbers…');
          progress(panel, 'indeterminate');
          const result = await runOp('addPageNumbers', bytes, { ...baseOpts, pages });
          const blob = new Blob([result], { type: 'application/pdf' });
          download(panel, blob, `numbered-${nowStamp()}.pdf`,
            `${pages ? pages.length : pageCount} page(s), ${formatBytes(blob.size)}`);
          status(panel, 'Done. Original document is unchanged.', 'ok');
        } catch (err) {
          status(panel, friendlyError(err), 'error');
        } finally {
          progress(panel, null);
        }
        return;
      }

      const results = [];
      const failed = [];
      try {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          status(panel, `Numbering ${file.name} (${i + 1} of ${files.length})…`);
          progress(panel, 'indeterminate');
          try {
            const bytes = await readPdfBytes(file);
            const pageCount = await runOp('getPageCount', bytes);
            const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);
            const result = await runOp('addPageNumbers', bytes, { ...baseOpts, pages });
            results.push({
              name: `${file.name.replace(/\.pdf$/i, '') || 'document'}_numbered.pdf`,
              blob: new Blob([result], { type: 'application/pdf' }),
            });
          } catch (err) {
            failed.push(`${file.name}: ${friendlyError(err)}`);
          }
        }
        if (!results.length) throw new Error(failed[0] || 'No files were numbered.');
        status(panel, 'Packing ZIP…');
        const JSZip = await window.ThrashLibs.loadJSZip();
        const zip = new JSZip();
        const used = new Set();
        let total = 0;
        for (const r of results) {
          zip.file(uniqueName(r.name, used), r.blob);
          total += r.blob.size;
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        download(panel, zipBlob, `numbered-${nowStamp()}.zip`,
          `${results.length} PDF(s) in ZIP, ${formatBytes(total)}`);
        if (failed.length) {
          status(panel, `Numbered ${results.length} file(s); ${failed.length} failed (${failed[0]}).`, 'error');
        } else {
          status(panel, `Numbered ${results.length} file(s) into ZIP. Original files are unchanged.`, 'ok');
        }
      } catch (err) {
        status(panel, friendlyError(err), 'error');
      } finally {
        progress(panel, null);
      }
    } catch (err) {
      status(panel, friendlyError(err), 'error');
      progress(panel, null);
    }
  });
}
