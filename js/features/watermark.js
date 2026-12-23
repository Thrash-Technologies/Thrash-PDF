/* Thrash PDF — feature: Add Watermark (single or batch) */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, bindScope, pageSpec, rememberOptions, uniqueName } from '../core.js';
import { bindPicker, createFileList, readPdfBytes, readFileBytes } from '../file-handler.js';

/** Decide by content, not by name or reported type: only JPG and PNG can be embedded. */
function sniffImage(bytes) {
  const b = new Uint8Array(bytes instanceof ArrayBuffer ? bytes : bytes.buffer, bytes.byteOffset || 0, Math.min(8, bytes.byteLength));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return null;
}

async function imageDims(file) {
  try {
    const bmp = await createImageBitmap(file);
    return { width: bmp.width, height: bmp.height };
  } catch {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve({ width: img.width, height: img.height }); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Could not read image "${file.name}".`)); };
      img.src = url;
    });
  }
}

export async function init(panel) {
  let imageFile = null;

  const meta = panel.querySelector('[data-file-meta]');
  const scope = panel.querySelector('#wm-scope');
  const rangeInput = panel.querySelector('#wm-pages');
  rememberOptions(panel, 'pdf-watermark');
  bindScope(scope, rangeInput); // after restoring, so the range field matches the saved scope

  const typeRadios = panel.querySelectorAll('input[name="wm-type"]');
  const textField = panel.querySelector('[data-wm-text]');
  const imageField = panel.querySelector('[data-wm-image]');
  const imageInput = panel.querySelector('#wm-image-input');
  const opacity = panel.querySelector('#wm-opacity');
  const opacityValue = panel.querySelector('[data-opacity-value]');

  opacity.addEventListener('input', () => { opacityValue.textContent = opacity.value; });
  opacityValue.textContent = opacity.value;

  const syncType = () => {
    const isText = panel.querySelector('input[name="wm-type"]:checked').value === 'text';
    textField.hidden = !isText;
    imageField.hidden = isText;
  };
  typeRadios.forEach((r) => r.addEventListener('change', syncType));
  syncType();

  imageInput.addEventListener('change', () => {
    imageFile = imageInput.files[0] || null;
    status(panel, imageFile ? `Watermark image: ${imageFile.name}` : '');
  });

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
      const type = panel.querySelector('input[name="wm-type"]:checked').value;
      const spec = pageSpec(scope, rangeInput);
      const baseOpts = {
        type,
        opacity: parseInt(opacity.value, 10) / 100,
        rotation: parseFloat(panel.querySelector('#wm-rotation').value) || 0,
        position: panel.querySelector('#wm-position').value,
      };

      if (type === 'text') {
        const text = panel.querySelector('#wm-text').value;
        if (!text.trim()) return status(panel, 'Enter some watermark text.', 'error');
        baseOpts.text = text;
        baseOpts.fontSize = Math.max(6, parseInt(panel.querySelector('#wm-font-size').value, 10) || 48);
      } else {
        if (!imageFile) return status(panel, 'Choose a watermark image (JPG or PNG).', 'error');
        status(panel, 'Reading watermark image…');
        baseOpts.imageBytes = await readFileBytes(imageFile);
        baseOpts.imageMime = sniffImage(baseOpts.imageBytes);
        if (!baseOpts.imageMime) return status(panel, 'Watermark image must be JPG or PNG.', 'error');
        const dims = await imageDims(imageFile);
        baseOpts.imageWidth = dims.width;
        baseOpts.imageHeight = dims.height;
      }

      if (files.length === 1) {
        const file = files[0];
        try {
          status(panel, 'Reading document…');
          const bytes = await readPdfBytes(file);
          const pageCount = await runOp('getPageCount', bytes);
          const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);
          status(panel, 'Applying watermark…');
          progress(panel, 'indeterminate');
          const result = await runOp('watermark', bytes, { ...baseOpts, pages });
          const blob = new Blob([result], { type: 'application/pdf' });
          download(panel, blob, `watermarked-${nowStamp()}.pdf`,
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
          status(panel, `Watermarking ${file.name} (${i + 1} of ${files.length})…`);
          progress(panel, 'indeterminate');
          try {
            const bytes = await readPdfBytes(file);
            const pageCount = await runOp('getPageCount', bytes);
            const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);
            const result = await runOp('watermark', bytes, { ...baseOpts, pages });
            results.push({
              name: `${file.name.replace(/\.pdf$/i, '') || 'document'}_watermarked.pdf`,
              blob: new Blob([result], { type: 'application/pdf' }),
            });
          } catch (err) {
            failed.push(`${file.name}: ${friendlyError(err)}`);
          }
        }
        if (!results.length) throw new Error(failed[0] || 'No files were watermarked.');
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
        download(panel, zipBlob, `watermarked-${nowStamp()}.zip`,
          `${results.length} PDF(s) in ZIP, ${formatBytes(total)}`);
        if (failed.length) {
          status(panel, `Watermarked ${results.length} file(s); ${failed.length} failed (${failed[0]}).`, 'error');
        } else {
          status(panel, `Watermarked ${results.length} file(s) into ZIP. Original files are unchanged.`, 'ok');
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
