/* Thrash PDF — feature: Rotate PDF */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, bindScope, pageSpec } from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  let bytes = null;
  let fileName = 'document.pdf';
  let pageCount = 0;

  const meta = panel.querySelector('[data-file-meta]');
  const scope = panel.querySelector('#rotate-scope');
  const rangeInput = panel.querySelector('#rotate-pages');
  bindScope(scope, rangeInput);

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
    try {
      const angle = parseInt(panel.querySelector('#rotate-angle').value, 10);
      const spec = pageSpec(scope, rangeInput);
      const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);

      status(panel, pages ? `Rotating ${pages.length} page(s)…` : 'Rotating all pages…');
      progress(panel, 'indeterminate');
      const result = await runOp('rotatePages', bytes, angle, pages);
      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `rotated-${nowStamp()}.pdf`,
        `${pages ? pages.length : pageCount} page(s) rotated ${angle}°, ${formatBytes(blob.size)}`);
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
