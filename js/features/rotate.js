/* Thrash PDF — feature: Rotate PDF (single or batch) */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, bindScope, pageSpec, rememberOptions } from '../core.js';
import { bindPicker, createFileList, readPdfBytes } from '../file-handler.js';

function uniqueName(name, used) {
  if (!used.has(name)) { used.add(name); return name; }
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 2;
  let candidate = `${stem}-${n}${ext}`;
  while (used.has(candidate)) { n += 1; candidate = `${stem}-${n}${ext}`; }
  used.add(candidate);
  return candidate;
}

export async function init(panel) {
  const meta = panel.querySelector('[data-file-meta]');
  const scope = panel.querySelector('#rotate-scope');
  const rangeInput = panel.querySelector('#rotate-pages');
  bindScope(scope, rangeInput);
  rememberOptions(panel, 'pdf-rotate');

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
    if (!files.length) {
      status(panel, 'Choose a PDF file first.', 'error');
      return;
    }
    const angle = parseInt(panel.querySelector('#rotate-angle').value, 10);
    const spec = pageSpec(scope, rangeInput);

    try {
      const results = [];
      const failed = [];
      progress(panel, 0);
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        status(panel, `Rotating ${file.name} (${i + 1} of ${files.length})…`);
        try {
          const bytes = await readPdfBytes(file);
          const pageCount = await runOp('getPageCount', bytes);
          const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);
          const out = await runOp('rotatePages', bytes, angle, pages);
          const base = file.name.replace(/\.pdf$/i, '') || 'document';
          results.push({
            name: `${base}_rotated.pdf`,
            bytes: out,
            pages: pages ? pages.length : pageCount,
          });
        } catch (err) {
          failed.push(`${file.name}: ${friendlyError(err)}`);
        }
        progress(panel, ((i + 1) / files.length) * 90);
      }

      if (!results.length) throw new Error(failed[0] || 'No files were rotated.');
      if (results.length === 1) {
        const r = results[0];
        const blob = new Blob([r.bytes], { type: 'application/pdf' });
        download(panel, blob, r.name, `${r.pages} page(s) rotated ${angle}°, ${formatBytes(blob.size)}`);
      } else {
        status(panel, 'Packing ZIP…');
        const JSZip = await window.ThrashLibs.loadJSZip();
        const zip = new JSZip();
        const used = new Set();
        for (const r of results) zip.file(uniqueName(r.name, used), r.bytes);
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        download(panel, zipBlob, `rotated-${nowStamp()}.zip`,
          `${results.length} PDF(s) in ZIP, ${formatBytes(zipBlob.size)}`);
      }

      if (failed.length) {
        status(panel, `Rotated ${results.length} file(s); ${failed.length} failed (${failed[0]}).`, 'error');
      } else {
        status(panel, 'Done. Original document is unchanged.', 'ok');
      }
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
