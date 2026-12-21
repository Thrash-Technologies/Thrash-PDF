/* Thrash PDF — feature: Images → PDF */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError } from '../core.js';
import { bindPicker, createFileList, readFileBytes, validateFiles } from '../file-handler.js';

/** Get image dimensions; WebP is converted to PNG because pdf-lib embeds JPG/PNG only. */
async function imageItem(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Fallback for browsers without createImageBitmap
    bitmap = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Could not read image "${file.name}".`)); };
      img.src = url;
    });
  }

  try {
    const isWebp = file.type === 'image/webp' || (!file.type && /\.webp$/i.test(file.name || ''));
    if (isWebp) {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const png = await new Promise((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`Could not convert "${file.name}".`))), 'image/png'));
      canvas.width = canvas.height = 0;
      return {
        bytes: new Uint8Array(await png.arrayBuffer()),
        width: bitmap.width,
        height: bitmap.height,
        mime: 'image/png'
      };
    }

    const mime = file.type || (/\.png$/i.test(file.name || '') ? 'image/png' : 'image/jpeg');
    return {
      bytes: new Uint8Array(await readFileBytes(file)),
      width: bitmap.width,
      height: bitmap.height,
      mime
    };
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}

export async function init(panel) {
  const list = createFileList(panel.querySelector('[data-file-list]'), {
    thumbnail: true,
    onChange: () => status(panel, '')
  });

  bindPicker(panel, 'image', (files) => {
    list.add(files);
    status(panel, `${list.count()} image(s) selected.`, 'ok');
  });

  panel.querySelector('[data-action="run"]').addEventListener('click', async () => {
    const files = list.getFiles();
    try {
      validateFiles(files, 'image');
      const opts = {
        orientation: panel.querySelector('#images-orientation').value,
        size: panel.querySelector('#images-size').value
      };

      const items = [];
      for (let i = 0; i < files.length; i++) {
        status(panel, `Processing image ${i + 1} of ${files.length}: ${files[i].name}`);
        progress(panel, (i / files.length) * 50);
        items.push(await imageItem(files[i]));
      }

      status(panel, 'Building PDF…');
      progress(panel, 60);
      const result = await runOp('imagesToPdf', items, opts);
      items.length = 0;

      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `images-${nowStamp()}.pdf`,
        `${files.length} image(s) → ${formatBytes(blob.size)}`);
      status(panel, 'Done.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
