/* Thrash PDF — feature: PDF Metadata Editor */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError } from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  let bytes = null;
  let fileName = 'document.pdf';

  const meta = panel.querySelector('[data-file-meta]');
  const fields = {
    title: panel.querySelector('#meta-title'),
    author: panel.querySelector('#meta-author'),
    subject: panel.querySelector('#meta-subject'),
    keywords: panel.querySelector('#meta-keywords')
  };

  bindPicker(panel, 'pdf', async (files) => {
    const file = files[0];
    status(panel, 'Reading metadata…');
    progress(panel, 'indeterminate');
    try {
      bytes = await readPdfBytes(file);
      fileName = file.name;
      const info = await runOp('getMetadata', bytes);
      for (const key of Object.keys(fields)) fields[key].value = info[key] || '';
      const extras = [info.creator, info.producer].filter(Boolean).join(' · ');
      meta.textContent = `${fileName}${extras ? ' — ' + extras : ''}`;
      status(panel, 'Metadata loaded. Edit the fields and save.', 'ok');
    } catch (err) {
      bytes = null;
      meta.textContent = '';
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    if (!bytes) return status(panel, 'Choose a PDF file first.', 'error');
    try {
      status(panel, 'Saving metadata…');
      progress(panel, 'indeterminate');
      const result = await runOp('setMetadata', bytes, {
        title: fields.title.value,
        author: fields.author.value,
        subject: fields.subject.value,
        keywords: fields.keywords.value
      });
      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `metadata-${nowStamp()}.pdf`, `${fileName} → ${formatBytes(blob.size)}`);
      status(panel, 'Done. Updated metadata will be readable by PDF readers.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
