/* Thrash PDF — feature: Add Page Numbers */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, bindScope, pageSpec, rememberOptions } from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  let bytes = null;
  let pageCount = 0;

  const meta = panel.querySelector('[data-file-meta]');
  const scope = panel.querySelector('#pn-scope');
  const rangeInput = panel.querySelector('#pn-pages');
  bindScope(scope, rangeInput);
  rememberOptions(panel, 'pdf-page-numbers');

  bindPicker(panel, 'pdf', async (files) => {
    const file = files[0];
    status(panel, 'Reading document…');
    try {
      bytes = await readPdfBytes(file);
      pageCount = await runOp('getPageCount', bytes);
      meta.textContent = `${file.name} — ${pageCount} page(s)`;
      status(panel, 'Ready.', 'ok');
    } catch (err) {
      bytes = null;
      meta.textContent = '';
      status(panel, friendlyError(err), 'error');
    }
  });

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    if (!bytes) return status(panel, 'Choose a PDF file first.', 'error');

    try {
      const spec = pageSpec(scope, rangeInput);
      const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);
      const opts = {
        start: parseInt(panel.querySelector('#pn-start').value, 10),
        fontSize: Math.max(6, parseInt(panel.querySelector('#pn-size').value, 10) || 12),
        position: panel.querySelector('#pn-position').value,
        format: panel.querySelector('#pn-format').value,
        pages
      };
      if (!Number.isFinite(opts.start)) throw new Error('Enter a valid starting number.');

      status(panel, 'Adding page numbers…');
      progress(panel, 'indeterminate');
      const result = await runOp('addPageNumbers', bytes, opts);
      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `numbered-${nowStamp()}.pdf`,
        `${pages ? pages.length : pageCount} page(s), ${formatBytes(blob.size)}`);
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
