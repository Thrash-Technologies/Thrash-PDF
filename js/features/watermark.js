/* Thrash PDF — feature: Add Watermark */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, bindScope, pageSpec, rememberOptions } from '../core.js';
import { bindPicker, readPdfBytes, readFileBytes, isImageFile } from '../file-handler.js';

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
  let bytes = null;
  let pageCount = 0;
  let imageFile = null;

  const meta = panel.querySelector('[data-file-meta]');
  const scope = panel.querySelector('#wm-scope');
  const rangeInput = panel.querySelector('#wm-pages');
  bindScope(scope, rangeInput);
  rememberOptions(panel, 'pdf-watermark');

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
      const type = panel.querySelector('input[name="wm-type"]:checked').value;
      const spec = pageSpec(scope, rangeInput);
      const pages = spec === 'all' ? null : window.ThrashOps.parseRanges(spec, pageCount);

      const opts = {
        type,
        opacity: parseInt(opacity.value, 10) / 100,
        rotation: parseFloat(panel.querySelector('#wm-rotation').value) || 0,
        position: panel.querySelector('#wm-position').value,
        pages
      };

      if (type === 'text') {
        const text = panel.querySelector('#wm-text').value;
        if (!text.trim()) return status(panel, 'Enter some watermark text.', 'error');
        opts.text = text;
        opts.fontSize = Math.max(6, parseInt(panel.querySelector('#wm-font-size').value, 10) || 48);
      } else {
        if (!imageFile) return status(panel, 'Choose a watermark image (JPG or PNG).', 'error');
        if (!isImageFile(imageFile)) return status(panel, 'Watermark image must be JPG or PNG.', 'error');
        if (imageFile.type === 'image/webp') return status(panel, 'Watermark image must be JPG or PNG, not WebP.', 'error');
        status(panel, 'Reading watermark image…');
        opts.imageBytes = await readFileBytes(imageFile);
        opts.imageMime = imageFile.type;
        const dims = await imageDims(imageFile);
        opts.imageWidth = dims.width;
        opts.imageHeight = dims.height;
      }

      status(panel, 'Applying watermark…');
      progress(panel, 'indeterminate');
      const result = await runOp('watermark', bytes, opts);
      const blob = new Blob([result], { type: 'application/pdf' });
      download(panel, blob, `watermarked-${nowStamp()}.pdf`,
        `${pages ? pages.length : pageCount} page(s), ${formatBytes(blob.size)}`);
      status(panel, 'Done. Original document is unchanged.', 'ok');
    } catch (err) {
      status(panel, friendlyError(err), 'error');
    } finally {
      progress(panel, null);
    }
  });
}
