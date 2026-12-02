/* Thrash PDF — feature: Merge PDF */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError } from '../core.js';
import { bindPicker, createFileList, readFileBytes, validateFiles } from '../file-handler.js';

export async function init(panel) {
  const list = createFileList(panel.querySelector('[data-file-list]'), {
    onChange: () => status(panel, '')
  });
  bindPicker(panel, 'pdf', (files) => {
    list.add(files);
    status(panel, `${list.count()} file(s) selected.`, 'ok');
  });

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    const files = list.getFiles();
    try {
      validateFiles(files, 'pdf');
      if (files.length < 2) throw new Error('Select at least two PDF files to merge.');

      status(panel, 'Reading files…');
      progress(panel, 'indeterminate');
      const buffers = [];
      let totalIn = 0;
      for (const file of files) {
        buffers.push(await readFileBytes(file));
        totalIn += file.size;
      }

      status(panel, 'Merging…');
      const result = await runOp('merge', buffers);
      buffers.length = 0;

      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `merged-${nowStamp()}.pdf`,
        `${files.length} files, ${formatBytes(totalIn)} → ${formatBytes(blob.size)}`);
      status(panel, 'Done. Original files are unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
