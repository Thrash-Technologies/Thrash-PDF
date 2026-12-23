/*
 * Thrash PDF — pdf-operations.js
 *
 * Shared, DOM-free PDF operations built on pdf-lib. Loaded both by the page
 * (classic <script>) and by js/worker.js (importScripts), so every function
 * here must never touch the document, canvas, or other browser APIs.
 *
 * Exposes:
 *   ThrashLibs  — lazy loaders for bundled vendor libraries
 *   ThrashOps   — pure operations: bytes in, bytes out
 */
(function (global) {
  'use strict';

  /* ---------------------------------------------------------------
   * Lazy library loaders (dependencies are bundled locally, never CDN)
   * ------------------------------------------------------------- */

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[data-src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === 'true') return resolve();
        existing.addEventListener('load', function () { resolve(); });
        existing.addEventListener('error', function () { reject(new Error('Failed to load ' + src)); });
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.dataset.src = src;
      s.onload = function () { s.dataset.loaded = 'true'; resolve(); };
      s.onerror = function () { reject(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  var libs = {
    pdfLib: null,
    pdfJs: null,
    jsZip: null,

    loadScript: loadScript,

    loadPdfLib: function () {
      if (libs.pdfLib) return Promise.resolve(libs.pdfLib);
      return loadScript('vendor/pdf-lib.min.js').then(function () {
        libs.pdfLib = global.PDFLib;
        return libs.pdfLib;
      });
    },

    loadPdfJs: function () {
      if (libs.pdfJs) return Promise.resolve(libs.pdfJs);
      return loadScript('vendor/pdfjs/pdf.min.js').then(function () {
        libs.pdfJs = global.pdfjsLib;
        libs.pdfJs.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
        return libs.pdfJs;
      });
    },

    loadJSZip: function () {
      if (libs.jsZip) return Promise.resolve(libs.jsZip);
      return loadScript('vendor/jszip.min.js').then(function () {
        libs.jsZip = global.JSZip;
        return libs.jsZip;
      });
    }
  };

  /* ---------------------------------------------------------------
   * Helpers
   * ------------------------------------------------------------- */

  function toUint8(bytes) {
    if (bytes instanceof Uint8Array) return bytes;
    if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
    if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    throw new Error('Expected binary data.');
  }

  function friendlyLoadError(err) {
    var msg = String((err && err.message) || err);
    if (/encrypt/i.test(msg)) {
      throw new Error('This PDF is password-protected. Remove the password before using it.');
    }
    if (/structure|parse|invalid|not a pdf|header/i.test(msg)) {
      throw new Error("This file doesn't appear to be a valid PDF document.");
    }
    throw new Error('Could not read this PDF: ' + msg);
  }

  function loadDoc(bytes) {
    var PDFDocument = global.PDFLib.PDFDocument;
    return PDFDocument.load(toUint8(bytes), { updateMetadata: false })
      .catch(friendlyLoadError);
  }

  function saveDoc(doc) {
    return doc.save({ useObjectStreams: true });
  }

  /**
   * Parse a page-range string such as "1-3, 5, 8-10" against a document
   * page count. Returns groups of 1-based page numbers (one group per
   * comma-separated entry). Throws readable errors for invalid input.
   */
  function parseRangeGroups(input, pageCount) {
    var raw = String(input || '').trim();
    if (!raw) throw new Error('Enter at least one page range, e.g. 1-3, 5.');
    var groups = [];
    var parts = raw.split(',');
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i].trim();
      if (!part) continue;
      var m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
      if (!m) throw new Error('Invalid page range "' + part + '". Use formats like 3 or 1-5.');
      var from = parseInt(m[1], 10);
      var to = m[2] !== undefined ? parseInt(m[2], 10) : from;
      if (from < 1 || to < 1) throw new Error('Page numbers start at 1 (got "' + part + '").');
      if (from > pageCount || to > pageCount) {
        throw new Error('Range "' + part + '" is out of bounds. This document has ' + pageCount + ' page(s).');
      }
      if (from > to) throw new Error('Range "' + part + '" is backwards. Use ' + to + '-' + from + ' instead.');
      var group = [];
      for (var p = from; p <= to; p++) group.push(p);
      groups.push(group);
    }
    if (!groups.length) throw new Error('Enter at least one page range, e.g. 1-3, 5.');
    return groups;
  }

  function flattenGroups(groups) {
    var seen = {};
    var out = [];
    for (var i = 0; i < groups.length; i++) {
      for (var j = 0; j < groups[i].length; j++) {
        var p = groups[i][j];
        if (!seen[p]) { seen[p] = true; out.push(p); }
      }
    }
    return out;
  }

  function parseRanges(input, pageCount) {
    return flattenGroups(parseRangeGroups(input, pageCount));
  }

  function resolvePages(spec, pageCount) {
    if (!spec || spec === 'all') {
      var all = [];
      for (var i = 1; i <= pageCount; i++) all.push(i);
      return all;
    }
    return parseRanges(spec, pageCount);
  }

  function copyIntoNewDoc(sourceDoc, pageIndexes) {
    return global.PDFLib.PDFDocument.create().then(function (out) {
      return out.copyPages(sourceDoc, pageIndexes).then(function (copies) {
        copies.forEach(function (c) { out.addPage(c); });
        return out;
      });
    });
  }

  /* ---------------------------------------------------------------
   * Operations
   * ------------------------------------------------------------- */

  var ops = {};

  ops.getPageCount = function (bytes) {
    return loadDoc(bytes).then(function (doc) { return doc.getPageCount(); });
  };

  ops.getMetadata = function (bytes) {
    return loadDoc(bytes).then(function (doc) {
      var title, author, subject, keywords, creator, producer;
      try {
        title = doc.getTitle() || '';
        author = doc.getAuthor() || '';
        subject = doc.getSubject() || '';
        keywords = (doc.getKeywords() || '');
        creator = doc.getCreator() || '';
        producer = doc.getProducer() || '';
      } catch (e) { /* tolerate malformed info dicts */ }
      return { title: title, author: author, subject: subject, keywords: keywords, creator: creator, producer: producer };
    });
  };

  ops.setMetadata = function (bytes, fields) {
    return loadDoc(bytes).then(function (doc) {
      if (typeof fields.title === 'string') doc.setTitle(fields.title);
      if (typeof fields.author === 'string') doc.setAuthor(fields.author);
      if (typeof fields.subject === 'string') doc.setSubject(fields.subject);
      if (typeof fields.keywords === 'string') {
        // Store the raw string (single element) so comma separators survive
        // the round trip — pdf-lib joins arrays with spaces.
        var kw = fields.keywords.trim();
        doc.setKeywords(kw ? [kw] : []);
      }
      return saveDoc(doc);
    });
  };

  /** Merge multiple PDFs into one, preserving input order. */
  ops.merge = function (buffers) {
    var PDFDocument = global.PDFLib.PDFDocument;
    if (!buffers || !buffers.length) throw new Error('Choose at least one PDF file.');
    return PDFDocument.create().then(function (out) {
      var chain = Promise.resolve();
      buffers.forEach(function (buf) {
        chain = chain.then(function () {
          return loadDoc(buf).then(function (src) {
            return out.copyPages(src, src.getPageIndices());
          }).then(function (copies) {
            copies.forEach(function (c) { out.addPage(c); });
          });
        });
      });
      return chain.then(function () { return saveDoc(out); });
    });
  };

  /** Extract the given 1-based pages (in the given order) into one new PDF. */
  ops.extractPages = function (bytes, pages) {
    return loadDoc(bytes).then(function (src) {
      var idx = pages.map(function (p) { return p - 1; });
      return copyIntoNewDoc(src, idx);
    }).then(saveDoc);
  };

  /** One output PDF per range group. Returns an array of ArrayBuffers. */
  ops.splitRanges = function (bytes, groups) {
    return loadDoc(bytes).then(function (src) {
      var chain = Promise.resolve([]);
      groups.forEach(function (group) {
        chain = chain.then(function (acc) {
          var idx = group.map(function (p) { return p - 1; });
          return copyIntoNewDoc(src, idx).then(saveDoc).then(function (buf) {
            acc.push({ label: 'pages-' + group[0] + '-' + group[group.length - 1], data: buf });
            return acc;
          });
        });
      });
      return chain;
    });
  };

  /** One output PDF per page. Returns an array of {label, data}. */
  ops.splitEveryPage = function (bytes) {
    return loadDoc(bytes).then(function (src) {
      var count = src.getPageCount();
      var chain = Promise.resolve([]);
      for (var i = 0; i < count; i++) {
        (function (i) {
          chain = chain.then(function (acc) {
            return copyIntoNewDoc(src, [i]).then(saveDoc).then(function (buf) {
              acc.push({ label: 'page-' + (i + 1), data: buf });
              return acc;
            });
          });
        })(i);
      }
      return chain;
    });
  };

  /** Rotate the given pages (1-based) by angle; null pages = all pages. */
  ops.rotatePages = function (bytes, angle, pages) {
    var degrees = global.PDFLib.degrees;
    return loadDoc(bytes).then(function (doc) {
      var all = pages == null;
      var targets = all
        ? doc.getPageIndices()
        : pages.map(function (p) { return p - 1; });
      targets.forEach(function (i) {
        var page = doc.getPage(i);
        var current = page.getRotation().angle || 0;
        page.setRotation(degrees(((current + angle) % 360 + 360) % 360));
      });
      return saveDoc(doc);
    });
  };

  /**
   * Rebuild a document from an ordering of source page indexes (0-based).
   * The array may repeat indexes (duplicates) and omit others (deletes).
   */
  ops.organize = function (bytes, order) {
    if (!order || !order.length) throw new Error('The document would have no pages left. Keep at least one page.');
    return loadDoc(bytes).then(function (src) {
      var max = src.getPageCount();
      for (var i = 0; i < order.length; i++) {
        if (order[i] < 0 || order[i] >= max) throw new Error('Invalid page ordering.');
      }
      return copyIntoNewDoc(src, order);
    }).then(saveDoc);
  };

  var PAGE_SIZES = {
    a4: [595.28, 841.89],
    letter: [612, 792]
  };

  /**
   * Build a PDF from images.
   * items: [{ bytes:Uint8Array, width:Number, height:Number, mime:String }]
   * opts:  { size:'a4'|'letter'|'fit', orientation:'auto'|'portrait'|'landscape' }
   */
  ops.imagesToPdf = function (items, opts) {
    opts = opts || {};
    if (!items || !items.length) throw new Error('Choose at least one image.');
    var PDFDocument = global.PDFLib.PDFDocument;
    return PDFDocument.create().then(function (doc) {
      var chain = Promise.resolve();
      items.forEach(function (item) {
        chain = chain.then(function () {
          var embed;
          if (item.mime === 'image/jpeg') embed = doc.embedJpg(toUint8(item.bytes));
          else if (item.mime === 'image/png') embed = doc.embedPng(toUint8(item.bytes));
          else throw new Error('Unsupported image format: ' + item.mime + '. Use JPG or PNG.');

          return embed.then(function (img) {
            var page;
            if (opts.size === 'fit') {
              page = doc.addPage([Math.max(1, item.width), Math.max(1, item.height)]);
            } else {
              var base = PAGE_SIZES[opts.size] || PAGE_SIZES.a4;
              var portraitFirst;
              if (opts.orientation === 'portrait') portraitFirst = true;
              else if (opts.orientation === 'landscape') portraitFirst = false;
              else portraitFirst = item.height >= item.width;
              var w = portraitFirst ? Math.min(base[0], base[1]) : Math.max(base[0], base[1]);
              var h = portraitFirst ? Math.max(base[0], base[1]) : Math.min(base[0], base[1]);
              page = doc.addPage([w, h]);
            }
            var pw = page.getWidth();
            var ph = page.getHeight();
            var scale = Math.min(pw / item.width, ph / item.height);
            var dw = item.width * scale;
            var dh = item.height * scale;
            page.drawImage(img, {
              x: (pw - dw) / 2,
              y: (ph - dh) / 2,
              width: dw,
              height: dh
            });
          });
        });
      });
      return chain.then(function () { return saveDoc(doc); });
    });
  };

  function positionPoint(pos, pageW, pageH, boxW, boxH, margin) {
    // box = text/image bounding size; returns bottom-left coords
    var x, y;
    var col = pos.indexOf('left') >= 0 ? 'left' : (pos.indexOf('right') >= 0 ? 'right' : 'center');
    var row = pos.indexOf('top') >= 0 ? 'top' : (pos.indexOf('bottom') >= 0 ? 'bottom' : 'middle');
    if (col === 'left') x = margin;
    else if (col === 'right') x = pageW - boxW - margin;
    else x = (pageW - boxW) / 2;
    if (row === 'top') y = pageH - boxH - margin;
    else if (row === 'bottom') y = margin;
    else y = (pageH - boxH) / 2;
    return { x: x, y: y };
  }

  /**
   * Place an item rotated around its centre. The item's rotated bounding box
   * (not its unrotated box) is aligned to the chosen position, so a rotated
   * watermark stays inside the page margins. Returns the draw anchor + angle.
   */
  function rotatedPlacement(pos, pageW, pageH, itemW, itemH, margin, rotationDeg) {
    var angle = rotationDeg || 0;
    var rot = angle * Math.PI / 180;
    var cos = Math.cos(rot);
    var sin = Math.sin(rot);
    var boxW = itemW * Math.abs(cos) + itemH * Math.abs(sin);
    var boxH = itemW * Math.abs(sin) + itemH * Math.abs(cos);
    var box = positionPoint(pos, pageW, pageH, boxW, boxH, margin);
    var cx = box.x + boxW / 2;
    var cy = box.y + boxH / 2;
    return {
      x: cx - (itemW / 2) * cos + (itemH / 2) * sin,
      y: cy - (itemW / 2) * sin - (itemH / 2) * cos,
      rotation: angle
    };
  }

  /**
   * Describe a page the way a reader sees it: the visible (crop) box with the
   * page's /Rotate applied. point() converts reader coordinates (origin at the
   * visible bottom-left) to page coordinates; angle is what upright items need.
   */
  function visualFrame(page) {
    var box = page.getCropBox();
    var angle = (((page.getRotation().angle || 0) % 360) + 360) % 360;
    var swap = angle === 90 || angle === 270;
    return {
      width: swap ? box.height : box.width,
      height: swap ? box.width : box.height,
      angle: angle,
      point: function (vx, vy) {
        var x = vx, y = vy;
        if (angle === 90) { x = box.width - vy; y = vx; }
        else if (angle === 180) { x = box.width - vx; y = box.height - vy; }
        else if (angle === 270) { x = vy; y = box.height - vx; }
        return { x: box.x + x, y: box.y + y };
      }
    };
  }

  /** The standard PDF fonts only cover Latin text; say so instead of failing deep in pdf-lib. */
  function assertEncodable(font, text) {
    try {
      font.encodeText(text);
    } catch (e) {
      throw new Error('Text on pages can only use Latin letters, digits and common punctuation. Use an image watermark for other scripts or emoji.');
    }
  }

  /**
   * Stamp a watermark onto selected pages.
   * opts: { type:'text'|'image', text, fontSize, imageBytes, imageMime,
   *         imageWidth, imageHeight, opacity, rotation, position, pages }
   * pages: array of 1-based page numbers, or null for all.
   */
  ops.watermark = function (bytes, opts) {
    var pdfLib = global.PDFLib;
    return loadDoc(bytes).then(function (doc) {
      var targets = opts.pages == null ? doc.getPageIndices() : opts.pages.map(function (p) { return p - 1; });
      var margin = 24;

      if (opts.type === 'image') {
        var embed = opts.imageMime === 'image/png'
          ? doc.embedPng(toUint8(opts.imageBytes))
          : doc.embedJpg(toUint8(opts.imageBytes));
        return embed.then(function (img) {
          targets.forEach(function (i) {
            var page = doc.getPage(i);
            var frame = visualFrame(page);
            var pw = frame.width;
            var ph = frame.height;
            var boxW = pw * 0.5;
            var boxH = ph * 0.5;
            var scale = Math.min(boxW / opts.imageWidth, boxH / opts.imageHeight);
            var w = opts.imageWidth * scale;
            var h = opts.imageHeight * scale;
            var place = rotatedPlacement(opts.position, pw, ph, w, h, margin, opts.rotation);
            var at = frame.point(place.x, place.y);
            page.drawImage(img, {
              x: at.x,
              y: at.y,
              width: w,
              height: h,
              rotate: pdfLib.degrees(place.rotation + frame.angle),
              opacity: opts.opacity
            });
          });
          return saveDoc(doc);
        });
      }

      // text watermark
      return doc.embedFont(pdfLib.StandardFonts.Helvetica)
        .then(function (font) {
          var text = opts.text || 'DRAFT';
          assertEncodable(font, text);
          var size = opts.fontSize || 48;
          var w = font.widthOfTextAtSize(text, size);
          var h = size;
          targets.forEach(function (i) {
            var page = doc.getPage(i);
            var frame = visualFrame(page);
            var pw = frame.width;
            var ph = frame.height;
            var place = rotatedPlacement(opts.position, pw, ph, w, h, margin, opts.rotation);
            var at = frame.point(place.x, place.y);
            page.drawText(text, {
              x: at.x,
              y: at.y,
              size: size,
              font: font,
              color: pdfLib.rgb(0, 0, 0),
              rotate: pdfLib.degrees(place.rotation + frame.angle),
              opacity: opts.opacity
            });
          });
          return saveDoc(doc);
        });
    });
  };

  /**
   * Stamp page numbers onto selected pages.
   * opts: { start, position, fontSize, format, pages }
   * format may contain {n} and {total} placeholders.
   */
  ops.addPageNumbers = function (bytes, opts) {
    var pdfLib = global.PDFLib;
    return loadDoc(bytes).then(function (doc) {
      var total = doc.getPageCount();
      var targets = opts.pages == null ? doc.getPageIndices() : opts.pages.map(function (p) { return p - 1; });
      var margin = 18;
      return doc.embedFont(pdfLib.StandardFonts.Helvetica).then(function (font) {
        targets.forEach(function (i) {
          var n = (opts.start || 0) + i;
          var text = String(opts.format || '{n}')
            .replace(/\{n\}/g, String(n))
            .replace(/\{total\}/g, String(total));
          assertEncodable(font, text);
          var size = opts.fontSize || 12;
          var w = font.widthOfTextAtSize(text, size);
          var page = doc.getPage(i);
          var frame = visualFrame(page);
          var pw = frame.width;
          var ph = frame.height;
          var pos = opts.position || 'bottom-center';
          var top = pos.indexOf('top') >= 0;
          var col = pos.indexOf('left') >= 0 ? 'left' : (pos.indexOf('right') >= 0 ? 'right' : 'center');
          var x = col === 'left' ? margin : (col === 'right' ? pw - w - margin : (pw - w) / 2);
          var y = top ? ph - size - margin : margin;
          var at = frame.point(x, y);
          page.drawText(text, {
            x: at.x,
            y: at.y,
            size: size,
            font: font,
            color: pdfLib.rgb(0, 0, 0),
            rotate: pdfLib.degrees(frame.angle)
          });
        });
        return saveDoc(doc);
      });
    });
  };

  /** Structural re-save (compression level "low"). */
  ops.reSave = function (bytes) {
    return loadDoc(bytes).then(saveDoc);
  };

  /* ---------------------------------------------------------------
   * Exports (work in window and in a worker)
   * ------------------------------------------------------------- */

  global.ThrashLibs = libs;
  global.ThrashOps = Object.assign({
    parseRanges: parseRanges,
    parseRangeGroups: parseRangeGroups,
    flattenGroups: flattenGroups,
    resolvePages: resolvePages,
    PAGE_SIZES: PAGE_SIZES
  }, ops);
})(typeof self !== 'undefined' ? self : this);
