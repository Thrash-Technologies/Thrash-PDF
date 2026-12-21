/* Thrash PDF — feature: Organize PDF (reorder, delete, duplicate pages) */
import { status, progress, download, formatBytes, nowStamp, runOp, friendlyError, openPdfJs, renderPageToCanvas } from '../core.js';
import { bindPicker, readPdfBytes } from '../file-handler.js';

export async function init(panel) {
  let bytes = null;
  let fileName = 'document.pdf';
  let order = [];        // [{ id, src }] — src = original 0-based page index
  let selected = new Set();
  let nextId = 1;
  let renderGen = 0;
  const thumbs = [];     // dataURL per original page index

  const meta = panel.querySelector('[data-file-meta]');
  const toolbar = panel.querySelector('[data-toolbar]');
  const grid = panel.querySelector('[data-pages]');

  bindPicker(panel, 'pdf', async (files) => {
    const file = files[0];
    const gen = ++renderGen;
    status(panel, 'Reading document…');
    progress(panel, null);
    try {
      bytes = await readPdfBytes(file);
      if (gen !== renderGen) return;
      fileName = file.name;
      const doc = await openPdfJs(bytes);
      try {
        if (gen !== renderGen) return;
        const count = doc.numPages;
        order = [];
        selected = new Set();
        nextId = 1;
        thumbs.length = 0;
        for (let i = 0; i < count; i++) order.push({ id: nextId++, src: i });

        meta.textContent = `${fileName} — ${count} page(s)`;
        toolbar.hidden = false;
        renderGrid();

        for (let i = 1; i <= count; i++) {
          if (gen !== renderGen) return;
          status(panel, `Rendering thumbnail ${i} of ${count}…`);
          progress(panel, ((i - 1) / count) * 100);
          const page = await doc.getPage(i);
          if (gen !== renderGen) { page.cleanup(); return; }
          const canvas = await renderPageToCanvas(page, 0.35);
          if (gen !== renderGen) { page.cleanup(); return; }
          thumbs[i - 1] = canvas.toDataURL('image/jpeg', 0.7);
          page.cleanup();
          if (i % 5 === 0 || i === count) renderGrid(); // refresh in batches
        }
        if (gen !== renderGen) return;
        status(panel, 'Ready. Drag pages or use the buttons to rearrange.', 'ok');
      } finally {
        doc.destroy();
      }
    } catch (err) {
      if (gen !== renderGen) return;
      bytes = null;
      order = [];
      toolbar.hidden = true;
      meta.textContent = '';
      renderGrid();
      status(panel, friendlyError(err), 'error');
    } finally {
      if (gen === renderGen) progress(panel, null);
    }
  });

  /* ---------- rendering ---------- */

  function renderGrid() {
    grid.textContent = '';
    order.forEach((entry, pos) => {
      const card = document.createElement('div');
      card.className = 'page-card';
      card.setAttribute('role', 'listitem');
      card.draggable = true;
      card.dataset.id = entry.id;
      if (selected.has(entry.id)) card.classList.add('selected');

      const src = entry.src;
      if (thumbs[src]) {
        const img = document.createElement('img');
        img.src = thumbs[src];
        img.alt = `Page ${pos + 1}`;
        card.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'placeholder';
        ph.textContent = '…';
        card.appendChild(ph);
      }

      const label = document.createElement('label');
      label.className = 'page-label';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selected.has(entry.id);
      check.setAttribute('aria-label', `Select page ${pos + 1}`);
      check.addEventListener('change', () => {
        check.checked ? selected.add(entry.id) : selected.delete(entry.id);
        card.classList.toggle('selected', check.checked);
        updateStatus();
      });
      const num = document.createElement('span');
      num.textContent = `Page ${pos + 1}`;
      label.append(check, num);
      card.appendChild(label);

      wireDrag(card, entry);
      grid.appendChild(card);
    });
    updateStatus();
  }

  function updateStatus() {
    if (!order.length) return;
    const s = selected.size;
    status(panel, s ? `${s} of ${order.length} page(s) selected.` : `${order.length} page(s).`, s ? 'ok' : '');
  }

  /* ---------- drag & drop reorder ---------- */

  let dragId = null;

  function wireDrag(card, entry) {
    card.addEventListener('dragstart', (e) => {
      dragId = entry.id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(entry.id));
    });
    card.addEventListener('dragend', () => {
      dragId = null;
      card.classList.remove('dragging');
      grid.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
    });
    card.addEventListener('dragover', (e) => {
      if (dragId == null || dragId === entry.id) return;
      e.preventDefault();
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      if (dragId == null || dragId === entry.id) return;
      const from = order.findIndex((o) => o.id === dragId);
      const to = order.findIndex((o) => o.id === entry.id);
      if (from < 0 || to < 0) return;
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved);
      renderGrid();
      status(panel, 'Page order changed. Export to save.', 'ok');
    });
  }

  /* ---------- selection helpers ---------- */

  function moveSelected(dir) {
    if (!selected.size) return;
    const firstIdx = order.findIndex((o) => selected.has(o.id));
    const lastIdx = order.length - 1 - [...order].reverse().findIndex((o) => selected.has(o.id));
    if (dir < 0) {
      if (firstIdx <= 0) return;
      const anchor = order[firstIdx - 1];
      const rest = order.filter((o) => !selected.has(o.id));
      const insertAt = rest.indexOf(anchor);
      const sel = order.filter((o) => selected.has(o.id));
      rest.splice(insertAt, 0, ...sel);
      order = rest;
    } else {
      if (lastIdx >= order.length - 1) return;
      const anchor = order[lastIdx + 1];
      const rest = order.filter((o) => !selected.has(o.id));
      const insertAt = rest.indexOf(anchor);
      const sel = order.filter((o) => selected.has(o.id));
      rest.splice(insertAt + 1, 0, ...sel);
      order = rest;
    }
    renderGrid();
    status(panel, 'Page order changed. Export to save.', 'ok');
  }

  /* ---------- toolbar ---------- */

  const actions = {
    'select-all': () => {
      order.forEach((o) => selected.add(o.id));
      renderGrid();
    },
    'select-none': () => {
      selected.clear();
      renderGrid();
    },
    'move-left': () => moveSelected(-1),
    'move-right': () => moveSelected(1),
    duplicate: () => {
      if (!selected.size) return status(panel, 'Select at least one page to duplicate.', 'error');
      const next = [];
      for (const o of order) {
        next.push(o);
        if (selected.has(o.id)) {
          const copy = { id: nextId++, src: o.src };
          next.push(copy);
          selected.add(copy.id); // keep the new copy selected too
        }
      }
      order = next;
      renderGrid();
      status(panel, 'Pages duplicated. Export to save.', 'ok');
    },
    delete: () => {
      if (!selected.size) return status(panel, 'Select at least one page to delete.', 'error');
      const remaining = order.filter((o) => !selected.has(o.id));
      if (!remaining.length) return status(panel, 'Cannot delete every page. Keep at least one.', 'error');
      order = remaining;
      selected.clear();
      renderGrid();
      status(panel, 'Pages removed. Export to save.', 'ok');
    },
    export: async () => {
      if (!bytes) return status(panel, 'Choose a PDF file first.', 'error');
      try {
        status(panel, 'Building document…');
        progress(panel, 'indeterminate');
        const result = await runOp('organize', bytes, order.map((o) => o.src));
        const blob = new Blob([result], { type: 'application/pdf' });
        download(panel, blob, `organized-${nowStamp()}.pdf`,
          `${order.length} page(s), ${formatBytes(blob.size)}`);
        status(panel, 'Done. Original document is unchanged.', 'ok');
      } catch (err) {
        status(panel, friendlyError(err), 'error');
      } finally {
        progress(panel, null);
      }
    }
  };

  Object.entries(actions).forEach(([name, fn]) => {
    const btn = panel.querySelector(`[data-action="${name}"]`);
    if (btn) btn.addEventListener('click', fn);
  });
}
