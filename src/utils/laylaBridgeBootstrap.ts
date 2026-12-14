/**
 * Generates the self-contained WebView bootstrap script injected into the `<head>` of
 * sandboxed Layla mini-apps. Provides:
 * 1) `window.ReactNativeWebView.postMessage(...)` transport over `window.parent.postMessage`
 * 2) Bundled relative-asset `fetch` resolution via `__koraLaylaAsset`
 * 3) `@layla-network/sdk`-compatible `window.layla` (`LaylaSDK`, `Layla`, errors)
 */
export function buildLaylaBootstrapScript(options: {
  bundledPaths: string[];
  packId?: string;
  staticBaseUrl?: string;
}): string {
  const safePathsJson = JSON.stringify(options.bundledPaths || []).replace(/<\/script/gi, '<\\/script');
  const safePackIdJson = JSON.stringify(options.packId || '').replace(/<\/script/gi, '<\\/script');
  const normalizedStaticBase = options.staticBaseUrl
    ? (options.staticBaseUrl.endsWith('/') ? options.staticBaseUrl : `${options.staticBaseUrl}/`)
    : '';
  const safeStaticBaseJson = JSON.stringify(normalizedStaticBase).replace(/<\/script/gi, '<\\/script');

  const script = `
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  if (window.__koraLaylaBootstrapped) return;
  window.__koraLaylaBootstrapped = true;

  if (!window.ReactNativeWebView) {
    window.ReactNativeWebView = {
      postMessage: function (message) {
        window.parent.postMessage(
          { __koraLaylaBridge: true, payload: String(message) },
          '*'
        );
      }
    };
  }

  /* ---- Bundled & static-base asset fetch + Worker shim ---- */
  var packId = ${safePackIdJson};
  var staticBaseUrl = ${safeStaticBaseJson};
  var bundledPaths = ${safePathsJson};
  var bundledLookup = Object.create(null);
  for (var bpIdx = 0; bpIdx < bundledPaths.length; bpIdx++) {
    var bp = String(bundledPaths[bpIdx] || '').replace(/^\\.\\//, '').replace(/^\\//, '');
    if (bp) {
      bundledLookup[bp] = bp;
      bundledLookup[bp.toLowerCase()] = bp;
    }
  }

  function buildIdbBlobHelperSource() {
    return [
      'function __koraGetHeader(headers, name) {',
      '  if (!headers) return null;',
      '  if (typeof headers.get === "function") return headers.get(name);',
      '  var target = name.toLowerCase();',
      '  var keys = Object.keys(headers);',
      '  for (var i = 0; i < keys.length; i++) {',
      '    if (keys[i].toLowerCase() === target) return headers[keys[i]];',
      '  }',
      '  return null;',
      '}',
      'function __koraReadIdbPrivateResponse(pId, relPath, init) {',
      '  if (!pId || !relPath || typeof indexedDB === "undefined") return Promise.resolve(null);',
      '  return new Promise(function (resolve) {',
      '    var req;',
      '    try { req = indexedDB.open("kora_layla_miniapps_v1", 2); } catch (_) { resolve(null); return; }',
      '    req.onerror = function () { resolve(null); };',
      '    req.onsuccess = function () {',
      '      var db = req.result;',
      '      try {',
      '        if (!db.objectStoreNames.contains("private_files")) { db.close(); resolve(null); return; }',
      '        var tx = db.transaction("private_files", "readonly");',
      '        var getReq = tx.objectStore("private_files").get(pId + ":" + relPath);',
      '        getReq.onerror = function () { db.close(); resolve(null); };',
      '        getReq.onsuccess = function () {',
      '          var rec = getReq.result;',
      '          db.close();',
      '          if (!rec) { resolve(null); return; }',
      '          var mime = rec.mime || "application/octet-stream";',
      '          var blob = rec.blob || (rec.bytes ? new Blob([rec.bytes], { type: mime }) : null);',
      '          if (!blob) { resolve(null); return; }',
      '          var rangeHdr = __koraGetHeader(init && init.headers, "range");',
      '          if (rangeHdr && /^bytes=\\d+-\\d*$/i.test(String(rangeHdr).trim())) {',
      '            var m = /^bytes=(\\d+)-(\\d*)$/i.exec(String(rangeHdr).trim());',
      '            var start = Number(m[1]);',
      '            var end = m[2] ? Math.min(Number(m[2]), blob.size - 1) : (blob.size - 1);',
      '            if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < blob.size) {',
      '              var slice = blob.slice(start, end + 1, mime);',
      '              resolve(new Response(slice, {',
      '                status: 206,',
      '                headers: {',
      '                  "Content-Type": mime,',
      '                  "Content-Length": String(slice.size),',
      '                  "Content-Range": "bytes " + start + "-" + end + "/" + blob.size',
      '                }',
      '              }));',
      '              return;',
      '            }',
      '          }',
      '          resolve(new Response(blob, {',
      '            status: 200,',
      '            headers: {',
      '              "Content-Type": mime,',
      '              "Content-Length": String(blob.size)',
      '            }',
      '          }));',
      '        };',
      '      } catch (_) {',
      '        try { db.close(); } catch (__) {}',
      '        resolve(null);',
      '      }',
      '    };',
      '  });',
      '}'
    ].join('\\n');
  }

  var assetReqSeq = 0;
  var pendingAssets = Object.create(null);
  window.addEventListener('message', function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== 'object' || d.__koraLaylaAssetResponse !== true) return;
    var entry = pendingAssets[d.requestId];
    if (!entry) return;
    delete pendingAssets[d.requestId];
    if (!d.ok) {
      entry.reject(new Error(d.error || 'Failed to load bundled asset'));
      return;
    }
    try {
      var bytes;
      if (d.buffer instanceof ArrayBuffer) {
        bytes = new Uint8Array(d.buffer);
      } else {
        var bin = atob(d.base64 || '');
        bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      }
      entry.resolve(new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': d.mime || 'application/octet-stream' }
      }));
    } catch (err) {
      entry.reject(err);
    }
  });

  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    if (staticBaseUrl && packId) {
      var __readIdbFn = new Function(buildIdbBlobHelperSource() + '; return __koraReadIdbPrivateResponse;')();
      window.fetch = function (input, init) {
        try {
          var rawUrl = typeof input === 'string'
            ? input
            : (input && typeof input.url === 'string' ? input.url : '');
          if (rawUrl && !/^(?:data:|blob:|about:)/i.test(rawUrl)) {
            var resolvedHref = new URL(rawUrl, document.baseURI || staticBaseUrl).href;
            if (resolvedHref.indexOf(staticBaseUrl) === 0) {
              var relPath = decodeURIComponent(resolvedHref.slice(staticBaseUrl.length).split(/[?#]/)[0]).replace(/^\\/+/, '');
              if (relPath) {
                return __readIdbFn(packId, relPath, init).then(function (idbResp) {
                  return idbResp || origFetch(input, init);
                }).catch(function () {
                  return origFetch(input, init);
                });
              }
            }
          }
        } catch (_) {}
        return origFetch(input, init);
      };
    } else if (bundledPaths.length > 0) {
      window.fetch = function (input, init) {
        try {
          var rawUrl = typeof input === 'string'
            ? input
            : (input && typeof input.url === 'string' ? input.url : '');
          if (rawUrl && !/^(?:https?:|data:|blob:|about:)/i.test(rawUrl)) {
            var cleanPath = rawUrl.split(/[?#]/)[0].replace(/^\\.\\//, '').replace(/^\\//, '');
            var matched = bundledLookup[cleanPath] || bundledLookup[cleanPath.toLowerCase()];
            if (matched) {
              var reqId = 'asset-' + (++assetReqSeq);
              return new Promise(function (resolve, reject) {
                pendingAssets[reqId] = { resolve: resolve, reject: reject };
                window.parent.postMessage({
                  __koraLaylaAsset: true,
                  requestId: reqId,
                  path: matched
                }, '*');
              });
            }
          }
        } catch (_) {}
        return origFetch(input, init);
      };
    }
  }

  if (staticBaseUrl && packId && typeof window.Worker === 'function') {
    var OrigWorker = window.Worker;
    var WrappedWorker = function (scriptURL, workerOpts) {
      try {
        var resolvedWorkerUrl = new URL(String(scriptURL), document.baseURI || staticBaseUrl).href;
        if (workerOpts && workerOpts.type === 'module' && resolvedWorkerUrl.indexOf(staticBaseUrl) === 0) {
          var workerAssetsBase = resolvedWorkerUrl.slice(0, resolvedWorkerUrl.lastIndexOf('/') + 1);
          var workerSource = [
            buildIdbBlobHelperSource(),
            'const __packId = ' + JSON.stringify(packId) + ';',
            'const __staticBase = ' + JSON.stringify(staticBaseUrl) + ';',
            'const __workerUrl = ' + JSON.stringify(resolvedWorkerUrl) + ';',
            'const __assetsBase = ' + JSON.stringify(workerAssetsBase) + ';',
            'const __blobHref = self.location.href;',
            'const __OrigURL = self.URL;',
            'function __KoraURL(url, base) {',
            '  if (base !== undefined) {',
            '    const bStr = String(base);',
            '    if (bStr === __blobHref || bStr.indexOf("blob:") === 0) {',
            '      return new __OrigURL(url, __workerUrl);',
            '    }',
            '    return new __OrigURL(url, base);',
            '  }',
            '  if (String(url) === __blobHref) return new __OrigURL(__workerUrl);',
            '  return new __OrigURL(url);',
            '}',
            '__KoraURL.prototype = __OrigURL.prototype;',
            '__KoraURL.createObjectURL = __OrigURL.createObjectURL.bind(__OrigURL);',
            '__KoraURL.revokeObjectURL = __OrigURL.revokeObjectURL.bind(__OrigURL);',
            'if (typeof __OrigURL.canParse === "function") {',
            '  __KoraURL.canParse = function (url, base) {',
            '    if (base !== undefined && (String(base) === __blobHref || String(base).indexOf("blob:") === 0)) {',
            '      return __OrigURL.canParse(url, __workerUrl);',
            '    }',
            '    return __OrigURL.canParse(url, base);',
            '  };',
            '}',
            'self.URL = __KoraURL;',
            'if (!self.crossOriginIsolated) {',
            '  try {',
            '    Object.defineProperty(self, "SharedArrayBuffer", {',
            '      value: undefined,',
            '      configurable: true,',
            '      writable: true',
            '    });',
            '  } catch (_) {}',
            '}',
            'const __reportWorkerDiag = function (level, err) {',
            '  try {',
            '    const msg = err && typeof err === "object" ? (err.message || String(err)) : String(err || "Unknown worker error");',
            '    const stack = err && typeof err === "object" && err.stack ? String(err.stack) : "";',
            '    self.postMessage({ __koraWorkerDiag: true, level: level, message: msg, stack: stack });',
            '  } catch (_) {}',
            '};',
            'self.addEventListener("error", function (ev) {',
            '  __reportWorkerDiag("error", ev && (ev.error || ev.message || "Worker error"));',
            '});',
            'self.addEventListener("unhandledrejection", function (ev) {',
            '  __reportWorkerDiag("error", ev && ev.reason ? ev.reason : "Unhandled rejection in ML worker");',
            '});',
            'const __origFetch = self.fetch.bind(self);',
            'self.fetch = function (input, init) {',
            '  try {',
            '    const rawUrl = typeof input === "string" ? input : (input && typeof input.url === "string" ? input.url : "");',
            '    if (rawUrl && !/^(?:data:|blob:|about:)/i.test(rawUrl)) {',
            '      const resolvedHref = new __OrigURL(rawUrl, __workerUrl).href;',
            '      if (resolvedHref.startsWith(__staticBase)) {',
            '        const relPath = decodeURIComponent(resolvedHref.slice(__staticBase.length).split(/[?#]/)[0]).replace(/^\\/+/, "");',
            '        if (relPath) {',
            '          return __koraReadIdbPrivateResponse(__packId, relPath, init).then((r) => r || __origFetch(resolvedHref, init)).catch(() => __origFetch(resolvedHref, init));',
            '        }',
            '      }',
            '      if (typeof input === "string" && !/^(?:https?:)/i.test(rawUrl)) {',
            '        return __origFetch(resolvedHref, init);',
            '      }',
            '    }',
            '  } catch (_) {}',
            '  return __origFetch(input, init);',
            '};',
            'const __queued = [];',
            'let __ready = false;',
            'const __earlyHandler = (ev) => { if (!__ready) __queued.push(ev); };',
            'self.addEventListener("message", __earlyHandler);',
            'try {',
            '  await import(' + JSON.stringify(resolvedWorkerUrl) + ');',
            '  try {',
            '    if (self.ort && self.ort.env && self.ort.env.wasm) {',
            '      self.ort.env.wasm.numThreads = 1;',
            '      self.ort.env.wasm.proxy = false;',
            '      if (!self.ort.env.wasm.wasmPaths) self.ort.env.wasm.wasmPaths = __assetsBase;',
            '    }',
            '  } catch (_) {}',
            '} catch (importErr) {',
            '  __reportWorkerDiag("error", importErr);',
            '  const errText = importErr && importErr.message ? importErr.message : String(importErr || "Worker module load failed");',
            '  __ready = true;',
            '  self.removeEventListener("message", __earlyHandler);',
            '  for (const ev of __queued) {',
            '    if (ev && ev.data && ev.data.id !== undefined) {',
            '      self.postMessage({ id: ev.data.id, type: "error", message: errText });',
            '    }',
            '  }',
            '  throw importErr;',
            '}',
            '__ready = true;',
            'self.removeEventListener("message", __earlyHandler);',
            'for (const ev of __queued) {',
            '  if (typeof self.onmessage === "function") self.onmessage(ev);',
            '  else self.dispatchEvent(new MessageEvent("message", { data: ev.data }));',
            '}'
          ].join('\\n');
          var workerBlobUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
          var realWorker = new OrigWorker(workerBlobUrl, workerOpts);
          var lastWorkerDiagMsg = '';
          realWorker.addEventListener('message', function (ev) {
            var d = ev && ev.data;
            if (!d || typeof d !== 'object' || d.__koraWorkerDiag !== true) return;
            lastWorkerDiagMsg = String(d.message || '');
            if (d.level === 'error') {
              console.error('[KORA Layla Worker]', lastWorkerDiagMsg, d.stack || '');
            } else {
              console.warn('[KORA Layla Worker]', lastWorkerDiagMsg);
            }
            try {
              window.parent.postMessage({
                __koraLaylaWorkerDiag: true,
                packId: packId,
                level: d.level || 'error',
                message: lastWorkerDiagMsg,
                stack: d.stack || ''
              }, '*');
            } catch (_) {}
          });
          realWorker.addEventListener('error', function (ev) {
            var msg = (ev && ev.message) || lastWorkerDiagMsg || 'ML worker crashed';
            console.error('[KORA Layla Worker onerror]', msg, ev);
            try {
              window.parent.postMessage({
                __koraLaylaWorkerDiag: true,
                packId: packId,
                level: 'error',
                message: msg,
                stack: ''
              }, '*');
            } catch (_) {}
          });
          return realWorker;
        }
      } catch (_) {}
      return new OrigWorker(scriptURL, workerOpts);
    };
    WrappedWorker.prototype = OrigWorker.prototype;
    window.Worker = WrappedWorker;
  }

  /* ---- KORA Gallery <-> <input type="file" accept="image/*"> Chooser Bridge ---- */
  if (typeof HTMLInputElement !== 'undefined' && HTMLInputElement.prototype) {
    var origInputClick = HTMLInputElement.prototype.click;
    var galleryInputSeq = 0;
    var pendingGalleryInputs = Object.create(null);

    function injectFileIntoInput(targetInput, dataUrl, fileName, mimeType) {
      if (!targetInput) return false;
      try {
        var cleanUrl = String(dataUrl || '');
        var commaIdx = cleanUrl.indexOf(',');
        if (commaIdx === -1) return false;
        var header = cleanUrl.slice(0, commaIdx);
        var b64 = cleanUrl.slice(commaIdx + 1);
        var detectedMime = mimeType || 'image/png';
        var m = /data:([^;]+);/i.exec(header);
        if (m && m[1]) detectedMime = m[1];
        var bin = atob(b64);
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var safeName = fileName || ('kora_gallery.' + (detectedMime.split('/')[1] || 'png'));
        var file = new File([bytes], safeName, { type: detectedMime });
        var dt = new DataTransfer();
        dt.items.add(file);
        targetInput.files = dt.files;
        if (targetInput._valueTracker && typeof targetInput._valueTracker.setValue === 'function') {
          targetInput._valueTracker.setValue('');
        }
        targetInput.dispatchEvent(new Event('input', { bubbles: true }));
        targetInput.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch (err) {
        console.error('[KORA Gallery Bridge] Failed to inject image:', err);
        return false;
      }
    }

    window.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || typeof d !== 'object' || d.__koraLaylaGalleryImageSelected !== true) return;
      var target = (d.requestId && pendingGalleryInputs[d.requestId]) ||
        window.__koraLastImageInput ||
        document.querySelector('input[type="file"][accept*="image"], input[type="file"]');
      if (d.requestId) delete pendingGalleryInputs[d.requestId];
      if (target && d.dataUrl) {
        injectFileIntoInput(target, d.dataUrl, d.fileName, d.mimeType);
      }
    });

    function showImageSourceChooser(targetInput) {
      var old = document.getElementById('__kora_img_picker_overlay');
      if (old && old.parentNode) old.parentNode.removeChild(old);

      var overlay = document.createElement('div');
      overlay.id = '__kora_img_picker_overlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.85);display:flex;align-items:flex-end;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;';

      var card = document.createElement('div');
      card.style.cssText = 'width:100%;max-width:380px;background:#0F1218;border:1px solid rgba(255,255,255,0.14);border-radius:20px;padding:16px;color:#F8FAFC;box-shadow:0 20px 50px rgba(0,0,0,0.65);display:flex;flex-direction:column;gap:10px;';

      var title = document.createElement('div');
      title.textContent = '이미지 가져오기';
      title.style.cssText = 'font-size:14px;font-weight:700;color:#FFFFFF;margin-bottom:2px;';
      card.appendChild(title);

      var btnGallery = document.createElement('button');
      btnGallery.type = 'button';
      btnGallery.textContent = '🖼️ KORA 갤러리에서 선택';
      btnGallery.style.cssText = 'width:100%;height:42px;border-radius:12px;border:1px solid rgba(59,158,255,0.5);background:rgba(59,158,255,0.2);color:#7CC4FF;font-size:13px;font-weight:600;cursor:pointer;';
      btnGallery.onclick = function () {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        var reqId = 'layla-gal-' + (++galleryInputSeq);
        pendingGalleryInputs[reqId] = targetInput;
        window.parent.postMessage({
          __koraLaylaPickGalleryImage: true,
          requestId: reqId
        }, '*');
      };
      card.appendChild(btnGallery);

      var btnDevice = document.createElement('button');
      btnDevice.type = 'button';
      btnDevice.textContent = '📁 기기 파일 탐색기';
      btnDevice.style.cssText = 'width:100%;height:42px;border-radius:12px;border:1px solid rgba(255,255,255,0.15);background:rgba(255,255,255,0.07);color:#E2E8F0;font-size:13px;font-weight:600;cursor:pointer;';
      btnDevice.onclick = function () {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        origInputClick.call(targetInput);
      };
      card.appendChild(btnDevice);

      var btnCancel = document.createElement('button');
      btnCancel.type = 'button';
      btnCancel.textContent = '취소';
      btnCancel.style.cssText = 'width:100%;height:36px;border-radius:10px;border:none;background:transparent;color:#94A3B8;font-size:12px;font-weight:600;cursor:pointer;';
      btnCancel.onclick = function () {
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      };
      card.appendChild(btnCancel);

      overlay.onclick = function (ev) {
        if (ev.target === overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
      };
      overlay.appendChild(card);
      document.body.appendChild(overlay);
    }

    HTMLInputElement.prototype.click = function () {
      try {
        if (
          this &&
          this.type === 'file' &&
          !this.__koraBypassPicker &&
          (!this.accept || /image/i.test(this.accept))
        ) {
          window.__koraLastImageInput = this;
          showImageSourceChooser(this);
          return;
        }
      } catch (_) {}
      return origInputClick.apply(this, arguments);
    };
  }

  /* ---- Errors ---- */
  class LaylaError extends Error {
    constructor(message) {
      super(message);
      this.name = 'LaylaError';
    }
  }
  class LaylaBridgeUnavailableError extends LaylaError {
    constructor(message) {
      super(message || 'Layla WebView bridge is unavailable. Run inside Layla or KORA mini-app runner.');
      this.name = 'LaylaBridgeUnavailableError';
    }
  }
  class LaylaAbortError extends LaylaError {
    constructor(message) {
      super(message || 'Aborted');
      this.name = 'LaylaAbortError';
    }
  }

  class Deferred {
    constructor() {
      var self = this;
      this.promise = new Promise(function (resolve, reject) {
        self.resolve = resolve;
        self.reject = reject;
      });
    }
  }

  /* ---- Low-level per-lane bridge ---- */
  class LaylaBridge {
    static shared() {
      if (!LaylaBridge._instance) LaylaBridge._instance = new LaylaBridge();
      return LaylaBridge._instance;
    }
    constructor() {
      this.lanes = new Map();
      this.inflight = new Map();
      this.listening = false;
      this.idSeq = 0;
      this.onWindowMessage = this.onWindowMessage.bind(this);
    }
    genId() {
      this.idSeq += 1;
      return 'req-' + this.idSeq;
    }
    lane(key) {
      var l = this.lanes.get(key);
      if (!l) {
        l = { queue: [], active: null };
        this.lanes.set(key, l);
      }
      return l;
    }
    ensureListening() {
      if (this.listening) return;
      window.addEventListener('message', this.onWindowMessage);
      this.listening = true;
    }
    enqueue(job) {
      this.ensureListening();
      if (!job.id) job.id = this.genId();
      var l = this.lane(job.laneKey);
      if (l.active) {
        l.queue.push(job);
        return;
      }
      l.active = job;
      this.inflight.set(job.id, job);
      this.send(job);
    }
    cancel(sink) {
      var activeEntry = null;
      this.lanes.forEach(function (l) {
        if (l.active && l.active.sink === sink) activeEntry = { lane: l, job: l.active };
      });
      if (activeEntry) {
        var msg = activeEntry.job.sink.cancelMessage ? activeEntry.job.sink.cancelMessage() : null;
        if (msg) this.post(msg, activeEntry.job.id);
        return;
      }
      this.lanes.forEach(function (l) {
        l.queue = l.queue.filter(function (j) { return j.sink !== sink; });
      });
    }
    finishJob(job) {
      if (job.id) this.inflight.delete(job.id);
      var l = this.lanes.get(job.laneKey);
      if (!l) return;
      if (l.active === job) l.active = null;
      if (!l.active && l.queue.length === 0) {
        this.lanes.delete(job.laneKey);
      }
      this.pump(job.laneKey);
    }
    pump(laneKey) {
      var l = this.lanes.get(laneKey);
      if (!l || l.active) return;
      var next = l.queue.shift();
      if (!next) {
        if (l.queue.length === 0) this.lanes.delete(laneKey);
        return;
      }
      if (next.sink.isClosed()) {
        this.pump(laneKey);
        return;
      }
      l.active = next;
      if (next.id) this.inflight.set(next.id, next);
      this.send(next);
    }
    send(job) {
      if (!this.post(job.message, job.id)) {
        if (job.id) this.inflight.delete(job.id);
        var l = this.lanes.get(job.laneKey);
        if (l && l.active === job) l.active = null;
        job.sink.fail(new LaylaBridgeUnavailableError());
        this.pump(job.laneKey);
      }
    }
    post(message, id) {
      if (!window.ReactNativeWebView) return false;
      var wire = id ? Object.assign({}, message, { id: id }) : message;
      window.ReactNativeWebView.postMessage(JSON.stringify(wire));
      return true;
    }
    onWindowMessage(messageEvent) {
      if (!messageEvent || typeof messageEvent.data !== 'string') return;
      var parsed;
      try {
        parsed = JSON.parse(messageEvent.data);
      } catch (_) {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || !parsed.event) return;
      var job = parsed.id ? this.inflight.get(parsed.id) : undefined;
      if (job) {
        if (parsed.event === 'on_error') {
          var errMsg = (parsed.data && parsed.data.message) ? parsed.data.message : 'Unknown error';
          job.sink.fail(new LaylaError(errMsg));
          this.finishJob(job);
          return;
        }
        var done = job.sink.accept(parsed);
        if (done) this.finishJob(job);
        return;
      }
      if (parsed.event === 'on_error') {
        if (parsed.id) return;
        var activeJobs = [];
        this.lanes.forEach(function (l) { if (l.active) activeJobs.push(l.active); });
        for (var i = 0; i < activeJobs.length; i++) {
          activeJobs[i].sink.fail(new LaylaError((parsed.data && parsed.data.message) || 'Unknown error'));
          this.finishJob(activeJobs[i]);
        }
        return;
      }
      var lanesSnapshot = [];
      this.lanes.forEach(function (l) { if (l.active) lanesSnapshot.push(l.active); });
      for (var k = 0; k < lanesSnapshot.length; k++) {
        var activeJob = lanesSnapshot[k];
        if (activeJob.sink.accept(parsed)) {
          this.finishJob(activeJob);
        }
      }
    }
  }
  LaylaBridge._instance = null;

  function oneShot(message, responseEvent, extract, signal, cancelMessage) {
    return new Promise(function (resolve, reject) {
      var closed = false;
      var sink = null;
      var onAbort = function () {
        if (closed) return;
        closed = true;
        cleanup();
        reject(new LaylaAbortError());
        if (sink) LaylaBridge.shared().cancel(sink);
      };
      var cleanup = function () {
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      if (signal && signal.aborted) {
        reject(new LaylaAbortError());
        return;
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      sink = {
        accept: function (ev) {
          if (ev.event !== responseEvent) return false;
          if (closed) return true;
          closed = true;
          cleanup();
          try {
            resolve(extract(ev));
          } catch (err) {
            reject(err);
          }
          return true;
        },
        fail: function (err) {
          if (closed) return;
          closed = true;
          cleanup();
          reject(err);
        },
        isClosed: function () { return closed; },
        cancelMessage: cancelMessage
      };

      LaylaBridge.shared().enqueue({
        message: message,
        sink: sink,
        laneKey: responseEvent
      });
    });
  }

  /* ---- Execution Context cache ---- */
  var cachedExecutionContext = null;
  var inFlightExecutionContext = null;
  function withAbort(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(new LaylaAbortError());
    return new Promise(function (resolve, reject) {
      var onAbort = function () { reject(new LaylaAbortError()); };
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(resolve, reject).finally(function () {
        signal.removeEventListener('abort', onAbort);
      });
    });
  }
  function getExecutionContextShared(signal) {
    if (cachedExecutionContext) return withAbort(Promise.resolve(cachedExecutionContext), signal);
    if (!inFlightExecutionContext) {
      var req = oneShot(
        { cmd: 'get_execution_context', data: null },
        'on_get_execution_context_response',
        function (ev) { return ev.data; }
      ).then(function (ctx) {
        cachedExecutionContext = ctx;
        inFlightExecutionContext = null;
        return ctx;
      }, function (err) {
        inFlightExecutionContext = null;
        throw err;
      });
      req.catch(function () {});
      inFlightExecutionContext = req;
    }
    return withAbort(inFlightExecutionContext, signal);
  }

  /* ---- ChatCompletionStream & <think>/<tool_call> parser ---- */
  var THINK_OPEN = '<think>';
  var THINK_CLOSE = '</think>';
  var TOOL_OPEN = '<tool_call>';
  var TOOL_CLOSE = '</tool_call>';
  function isPotentialTag(val, tags) {
    for (var i = 0; i < tags.length; i++) {
      if (tags[i].indexOf(val) === 0 && val.length < tags[i].length) return true;
    }
    return false;
  }
  function parseToolCallBlock(raw) {
    try {
      var obj = JSON.parse(String(raw || '').trim());
      if (!obj || typeof obj.name !== 'string' || !obj.name) return null;
      var args = typeof obj.arguments === 'string'
        ? obj.arguments
        : JSON.stringify(obj.arguments === undefined ? {} : obj.arguments);
      return {
        id: typeof obj.tool_call_id === 'string' ? obj.tool_call_id : (typeof obj.id === 'string' ? obj.id : ''),
        name: obj.name,
        arguments: args
      };
    } catch (_) {
      return null;
    }
  }

  class ChatCompletionStream {
    constructor(model) {
      this.id = 'chatcmpl-layla-' + Date.now() + '-' + Math.floor(Math.random() * 1e6);
      this.created = Math.floor(Date.now() / 1000);
      this.model = model || 'layla';
      this.buffer = [];
      this.resolvers = [];
      this.rejectors = [];
      this.rawSnapshot = '';
      this.contentSnapshot = '';
      this.reasoningSnapshot = '';
      this.pendingTag = '';
      this.inReasoning = false;
      this.inToolCall = false;
      this.toolCallBuffer = '';
      this.toolCallsSnapshot = [];
      this.spaceAfterToolCall = null;
      this.ended = false;
      this.closed = false;
      this.failure = null;
      this.listeners = Object.create(null);
      this.finalDeferred = new Deferred();
      this.finalDeferred.promise.catch(function () {});
    }
    on(event, listener) {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event].push(listener);
      return this;
    }
    off(event, listener) {
      var ls = this.listeners[event];
      if (ls) this.listeners[event] = ls.filter(function (l) { return l !== listener; });
      return this;
    }
    emit(event) {
      var ls = this.listeners[event];
      if (!ls) return;
      var args = Array.prototype.slice.call(arguments, 1);
      var copy = ls.slice();
      for (var i = 0; i < copy.length; i++) {
        try { copy[i].apply(null, args); } catch (_) {}
      }
    }
    accept(ev) {
      if (ev.event === 'on_message') {
        var d = ev.data || { msg: '', delta: '' };
        this.handleDelta(d.delta || '', d.msg || '');
        return false;
      }
      if (ev.event === 'on_message_end') {
        this.handleEnd();
        return true;
      }
      return false;
    }
    fail(err) {
      if (this.closed) return;
      this.failure = err;
      this.closed = true;
      while (this.rejectors.length) {
        this.rejectors.shift()(err);
        this.resolvers.shift();
      }
      this.emit('error', err);
      this.finalDeferred.reject(err);
    }
    isClosed() { return this.closed; }
    cancelMessage() { return { cmd: 'cancel' }; }
    abort(reason) {
      if (this.closed) return;
      var err = reason instanceof Error ? reason : new LaylaAbortError();
      this.fail(err);
      LaylaBridge.shared().cancel(this);
    }
    resolveRawDelta(delta, snapshot) {
      if (snapshot) {
        var rawDelta = snapshot.indexOf(this.rawSnapshot) === 0
          ? snapshot.slice(this.rawSnapshot.length)
          : delta;
        this.rawSnapshot = snapshot;
        return rawDelta || delta;
      }
      this.rawSnapshot += delta;
      return delta;
    }
    handleDelta(delta, snapshot) {
      if (this.closed) return;
      var rawDelta = this.resolveRawDelta(delta, snapshot);
      this.emitParsed(this.parseTaggedDelta(rawDelta, false));
    }
    handleEnd() {
      if (this.closed) return;
      this.emitParsed(this.parseTaggedDelta('', true));
      var finalChunk = this.makeChunk({}, this.finishReason());
      this.pushChunk(finalChunk);
      this.emit('chunk', finalChunk);
      this.ended = true;
      this.closed = true;
      while (this.resolvers.length) {
        this.resolvers.shift()({ value: undefined, done: true });
        this.rejectors.shift();
      }
      var completion = this.buildCompletion();
      this.emit('end');
      this.finalDeferred.resolve(completion);
    }
    parseTaggedDelta(delta, final) {
      var self = this;
      var content = '';
      var reasoning = '';
      var toolCalls = [];
      function append(val) {
        if (!val) return;
        if (self.inToolCall) { self.toolCallBuffer += val; return; }
        if (self.inReasoning) { reasoning += val; return; }
        if (self.spaceAfterToolCall !== null) {
          if (!/\\S/.test(val)) { self.spaceAfterToolCall += val; return; }
          content += self.spaceAfterToolCall;
          self.spaceAfterToolCall = null;
        }
        content += val;
      }
      var text = this.pendingTag + delta;
      this.pendingTag = '';
      var idx = 0;
      while (idx < text.length) {
        var tagStart = text.indexOf('<', idx);
        if (tagStart === -1) { append(text.slice(idx)); break; }
        append(text.slice(idx, tagStart));
        var remaining = text.slice(tagStart);
        if (this.inToolCall) {
          if (remaining.indexOf(TOOL_CLOSE) === 0) {
            var call = this.closeToolCall();
            if (call) toolCalls.push(call);
            idx = tagStart + TOOL_CLOSE.length;
            continue;
          }
          if (!final && isPotentialTag(remaining, [TOOL_CLOSE])) {
            this.pendingTag = remaining;
            break;
          }
          append('<');
          idx = tagStart + 1;
          continue;
        }
        if (remaining.indexOf(TOOL_OPEN) === 0) {
          this.spaceAfterToolCall = null;
          this.inToolCall = true;
          this.toolCallBuffer = '';
          idx = tagStart + TOOL_OPEN.length;
          continue;
        }
        if (remaining.indexOf(THINK_OPEN) === 0) {
          this.inReasoning = true;
          idx = tagStart + THINK_OPEN.length;
          continue;
        }
        if (remaining.indexOf(THINK_CLOSE) === 0) {
          this.inReasoning = false;
          idx = tagStart + THINK_CLOSE.length;
          continue;
        }
        if (!final && isPotentialTag(remaining, [THINK_OPEN, THINK_CLOSE, TOOL_OPEN])) {
          this.pendingTag = remaining;
          break;
        }
        append('<');
        idx = tagStart + 1;
      }
      if (final) {
        if (this.inToolCall) {
          var trailing = this.closeToolCall();
          if (trailing) toolCalls.push(trailing);
        }
        if (this.spaceAfterToolCall) {
          content += this.spaceAfterToolCall;
          this.spaceAfterToolCall = null;
        }
      }
      return { content: content, reasoning: reasoning, toolCalls: toolCalls };
    }
    closeToolCall() {
      var block = this.toolCallBuffer;
      this.toolCallBuffer = '';
      this.inToolCall = false;
      this.spaceAfterToolCall = '';
      var parsed = parseToolCallBlock(block);
      if (!parsed) return null;
      var index = this.toolCallsSnapshot.length;
      var call = {
        id: parsed.id,
        type: 'function',
        function: { name: parsed.name, arguments: parsed.arguments }
      };
      this.toolCallsSnapshot.push(call);
      return { index: index, id: call.id, type: call.type, function: call.function };
    }
    emitParsed(parsed) {
      this.contentSnapshot += parsed.content;
      this.reasoningSnapshot += parsed.reasoning;
      var chunkDelta = {};
      if (parsed.content) chunkDelta.content = parsed.content;
      if (parsed.reasoning) chunkDelta.reasoning = parsed.reasoning;
      if (parsed.toolCalls.length > 0) chunkDelta.tool_calls = parsed.toolCalls;
      if (!chunkDelta.content && !chunkDelta.reasoning && !chunkDelta.tool_calls) return;
      var chunk = this.makeChunk(chunkDelta, null);
      this.pushChunk(chunk);
      this.emit('chunk', chunk);
      if (parsed.content) this.emit('content', parsed.content, this.contentSnapshot);
      if (parsed.reasoning) this.emit('reasoning', parsed.reasoning, this.reasoningSnapshot);
      for (var i = 0; i < parsed.toolCalls.length; i++) {
        this.emit('toolCall', this.toolCallsSnapshot[parsed.toolCalls[i].index]);
      }
    }
    finishReason() {
      return this.toolCallsSnapshot.length > 0 ? 'tool_calls' : 'stop';
    }
    makeChunk(delta, finish) {
      return {
        id: this.id,
        object: 'chat.completion.chunk',
        created: this.created,
        model: this.model,
        choices: [{ index: 0, delta: delta, finish_reason: finish, logprobs: null }]
      };
    }
    buildCompletion() {
      var msg = { role: 'assistant', content: this.contentSnapshot, refusal: null };
      if (this.reasoningSnapshot) msg.reasoning = this.reasoningSnapshot;
      if (this.toolCallsSnapshot.length > 0) msg.tool_calls = this.toolCallsSnapshot;
      return {
        id: this.id,
        object: 'chat.completion',
        created: this.created,
        model: this.model,
        choices: [{ index: 0, message: msg, finish_reason: this.finishReason(), logprobs: null }]
      };
    }
    pushChunk(chunk) {
      if (this.resolvers.length) {
        this.resolvers.shift()({ value: chunk, done: false });
        this.rejectors.shift();
      } else {
        this.buffer.push(chunk);
      }
    }
    next() {
      var self = this;
      if (this.buffer.length) return Promise.resolve({ value: this.buffer.shift(), done: false });
      if (this.failure) return Promise.reject(this.failure);
      if (this.ended) return Promise.resolve({ value: undefined, done: true });
      return new Promise(function (resolve, reject) {
        self.resolvers.push(resolve);
        self.rejectors.push(reject);
      });
    }
    return() {
      this.abort(new LaylaAbortError('Stream consumer stopped'));
      return Promise.resolve({ value: undefined, done: true });
    }
    [Symbol.asyncIterator]() { return this; }
    finalChatCompletion() { return this.finalDeferred.promise; }
    finalContent() {
      return this.finalDeferred.promise.then(function (c) {
        return (c.choices[0] && c.choices[0].message && c.choices[0].message.content) || '';
      });
    }
  }

  /* ---- Base64 helpers for saveFile ---- */
  function bytesToBase64(bytes) {
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(bin);
  }
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var res = String(reader.result || '');
        var comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      };
      reader.onerror = function () { reject(reader.error || new Error('Failed to read Blob')); };
      reader.readAsDataURL(blob);
    });
  }
  var SAVE_PART_BYTES = 3 * 1024 * 1024;
  var PART_B64_CHARS = (SAVE_PART_BYTES / 3) * 4;

  /* ---- Resources ---- */
  class LaylaSDK {
    constructor(options) {
      this._options = options || {};
      var self = this;

      this.chat = {
        completions: {
          create: function (body) {
            var stream = self.chat.completions.stream(body);
            if (body && body.stream) return Promise.resolve(stream);
            return stream.finalChatCompletion();
          },
          stream: function (body) {
            var params = body || {};
            var stream = new ChatCompletionStream(params.model || 'layla');
            var signal = params.signal;
            if (signal && signal.aborted) {
              queueMicrotask(function () { stream.abort(new LaylaAbortError()); });
              return stream;
            }
            if (signal) {
              signal.addEventListener('abort', function () {
                stream.abort(new LaylaAbortError());
              }, { once: true });
            }
            var reqCopy = Object.assign({}, params);
            delete reqCopy.signal;
            reqCopy.stream = true;
            LaylaBridge.shared().enqueue({
              message: { cmd: 'send_message_v2', data: JSON.stringify(reqCopy) },
              sink: stream,
              laneKey: 'on_message_end'
            });
            return stream;
          }
        },
        getInferenceEngines: function (opts) {
          return oneShot(
            { cmd: 'get_inference_engines', data: null },
            'on_get_inference_engines_response',
            function (ev) { return (ev.data && ev.data.engines) || []; },
            opts && opts.signal
          );
        },
        setInferenceEngine: function (engineName, opts) {
          return oneShot(
            { cmd: 'set_inference_engine', data: { engineName: engineName } },
            'on_set_inference_engine_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        getChatSessions: function (characterId, offset, range, opts) {
          return oneShot(
            { cmd: 'get_chat_sessions', data: { character_id: characterId, offset: offset || 0, limit: range === undefined ? 10 : range } },
            'on_get_chat_sessions_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        getChatHistory: function (sessionId, offset, range, opts) {
          return oneShot(
            { cmd: 'get_chat_history', data: { session_id: sessionId, offset: offset || 0, limit: range === undefined ? 10 : range } },
            'on_get_chat_history_response',
            function (ev) { return (ev.data && ev.data.messages) || []; },
            opts && opts.signal
          );
        },
        saveChatMessage: function (message, opts) {
          return oneShot(
            { cmd: 'save_chat_message', data: message },
            'on_save_chat_message_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        }
      };

      var ctxListeners = {
        chatContextNewMessage: new Set(),
        chatContextSentimentUpdate: new Set(),
        chatContextStartedSpeaking: new Set(),
        chatContextFinishedSpeaking: new Set(),
        chatContextStartedThinking: new Set()
      };
      var ctxListening = false;
      var onCtxMsg = function (ev) {
        if (!ev || typeof ev.data !== 'string') return;
        var parsed;
        try { parsed = JSON.parse(ev.data); } catch (_) { return; }
        if (!parsed || !parsed.event) return;
        var map = {
          on_chat_context_new_message: 'chatContextNewMessage',
          on_chat_context_sentiment_update: 'chatContextSentimentUpdate',
          on_chat_context_started_speaking: 'chatContextStartedSpeaking',
          on_finished_speaking: 'chatContextFinishedSpeaking',
          on_chat_context_started_thinking: 'chatContextStartedThinking'
        };
        var key = map[parsed.event];
        if (!key || !ctxListeners[key]) return;
        ctxListeners[key].forEach(function (fn) {
          try { fn(parsed.data); } catch (_) {}
        });
      };

      this.contextual = {
        getExecutionContext: function (opts) {
          return getExecutionContextShared(opts && opts.signal);
        },
        sendOutOfBandMessage: function (message, opts) {
          var o = opts || {};
          return oneShot(
            {
              cmd: 'send_out_of_band_message',
              data: {
                message: message,
                image_base64: o.imageBase64,
                json_schema: o.jsonSchema
              }
            },
            'on_send_out_of_band_message_response',
            function (ev) { return ev.data && ev.data.msg; },
            o.signal,
            function () { return { cmd: 'cancel' }; }
          );
        },
        on: function (event, listener) {
          if (ctxListeners[event]) {
            ctxListeners[event].add(listener);
            if (!ctxListening) {
              window.addEventListener('message', onCtxMsg);
              ctxListening = true;
            }
          }
          return self.contextual;
        },
        off: function (event, listener) {
          if (ctxListeners[event]) ctxListeners[event].delete(listener);
          var total = 0;
          Object.keys(ctxListeners).forEach(function (k) { total += ctxListeners[k].size; });
          if (total === 0 && ctxListening) {
            window.removeEventListener('message', onCtxMsg);
            ctxListening = false;
          }
          return self.contextual;
        }
      };

      this.images = {
        getImageGenerationModels: function (opts) {
          return oneShot(
            { cmd: 'get_image_generation_models', data: null },
            'on_get_image_generation_models_response',
            function (ev) { return ev.data || []; },
            opts && opts.signal
          );
        },
        generateImage: function (prompt, onProgress, img2imgBase64, modelId, opts) {
          return new Promise(function (resolve, reject) {
            var o = opts || {};
            var closed = false;
            var sink = null;
            var onAbort = function () {
              if (closed) return;
              closed = true;
              cleanup();
              reject(new LaylaAbortError());
              if (sink) LaylaBridge.shared().cancel(sink);
            };
            var cleanup = function () {
              if (o.signal) o.signal.removeEventListener('abort', onAbort);
            };
            if (o.signal && o.signal.aborted) {
              queueMicrotask(onAbort);
              return;
            }
            if (o.signal) o.signal.addEventListener('abort', onAbort, { once: true });

            sink = {
              accept: function (ev) {
                if (closed) return ev.event === 'on_generate_image_response';
                if (ev.event === 'on_generate_image_progress' && ev.data) {
                  if (typeof onProgress === 'function') {
                    try {
                      onProgress(ev.data.status || '', ev.data.steps || 0, ev.data.total_steps || 0, {
                        phase: ev.data.phase || null,
                        phaseStep: ev.data.phase_step || 0,
                        phaseTotal: ev.data.phase_total || 0,
                        preview: ev.data.preview || null
                      });
                    } catch (_) {}
                  }
                  return false;
                }
                if (ev.event === 'on_generate_image_response') {
                  closed = true;
                  cleanup();
                  var data = ev.data || {};
                  if (data.model_id !== undefined && data.settings && typeof o.onGenerated === 'function') {
                    try { o.onGenerated({ modelId: data.model_id, settings: data.settings }); } catch (_) {}
                  }
                  resolve(data.image_data_base64 || null);
                  return true;
                }
                return false;
              },
              fail: function (err) {
                if (closed) return;
                closed = true;
                cleanup();
                reject(err);
              },
              isClosed: function () { return closed; },
              cancelMessage: function () { return { cmd: 'cancel' }; }
            };

            LaylaBridge.shared().enqueue({
              message: {
                cmd: 'generate_image',
                data: {
                  prompt: prompt,
                  img2img_base64: img2imgBase64,
                  model_id: modelId,
                  reference_images: o.referenceImages,
                  negative_prompt: o.negativePrompt,
                  width: o.width,
                  height: o.height,
                  steps: o.steps,
                  cfg: o.cfg,
                  seed: o.seed,
                  scheduler: o.scheduler,
                  denoise_strength: o.denoiseStrength,
                  mask_base64: o.mask,
                  use_gpu: o.useGpu,
                  show_preview: o.showPreview,
                  upscale: o.upscale
                }
              },
              sink: sink,
              laneKey: 'on_generate_image_response'
            });
          });
        },
        getTagDictionaries: function (opts) {
          return oneShot(
            { cmd: 'image_gen_tag_get_dictionaries', data: null },
            'on_image_gen_tag_get_dictionaries_response',
            function (ev) { return ev.data || []; },
            opts && opts.signal
          );
        },
        getTags: function (dictionaryFilename, opts) {
          var o = opts || {};
          return oneShot(
            {
              cmd: 'image_gen_tag_get_tags',
              data: {
                dictionary_filename: dictionaryFilename,
                offset: o.offset || 0,
                limit: o.limit === undefined ? 50 : o.limit,
                category: o.category
              }
            },
            'on_image_gen_tag_get_tags_response',
            function (ev) { return ev.data; },
            o.signal
          );
        },
        getTag: function (dictionaryFilename, english, opts) {
          return oneShot(
            {
              cmd: 'image_gen_tag_get_tag',
              data: { dictionary_filename: dictionaryFilename, english: english }
            },
            'on_image_gen_tag_get_tag_response',
            function (ev) { return ev.data ? ev.data.tag : null; },
            opts && opts.signal
          );
        },
        upsertTag: function (dictionaryFilename, tag, replacing, opts) {
          return oneShot(
            {
              cmd: 'image_gen_tag_upsert_tag',
              data: {
                dictionary_filename: dictionaryFilename,
                tag: tag,
                replacing: replacing === undefined ? null : replacing
              }
            },
            'on_image_gen_tag_upsert_tag_response',
            function (ev) { return ev.data && ev.data.tag; },
            opts && opts.signal
          );
        },
        deleteTag: function (dictionaryFilename, english, opts) {
          return oneShot(
            {
              cmd: 'image_gen_tag_delete_tag',
              data: { dictionary_filename: dictionaryFilename, english: english }
            },
            'on_image_gen_tag_delete_tag_response',
            function (ev) { return Boolean(ev.data && ev.data.deleted); },
            opts && opts.signal
          );
        },
        searchTags: function (dictionaryFilename, query, opts) {
          var o = opts || {};
          return oneShot(
            {
              cmd: 'image_gen_tag_search_tags',
              data: {
                dictionary_filename: dictionaryFilename,
                query: query,
                mode: o.mode,
                offset: o.offset || 0,
                limit: o.limit === undefined ? 50 : o.limit,
                category: o.category
              }
            },
            'on_image_gen_tag_search_tags_response',
            function (ev) { return ev.data; },
            o.signal
          );
        },
        suggestTags: function (dictionaryFilename, query, opts) {
          var o = opts || {};
          return oneShot(
            {
              cmd: 'image_gen_tag_suggest_tags',
              data: {
                dictionary_filename: dictionaryFilename,
                query: query,
                limit: o.limit === undefined ? 40 : o.limit
              }
            },
            'on_image_gen_tag_suggest_tags_response',
            function (ev) { return (ev.data && ev.data.suggestions) || []; },
            o.signal
          );
        }
      };

      this.memories = {
        list: function (characterId, offset, range, opts) {
          var o = opts || {};
          var payload = {
            character_id: characterId,
            offset: offset || 0,
            limit: range === undefined ? 10 : range
          };
          if (o.minTimestamp !== undefined) payload.min_timestamp = o.minTimestamp;
          if (o.maxTimestamp !== undefined) payload.max_timestamp = o.maxTimestamp;
          return oneShot(
            { cmd: 'get_memories', data: payload },
            'on_get_memories_response',
            function (ev) { return (ev.data && ev.data.memories) || []; },
            o.signal
          );
        },
        getTopMemories: function (characterId, limit, opts) {
          return oneShot(
            { cmd: 'get_top_memories', data: { character_id: characterId, limit: limit === undefined ? 10 : limit } },
            'on_get_top_memories_response',
            function (ev) { return (ev.data && ev.data.memories) || []; },
            opts && opts.signal
          );
        },
        createOrUpdate: function (memories, opts) {
          return oneShot(
            { cmd: 'create_or_update_memories', data: memories },
            'on_create_or_update_memories_response',
            function (ev) { return (ev.data && ev.data.memories) || []; },
            opts && opts.signal
          );
        },
        delete: function (ids, opts) {
          return oneShot(
            { cmd: 'delete_memories', data: { ids: ids } },
            'on_delete_memories_response',
            function (ev) { return (ev.data && ev.data.ids) || []; },
            opts && opts.signal
          );
        }
      };

      this.db = {
        executeSql: function (query, params, opts) {
          return oneShot(
            { cmd: 'execute_sql', data: { query: query, params: params } },
            'on_execute_sql_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        }
      };

      this.utils = {
        saveFile: async function (filename, content, share, opts) {
          var o = opts || {};
          var appending = o.append === true;
          var send = function (b64, shareNow, appendFlag) {
            var d = { filename: filename, content_base64: b64, share: Boolean(shareNow) };
            if (appendFlag) d.append = true;
            return oneShot(
              { cmd: 'save_file', data: d },
              'on_save_file_response',
              function (ev) { return ev.data; },
              o.signal
            );
          };
          if (typeof content === 'string') {
            if (content.length <= PART_B64_CHARS) {
              return send(content, Boolean(share), appending);
            }
            var parts = Math.ceil(content.length / PART_B64_CHARS);
            var res = await send(content.slice(0, PART_B64_CHARS), false, appending);
            for (var i = 1; i < parts && res.success; i++) {
              var last = i === parts - 1;
              res = await send(content.slice(i * PART_B64_CHARS, (i + 1) * PART_B64_CHARS), last && Boolean(share), true);
            }
            return res;
          }
          if (typeof Blob !== 'undefined' && content instanceof Blob) {
            if (content.size <= SAVE_PART_BYTES) {
              return send(await blobToBase64(content), Boolean(share), appending);
            }
            var bParts = Math.ceil(content.size / SAVE_PART_BYTES);
            var bRes = await send(await blobToBase64(content.slice(0, SAVE_PART_BYTES)), false, appending);
            for (var bi = 1; bi < bParts && bRes.success; bi++) {
              var bLast = bi === bParts - 1;
              bRes = await send(
                await blobToBase64(content.slice(bi * SAVE_PART_BYTES, (bi + 1) * SAVE_PART_BYTES)),
                bLast && Boolean(share),
                true
              );
            }
            return bRes;
          }
          var bytes = ArrayBuffer.isView(content)
            ? new Uint8Array(content.buffer, content.byteOffset, content.byteLength)
            : new Uint8Array(content);
          if (bytes.length <= SAVE_PART_BYTES) {
            return send(bytesToBase64(bytes), Boolean(share), appending);
          }
          var uParts = Math.ceil(bytes.length / SAVE_PART_BYTES);
          var uRes = await send(bytesToBase64(bytes.subarray(0, SAVE_PART_BYTES)), false, appending);
          for (var ui = 1; ui < uParts && uRes.success; ui++) {
            var uLast = ui === uParts - 1;
            uRes = await send(
              bytesToBase64(bytes.subarray(ui * SAVE_PART_BYTES, (ui + 1) * SAVE_PART_BYTES)),
              uLast && Boolean(share),
              true
            );
          }
          return uRes;
        },
        readFile: function (filename, opts) {
          return oneShot(
            { cmd: 'read_file', data: { filename: filename } },
            'on_read_file_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        listDir: function (path, opts) {
          return oneShot(
            { cmd: 'list_dir', data: { path: path } },
            'on_list_dir_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        deleteFileOrDir: function (path, opts) {
          return oneShot(
            { cmd: 'delete_file_or_dir', data: { path: path } },
            'on_delete_file_or_dir_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        unloadModel: function (opts) {
          return oneShot(
            { cmd: 'unload_model', data: null },
            'on_unload_model_response',
            function () { return undefined; },
            opts && opts.signal
          );
        }
      };

      this.saveFile = this.utils.saveFile;
      this.readFile = this.utils.readFile;

      this.characters = {
        list: function (offset, range, opts) {
          return oneShot(
            { cmd: 'get_characters', data: { offset: offset || 0, limit: range === undefined ? 10 : range } },
            'on_get_characters_response',
            function (ev) { return Array.isArray(ev.data) ? ev.data : []; },
            opts && opts.signal
          );
        },
        getImage: function (characterId, opts) {
          return oneShot(
            { cmd: 'get_character_image', data: { character_id: characterId } },
            'on_get_character_image_response',
            function (ev) { return (ev.data && ev.data.image_data_base64) || null; },
            opts && opts.signal
          );
        },
        update: function (charCard, opts) {
          return oneShot(
            { cmd: 'update_character', data: { character_id: charCard.id, character_data: charCard.data } },
            'on_update_character_response',
            function (ev) { return ev.data && ev.data.character_id; },
            opts && opts.signal
          );
        }
      };

      this.personas = {
        get: function (characterId, opts) {
          return oneShot(
            { cmd: 'get_persona', data: { character_id: characterId === undefined ? null : characterId } },
            'on_get_persona_response',
            function (ev) { return ev.data && ev.data.persona; },
            opts && opts.signal
          );
        }
      };

      this.tts = {
        getVoices: function (opts) {
          return oneShot(
            { cmd: 'get_tts_voices', data: null },
            'on_get_tts_voices_response',
            function (ev) { return (ev.data && ev.data.voices) || []; },
            opts && opts.signal
          );
        },
        generateVoice: function (ttsVoiceId, text, opts) {
          return oneShot(
            { cmd: 'generate_voice', data: { ttsVoiceId: ttsVoiceId || null, text: text } },
            'on_finished_speaking',
            function () { return undefined; },
            opts && opts.signal,
            function () { return { cmd: 'stop_speaking', data: null }; }
          );
        },
        stopSpeaking: function (opts) {
          return oneShot(
            { cmd: 'stop_speaking', data: null },
            'on_finished_speaking',
            function () { return undefined; },
            opts && opts.signal
          );
        }
      };

      this.kora = {
        getSdSettings: function (opts) {
          return oneShot(
            { cmd: 'kora_get_sd_settings', data: null },
            'on_kora_sd_settings_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        updateSdSettings: function (patch, opts) {
          return oneShot(
            { cmd: 'kora_update_sd_settings', data: patch || {} },
            'on_kora_sd_settings_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        },
        saveToGallery: function (params, opts) {
          return oneShot(
            { cmd: 'kora_save_gallery_image', data: params || {} },
            'on_kora_save_gallery_image_response',
            function (ev) { return ev.data; },
            opts && opts.signal
          );
        }
      };
    }
  }

  window.LaylaError = LaylaError;
  window.LaylaBridgeUnavailableError = LaylaBridgeUnavailableError;
  window.LaylaAbortError = LaylaAbortError;
  window.LaylaSDK = LaylaSDK;
  window.Layla = LaylaSDK;
  if (!window.layla) {
    window.layla = new LaylaSDK();
  }
})();
`;

  return script.replace(/<\/script/gi, '<\\/script');
}
