/*
 * Thrash PDF — worker.js
 * Runs pdf-lib based operations (ThrashOps) off the main thread so the
 * interface stays responsive. pdf-lib and the operations module are the
 * same files the page uses — bundled locally, no CDN, no DOM access here.
 */
importScripts('../vendor/pdf-lib.min.js', './pdf-operations.js');

self.onmessage = function (event) {
  var msg = event.data || {};
  var op = self.ThrashOps && self.ThrashOps[msg.op];
  if (typeof op !== 'function') {
    self.postMessage({ id: msg.id, ok: false, error: 'Unknown operation: ' + msg.op });
    return;
  }
  Promise.resolve()
    .then(function () {
      return op.apply(null, msg.args || []);
    })
    .then(function (result) {
      self.postMessage({ id: msg.id, ok: true, result: result });
    })
    .catch(function (err) {
      self.postMessage({
        id: msg.id,
        ok: false,
        error: String((err && err.message) || err)
      });
    });
};
