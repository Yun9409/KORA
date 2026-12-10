/*
 * Kora Studio <-> Official RisuAI Mini-App Runtime Bridge
 * Loaded first in /risu/index.html inside Kora Studio's Android Capacitor WebView.
 *
 * 1) Rewrites RisuAI root-relative static fetches (/lua/, /token/, /icon/, etc.) to /risu/...
 * 2) Provides window.userScriptFetch backed by Kora Studio's native CapacitorHttp / fetch,
 *    bypassing risuai.xyz/proxy2 and browser CORS limits for OpenRouter, OpenAI, Anthropic,
 *    Google Gemini, Ollama, LM Studio, and embedded Nightmare SDAPI (127.0.0.1:8820).
 * 3) Neutralizes RisuAI Service Worker registration so it never conflicts with Kora Studio.
 */
(function () {
  if (window.__KORA_RISU_BRIDGE_INSTALLED__) return;
  window.__KORA_RISU_BRIDGE_INSTALLED__ = true;

  var RISU_PREFIX = '/risu';
  var STATIC_ROOT_PATHS = [
    '/lua/',
    '/token/',
    '/icon/',
    '/sample/',
    '/welcome/',
    '/functions/',
    '/none.webp',
    '/bg.webp',
    '/birthday.png',
    '/santa.png',
    '/sun.webp',
    '/ss2.webp',
    '/ss3.webp',
    '/ss4.webp',
    '/colors.txt',
    '/favicon',
    '/logo',
    '/discord-mark-white.svg',
    '/manifest.json',
  ];

  // Hide Service Worker inside the embedded mini-app iframe so RisuAI always uses
  // direct IndexedDB -> Blob URL asset rendering instead of broken /sw/img/* routes.
  try {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get: function () {
        return undefined;
      },
    });
  } catch (e) {
    try {
      if (navigator.serviceWorker && typeof navigator.serviceWorker.register === 'function') {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({
            active: null,
            installing: null,
            waiting: null,
            scope: RISU_PREFIX + '/',
            unregister: function () { return Promise.resolve(true); },
            update: function () { return Promise.resolve(); },
            addEventListener: function () {},
            removeEventListener: function () {},
          });
        };
      }
    } catch (e2) {
      // Ignore
    }
  }

  function rewriteRisuStaticUrl(input) {
    try {
      var raw = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && input.url ? input.url : ''));
      if (!raw) return input;

      // Relative root path starting with "/" (but not "//" and not already "/risu/")
      if (raw.charAt(0) === '/' && raw.charAt(1) !== '/' && raw.indexOf(RISU_PREFIX + '/') !== 0) {
        for (var i = 0; i < STATIC_ROOT_PATHS.length; i++) {
          if (raw.indexOf(STATIC_ROOT_PATHS[i]) === 0) {
            return RISU_PREFIX + raw;
          }
        }
      }

      // Same-origin absolute URL like http://localhost/lua/wasmoon.wasm
      if (raw.indexOf(window.location.origin + '/') === 0) {
        var pathPart = raw.slice(window.location.origin.length);
        if (pathPart.indexOf(RISU_PREFIX + '/') !== 0) {
          for (var j = 0; j < STATIC_ROOT_PATHS.length; j++) {
            if (pathPart.indexOf(STATIC_ROOT_PATHS[j]) === 0) {
              return window.location.origin + RISU_PREFIX + pathPart;
            }
          }
        }
      }
    } catch (e) {
      // Fall through to original input
    }
    return input;
  }

  var originalWindowFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var rewritten = rewriteRisuStaticUrl(input);
    if (typeof rewritten === 'string' && input instanceof Request && rewritten !== input.url) {
      return originalWindowFetch(new Request(rewritten, input), init);
    }
    return originalWindowFetch(rewritten, init);
  };

  // Rewrite root-relative <img src="/logo_..."> / <source> / <link> static assets into /risu/...
  // and strip Android-unrecognized custom RisuAI file extensions from <input type="file" accept="...">
  // so Android's MimeTypeMap doesn't grey out .risup/.risum/.charx/.risudat files.
  try {
    var CUSTOM_RISU_ACCEPT_RE = /\.(risup|risupreset|risum|risudat|risupack|risulorebook|risutoggle|risuprompt|risuplugin|risu|charx|lorebook|naiv4vibe|bin|vtt|srt|json)\b/i;
    var origSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if (
        typeof name === 'string' &&
        name.toLowerCase() === 'accept' &&
        typeof value === 'string' &&
        CUSTOM_RISU_ACCEPT_RE.test(value)
      ) {
        this.removeAttribute('accept');
        return;
      }
      if (
        typeof name === 'string' &&
        typeof value === 'string' &&
        (name === 'src' || name === 'href' || name === 'poster')
      ) {
        var nextVal = rewriteRisuStaticUrl(value);
        if (typeof nextVal === 'string') {
          return origSetAttribute.call(this, name, nextVal);
        }
      }
      return origSetAttribute.call(this, name, value);
    };

    var inputAcceptDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'accept');
    if (inputAcceptDesc && inputAcceptDesc.set && inputAcceptDesc.get) {
      Object.defineProperty(HTMLInputElement.prototype, 'accept', {
        configurable: true,
        enumerable: inputAcceptDesc.enumerable,
        get: function () {
          return inputAcceptDesc.get.call(this);
        },
        set: function (val) {
          if (typeof val === 'string' && CUSTOM_RISU_ACCEPT_RE.test(val)) {
            this.removeAttribute('accept');
            return;
          }
          inputAcceptDesc.set.call(this, val);
        },
      });
    }

    var origInputClick = HTMLInputElement.prototype.click;
    if (typeof origInputClick === 'function') {
      HTMLInputElement.prototype.click = function () {
        try {
          if (
            this.type === 'file' &&
            CUSTOM_RISU_ACCEPT_RE.test(this.getAttribute('accept') || '')
          ) {
            this.removeAttribute('accept');
          }
        } catch (e) {}
        return origInputClick.apply(this, arguments);
      };
    }

    var imgSrcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    if (imgSrcDesc && imgSrcDesc.set && imgSrcDesc.get) {
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        configurable: true,
        enumerable: imgSrcDesc.enumerable,
        get: function () {
          return imgSrcDesc.get.call(this);
        },
        set: function (val) {
          var nextVal = typeof val === 'string' ? rewriteRisuStaticUrl(val) : val;
          imgSrcDesc.set.call(this, nextVal);
        },
      });
    }

    var fixImgElement = function (el) {
      if (!el || el.nodeType !== 1) return;
      var rawSrc = el.getAttribute && el.getAttribute('src');
      if (rawSrc) {
        var nextSrc = rewriteRisuStaticUrl(rawSrc);
        if (typeof nextSrc === 'string' && nextSrc !== rawSrc) {
          origSetAttribute.call(el, 'src', nextSrc);
        }
      }
    };

    var scanImages = function (root) {
      if (!root || !root.querySelectorAll) return;
      var imgs = root.querySelectorAll('img[src]');
      for (var i = 0; i < imgs.length; i++) {
        fixImgElement(imgs[i]);
      }
    };

    // Fallback: if any same-origin root image still fails with 404, retry once under /risu/
    window.addEventListener(
      'error',
      function (ev) {
        var target = ev && ev.target;
        if (!target || target.tagName !== 'IMG' || target.dataset.koraRisuRetried) return;
        var rawAttr = target.getAttribute('src') || '';
        if (
          rawAttr.charAt(0) === '/' &&
          rawAttr.charAt(1) !== '/' &&
          rawAttr.indexOf(RISU_PREFIX + '/') !== 0
        ) {
          target.dataset.koraRisuRetried = '1';
          origSetAttribute.call(target, 'src', RISU_PREFIX + rawAttr);
        }
      },
      true
    );

    var startObserver = function () {
      scanImages(document);
      if (typeof MutationObserver === 'function' && document.documentElement) {
        var obs = new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var added = mutations[i].addedNodes;
            for (var j = 0; j < added.length; j++) {
              var node = added[j];
              if (node && node.nodeType === 1) {
                if (node.tagName === 'IMG') fixImgElement(node);
                else scanImages(node);
              }
            }
          }
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startObserver, { once: true });
    } else {
      startObserver();
    }
  } catch (e) {
    // Ignore DOM hook restrictions
  }

  function getHostNativeFetch() {
    try {
      if (window.parent && window.parent !== window && typeof window.parent.fetch === 'function') {
        return window.parent.fetch.bind(window.parent);
      }
    } catch (e) {
      // Same-origin parent check failed
    }
    return originalWindowFetch;
  }

  function getHostWebViewFetch() {
    try {
      if (
        window.parent &&
        window.parent !== window &&
        typeof window.parent.CapacitorWebFetch === 'function'
      ) {
        return window.parent.CapacitorWebFetch.bind(window.parent);
      }
      if (typeof window.CapacitorWebFetch === 'function') {
        return window.CapacitorWebFetch.bind(window);
      }
    } catch (e) {
      // Ignore cross-origin checks
    }
    return null;
  }

  function isLoopbackUrl(urlStr) {
    try {
      var parsed = new URL(urlStr, window.location.origin);
      var h = (parsed.hostname || '').toLowerCase();
      return h === '127.0.0.1' || h === 'localhost';
    } catch (e) {
      return false;
    }
  }

  function getLoopbackPort(urlStr) {
    try {
      var parsed = new URL(urlStr, window.location.origin);
      var h = (parsed.hostname || '').toLowerCase();
      if (h !== '127.0.0.1' && h !== 'localhost') return '';
      return parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    } catch (e) {
      return '';
    }
  }

  function isLikelyStreamingRequest(headers, body) {
    try {
      var keys = Object.keys(headers || {});
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === 'accept') {
          if (String(headers[keys[i]]).toLowerCase().indexOf('text/event-stream') !== -1) {
            return true;
          }
        }
      }
      if (typeof body === 'string' && /"stream"\s*:\s*true\b/i.test(body)) {
        return true;
      }
    } catch (e) {
      // Ignore
    }
    return false;
  }

  function wrapResponseWithRelease(res, release) {
    if (!release) return res;
    if (!res || !res.body || typeof res.body.getReader !== 'function') {
      release();
      return res;
    }
    try {
      var reader = res.body.getReader();
      var released = false;
      var finish = function () {
        if (released) return;
        released = true;
        try { release(); } catch (e) {}
      };
      var wrappedStream = new ReadableStream({
        pull: function (controller) {
          return reader.read().then(
            function (chunk) {
              if (chunk.done) {
                finish();
                controller.close();
              } else {
                controller.enqueue(chunk.value);
              }
            },
            function (err) {
              finish();
              controller.error(err);
            }
          );
        },
        cancel: function (reason) {
          finish();
          return reader.cancel(reason);
        },
      });
      return new Response(wrappedStream, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    } catch (e) {
      release();
      return res;
    }
  }

  function isNativeCapacitorHost() {
    try {
      var cap = (window.parent && window.parent.Capacitor) || window.Capacitor;
      return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
    } catch (e) {
      return false;
    }
  }

  function normalizeHeaders(rawHeaders) {
    var out = {};
    if (!rawHeaders) return out;
    if (typeof Headers !== 'undefined' && rawHeaders instanceof Headers) {
      rawHeaders.forEach(function (v, k) {
        out[k] = v;
      });
      return out;
    }
    if (Array.isArray(rawHeaders)) {
      for (var i = 0; i < rawHeaders.length; i++) {
        if (rawHeaders[i] && rawHeaders[i].length >= 2) {
          out[String(rawHeaders[i][0])] = String(rawHeaders[i][1]);
        }
      }
      return out;
    }
    var keys = Object.keys(rawHeaders);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      if (rawHeaders[k] !== undefined && rawHeaders[k] !== null) {
        out[k] = String(rawHeaders[k]);
      }
    }
    return out;
  }

  function normalizeBodyForCapacitor(body, headers) {
    if (body === undefined || body === null) return undefined;
    if (typeof body === 'string') return body;
    // RisuAI fetchNative passes Uint8Array(TextEncoder.encode(json)).
    // CapacitorHttp native fetch requires a UTF-8 string for JSON/text payloads!
    if (body instanceof Uint8Array || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      var ct = '';
      var keys = Object.keys(headers);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].toLowerCase() === 'content-type') {
          ct = String(headers[keys[i]]).toLowerCase();
          break;
        }
      }
      var isBinary = ct.indexOf('octet-stream') !== -1 || ct.indexOf('image/') === 0 || ct.indexOf('audio/') === 0;
      if (!isBinary) {
        try {
          var view = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
          return new TextDecoder('utf-8').decode(view);
        } catch (e) {
          // Fallback to raw body
        }
      } else if (typeof Blob !== 'undefined') {
        try {
          var binView = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
          return new Blob([binView], { type: ct || 'application/octet-stream' });
        } catch (e) {
          // Fallback to raw body
        }
      }
    }
    return body;
  }

  /**
   * Standard RisuAI hook: globalFetch() & fetchNative() route here automatically
   * when patched by scripts/patch-risuai-for-kora.mjs.
   */
  window.userScriptFetch = async function (url, init) {
    var opts = init || {};
    var targetUrl = String(url);
    var method = (opts.method || 'GET').toUpperCase();
    var headers = normalizeHeaders(opts.headers);
    var signal = opts.signal;

    var throwIfAborted = function (sig) {
      if (sig && sig.aborted) {
        var e = new Error('Request aborted');
        e.name = 'AbortError';
        throw e;
      }
    };
    throwIfAborted(signal);

    var body = (method === 'GET' || method === 'HEAD')
      ? undefined
      : normalizeBodyForCapacitor(opts.body, headers);

    var hostFetch = getHostNativeFetch();
    var webViewFetch = getHostWebViewFetch();
    var nativeAndroid = isNativeCapacitorHost();
    var loopback = isLoopbackUrl(targetUrl);
    var wantStream = isLikelyStreamingRequest(headers, body);

    // Coordinate embedded Nightmare SDAPI (127.0.0.1:8820) lifecycle with parent Kora Studio
    var releaseLocalEndpoint = null;
    if (loopback) {
      try {
        if (
          window.parent &&
          window.parent !== window &&
          typeof window.parent.__koraPrepareLocalEndpoint === 'function'
        ) {
          releaseLocalEndpoint = await window.parent.__koraPrepareLocalEndpoint(targetUrl);
        }
      } catch (e) {
        releaseLocalEndpoint = null;
      }
      if (signal && signal.aborted) {
        if (releaseLocalEndpoint) {
          try { releaseLocalEndpoint(); } catch (e) {}
          releaseLocalEndpoint = null;
        }
        throwIfAborted(signal);
      }
      if (nativeAndroid) {
        try {
          var targetPort = getLoopbackPort(targetUrl);
          var hasAuth = Object.keys(headers).some(function (k) {
            return String(k).toLowerCase() === 'authorization' && String(headers[k] || '').trim().length > 0;
          });
          if (
            !hasAuth &&
            targetPort &&
            targetPort !== '8820' &&
            targetPort !== '8188' &&
            targetPort !== '7860' &&
            targetPort !== '11434'
          ) {
            var plug = getKoraNativePlugin();
            if (plug && typeof plug.getEngineStatus === 'function') {
              var st = await plug.getEngineStatus();
              var llmPort = '8080';
              if (st && st.llamaBaseUrl) {
                var bp = getLoopbackPort(String(st.llamaBaseUrl));
                if (bp) llmPort = bp;
              }
              if (st && st.localApiToken && targetPort === llmPort) {
                headers['Authorization'] = 'Bearer ' + String(st.localApiToken);
              }
            }
          }
        } catch (e) {}
      }
    }

    var releaseOnce = function () {
      if (!releaseLocalEndpoint) return;
      var fn = releaseLocalEndpoint;
      releaseLocalEndpoint = null;
      try { fn(); } catch (e) {}
    };

    try {
      throwIfAborted(signal);
      // On Android APK, prefer unpatched WebView fetch for loopback & streaming requests so
      // AbortSignal actually closes the socket and SSE streams flow token-by-token in real time.
      // If a remote CORS-restricted endpoint rejects WebView fetch, transparently fall back to CapacitorHttp.
      if (nativeAndroid && webViewFetch && (loopback || wantStream)) {
        try {
          var directInit = {
            method: method,
            headers: headers,
          };
          if (body !== undefined) {
            directInit.body = body;
          }
          if (signal) {
            directInit.signal = signal;
          }
          var directRes = await webViewFetch(targetUrl, directInit);
          return wrapResponseWithRelease(directRes, releaseOnce);
        } catch (directErr) {
          if (
            (signal && signal.aborted) ||
            (directErr && directErr.name === 'AbortError') ||
            loopback
          ) {
            throw directErr;
          }
          // Fall through to CapacitorHttp native fetch for CORS-blocked remote APIs
        }
      }

      // On Android APK, CapacitorHttp's patched fetch rejects AbortSignal.timeout / AbortSignal in some versions,
      // so we omit `signal` from init and race against the signal's abort event cleanly.
      var fetchInit = {
        method: method,
        headers: headers,
      };
      if (body !== undefined) {
        fetchInit.body = body;
      }
      if (!nativeAndroid && signal) {
        fetchInit.signal = signal;
      }

      throwIfAborted(signal);
      var res;
      if (nativeAndroid && signal) {
        res = await new Promise(function (resolve, reject) {
          var settled = false;
          var onAbort = function () {
            if (settled) return;
            settled = true;
            var err = new Error('Request aborted');
            err.name = 'AbortError';
            reject(err);
          };
          signal.addEventListener('abort', onAbort, { once: true });
          hostFetch(targetUrl, fetchInit).then(
            function (r) {
              if (settled) return;
              settled = true;
              signal.removeEventListener('abort', onAbort);
              resolve(r);
            },
            function (err) {
              if (settled) return;
              settled = true;
              signal.removeEventListener('abort', onAbort);
              reject(err);
            }
          );
        });
      } else {
        res = await hostFetch(targetUrl, fetchInit);
      }

      // Ensure res.body is always a ReadableStream (CapacitorHttp polyfill Response sometimes exposes null body)
      if (res && !res.body && typeof res.arrayBuffer === 'function') {
        try {
          var buf = await res.arrayBuffer();
          var rebuiltHeaders = new Headers();
          if (res.headers && typeof res.headers.forEach === 'function') {
            res.headers.forEach(function (v, k) {
              try { rebuiltHeaders.set(k, v); } catch (e) {}
            });
          }
          releaseOnce();
          return new Response(buf, {
            status: res.status || 200,
            statusText: res.statusText || '',
            headers: rebuiltHeaders,
          });
        } catch (e) {
          releaseOnce();
          return res;
        }
      }

      return wrapResponseWithRelease(res, releaseOnce);
    } catch (err) {
      releaseOnce();
      throw err;
    }
  };

  // Keep RisuAI viewport locked to the iframe's actual height so Android soft-keyboard
  // resize shrinks smoothly without leaving blank space or pushing inputs off-screen.
  try {
    var injectViewportStyle = function () {
      if (document.getElementById('kora-risu-viewport-fix')) return;
      var style = document.createElement('style');
      style.id = 'kora-risu-viewport-fix';
      style.textContent =
        'html, body { height: 100% !important; max-height: 100% !important; overscroll-behavior: none; }' +
        '#app { height: 100% !important; max-height: 100% !important; }';
      (document.head || document.documentElement).appendChild(style);
    };
    if (document.head || document.documentElement) {
      injectViewportStyle();
    } else {
      document.addEventListener('DOMContentLoaded', injectViewportStyle, { once: true });
    }
  } catch (e) {
    // Ignore style injection errors
  }

  // Request persistent storage so Android WebView never evicts RisuAI IndexedDB / OPFS data
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(function () {});
    }
  } catch (e) {
    // Ignore
  }

  // Sync Kora Studio app language to embedded RisuAI (ko | cn | en)
  function applyRisuLanguage(rawLang) {
    try {
      if (rawLang && window.localStorage) {
        window.localStorage.setItem('kora_app_language', String(rawLang));
      }
      if (typeof window.__koraSetRisuLanguage === 'function') {
        window.__koraSetRisuLanguage(String(rawLang || ''));
      }
    } catch (e) {
      // Ignore storage / iframe timing errors
    }
  }

  // Trigger immediate RisuAI DB flush whenever parent switches tabs or app backgrounds
  function flushRisuDbNow() {
    try {
      if (typeof window.__koraFlushRisuDb === 'function') {
        return Promise.resolve(window.__koraFlushRisuDb());
      }
    } catch (e) {
      // Ignore
    }
    return Promise.resolve(false);
  }

  var activeCardDropTimer = null;
  var lastProcessedCardImportId = null;

  try {
    window.addEventListener('message', function (ev) {
      if (!ev || ev.origin !== window.location.origin || ev.source !== window.parent) return;
      if (ev.data && (ev.data.type === 'kora:flush-risu' || ev.data.type === 'kora:flush-risu-db')) {
        var reqId = ev.data.requestId;
        Promise.resolve(flushRisuDbNow()).finally(function () {
          try {
            window.parent.postMessage(
              { type: 'kora:flush-risu-ack', requestId: reqId },
              window.location.origin
            );
          } catch (e) {}
        });
      } else if (ev.data && ev.data.type === 'kora:set-language') {
        applyRisuLanguage(ev.data.language);
      } else if (ev.data && ev.data.type === 'kora:import-card' && ev.data.bytes) {
        try {
          var importId = ev.data.importId ? String(ev.data.importId) : '';
          if (importId && importId === lastProcessedCardImportId) return;
          if (activeCardDropTimer !== null) {
            clearTimeout(activeCardDropTimer);
            activeCardDropTimer = null;
          }
          var cardBytes =
            ev.data.bytes instanceof Uint8Array
              ? ev.data.bytes
              : new Uint8Array(ev.data.bytes);
          var cardFile = new File(
            [cardBytes],
            String(ev.data.fileName || 'character.charx'),
            { type: String(ev.data.mimeType || 'application/zip') }
          );
          var tries = 0;
          var dispatchCardDrop = function () {
            activeCardDropTimer = null;
            var appRoot = document.getElementById('app');
            var mainTarget = document.querySelector('main');
            var bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
            var stillLoading =
              bodyText.indexOf('Loading...') !== -1 &&
              (bodyText.indexOf('Checking Account') !== -1 ||
                bodyText.indexOf('Loading Remote Save File') !== -1 ||
                bodyText.indexOf('Loading Local Save File') !== -1 ||
                bodyText.indexOf('Checking Drive Sync') !== -1);
            if ((!mainTarget || stillLoading || !appRoot || appRoot.children.length === 0) && tries < 60) {
              tries += 1;
              activeCardDropTimer = setTimeout(dispatchCardDrop, 200);
              return;
            }
            var target = mainTarget || (appRoot && appRoot.firstElementChild) || document.body;
            if (!target) return;
            if (importId) lastProcessedCardImportId = importId;
            var dt = new DataTransfer();
            dt.items.add(cardFile);
            var dispatchedDrop = false;
            ['dragenter', 'dragover', 'drop'].forEach(function (evtName) {
              try {
                var evt = new DragEvent(evtName, {
                  bubbles: true,
                  cancelable: true,
                  dataTransfer: dt,
                });
                target.dispatchEvent(evt);
                if (evtName === 'drop') dispatchedDrop = true;
              } catch (e2) {}
            });
            try {
              if (dispatchedDrop && window.parent && window.parent !== window) {
                window.parent.postMessage(
                  { type: 'kora:import-card-ack', ok: true, fileName: cardFile.name, importId: importId },
                  window.location.origin
                );
              }
            } catch (e3) {}
          };
          dispatchCardDrop();
        } catch (e) {}
      }
    });
    window.addEventListener('pagehide', flushRisuDbNow);
    window.addEventListener('beforeunload', flushRisuDbNow);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        flushRisuDbNow();
      }
    });
  } catch (e) {
    // Ignore
  }

  // Native Android Downloads bridge (chunked streaming for large backups + single-shot downloadFile + <a download> hook)
  function getKoraNativePlugin() {
    try {
      var cap = (window.parent && window.parent.Capacitor) || window.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.KoraOnDevice) {
        return cap.Plugins.KoraOnDevice;
      }
    } catch (e) {}
    return null;
  }

  function bytesToBase64(u8) {
    var CHUNK = 0x8000;
    var parts = [];
    for (var i = 0; i < u8.length; i += CHUNK) {
      var slice = u8.subarray(i, Math.min(i + CHUNK, u8.length));
      parts.push(String.fromCharCode.apply(null, slice));
    }
    return btoa(parts.join(''));
  }

  function toUint8Array(data) {
    if (!data) return new Uint8Array(0);
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    if (typeof data === 'string') {
      return new TextEncoder().encode(data);
    }
    return new Uint8Array(0);
  }

  var NATIVE_STREAM_CHUNK_BYTES = 768 * 1024; // 768KB raw -> ~1MB base64 per IPC call

  async function writeBytesToNativeSession(plugin, sessionId, bytes) {
    for (var offset = 0; offset < bytes.byteLength; offset += NATIVE_STREAM_CHUNK_BYTES) {
      var slice = bytes.subarray(offset, Math.min(offset + NATIVE_STREAM_CHUNK_BYTES, bytes.byteLength));
      if (slice.byteLength === 0) continue;
      await plugin.appendNativeFileChunk({
        sessionId: sessionId,
        base64: bytesToBase64(slice),
      });
    }
  }

  window.__koraCreateNativeWriteStream = async function (fileName, mimeType) {
    try {
      if (!isNativeCapacitorHost()) return null;
      var plugin = getKoraNativePlugin();
      if (
        !plugin ||
        typeof plugin.beginNativeFileSave !== 'function' ||
        typeof plugin.appendNativeFileChunk !== 'function' ||
        typeof plugin.finishNativeFileSave !== 'function'
      ) {
        return null;
      }
      var started = await plugin.beginNativeFileSave({
        fileName: String(fileName || ('risu_backup_' + Date.now() + '.bin')),
        mimeType: String(mimeType || 'application/octet-stream'),
        subDir: 'RisuAI',
      });
      if (!started || !started.sessionId) return null;
      var sessionId = started.sessionId;
      var pendingChunks = [];
      var pendingBytes = 0;

      var flushPending = async function () {
        if (pendingBytes <= 0) return;
        var merged = new Uint8Array(pendingBytes);
        var pos = 0;
        for (var i = 0; i < pendingChunks.length; i++) {
          merged.set(pendingChunks[i], pos);
          pos += pendingChunks[i].byteLength;
        }
        pendingChunks = [];
        pendingBytes = 0;
        await writeBytesToNativeSession(plugin, sessionId, merged);
      };

      return new WritableStream({
        write: async function (chunk) {
          var bytes = toUint8Array(chunk);
          if (bytes.byteLength === 0) return;
          pendingChunks.push(new Uint8Array(bytes));
          pendingBytes += bytes.byteLength;
          if (pendingBytes >= NATIVE_STREAM_CHUNK_BYTES) {
            await flushPending();
          }
        },
        close: async function () {
          try {
            await flushPending();
            await plugin.finishNativeFileSave({ sessionId: sessionId, abort: false });
          } catch (err) {
            try {
              await plugin.finishNativeFileSave({ sessionId: sessionId, abort: true });
            } catch (e) {}
            throw err;
          }
        },
        abort: async function () {
          pendingChunks = [];
          pendingBytes = 0;
          try {
            await plugin.finishNativeFileSave({ sessionId: sessionId, abort: true });
          } catch (e) {}
        },
      });
    } catch (e) {
      return null;
    }
  };

  window.__koraDownloadFile = async function (fileName, data, mimeType) {
    try {
      if (!isNativeCapacitorHost()) return false;
      var plugin = getKoraNativePlugin();
      if (
        !plugin ||
        typeof plugin.beginNativeFileSave !== 'function' ||
        typeof plugin.appendNativeFileChunk !== 'function' ||
        typeof plugin.finishNativeFileSave !== 'function'
      ) {
        return false;
      }
      var bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : toUint8Array(data);
      var started = await plugin.beginNativeFileSave({
        fileName: String(fileName || ('risu_export_' + Date.now() + '.bin')),
        mimeType: String(mimeType || 'application/octet-stream'),
        subDir: 'RisuAI',
      });
      if (!started || !started.sessionId) return false;
      var sessionId = started.sessionId;
      try {
        await writeBytesToNativeSession(plugin, sessionId, bytes);
        await plugin.finishNativeFileSave({ sessionId: sessionId, abort: false });
        return true;
      } catch (writeErr) {
        try {
          await plugin.finishNativeFileSave({ sessionId: sessionId, abort: true });
        } catch (e2) {}
        return false;
      }
    } catch (e) {
      return false;
    }
  };

  var originalWindowOpen = typeof window.open === 'function' ? window.open.bind(window) : null;

  function resolveExternalHttpUrl(rawUrl) {
    try {
      var target = String(rawUrl || '').trim();
      if (!target || !/^https?:\/\//i.test(target)) return '';
      var parsed = new URL(target);
      var host = (parsed.hostname || '').toLowerCase();
      if (parsed.origin === window.location.origin || host === 'localhost' || host === '127.0.0.1') {
        return '';
      }
      return parsed.href;
    } catch (e) {
      return '';
    }
  }

  // External link bridge for Android WebView (window.open & target="_blank" inside iframe otherwise fail silently)
  window.__koraOpenExternalUrl = function (url) {
    try {
      var target = String(url || '').trim();
      if (!/^https?:\/\//i.test(target)) return false;
      var plugin = getKoraNativePlugin();
      if (isNativeCapacitorHost() && plugin && typeof plugin.openExternalUrl === 'function') {
        plugin.openExternalUrl({ url: target }).catch(function () {});
        return true;
      }
    } catch (e) {}
    try {
      if (originalWindowOpen) {
        originalWindowOpen(url, '_blank', 'noopener,noreferrer');
        return true;
      }
    } catch (e2) {}
    return false;
  };

  // Override window.open inside RisuAI iframe so external API/portal links open in Android browser
  try {
    window.open = function (url, target, features) {
      var extUrl = resolveExternalHttpUrl(url);
      if (extUrl && isNativeCapacitorHost()) {
        if (window.__koraOpenExternalUrl(extUrl)) {
          return null;
        }
      }
      return originalWindowOpen ? originalWindowOpen(url, target, features) : null;
    };
  } catch (e) {}

  // Intercept <a download href="blob:..."> exports AND programmatic external <a href="https://..."> clicks
  try {
    var origAnchorClick = HTMLAnchorElement.prototype.click;
    if (typeof origAnchorClick === 'function') {
      HTMLAnchorElement.prototype.click = function () {
        try {
          var dlName = this.getAttribute('download');
          var href = this.getAttribute('href') || '';
          if (
            dlName !== null &&
            isNativeCapacitorHost() &&
            (href.indexOf('blob:') === 0 || href.indexOf('data:') === 0)
          ) {
            var plugin = getKoraNativePlugin();
            if (plugin && typeof plugin.beginNativeFileSave === 'function') {
              var suggested = (dlName && dlName.trim()) ? dlName.trim() : ('risu_file_' + Date.now() + '.bin');
              originalWindowFetch(href)
                .then(function (r) { return r.blob(); })
                .then(function (blob) {
                  return window.__koraDownloadFile(suggested, blob, blob.type || 'application/octet-stream');
                })
                .catch(function () {});
              return;
            }
          }
          if (dlName === null && isNativeCapacitorHost()) {
            var extHref = resolveExternalHttpUrl(href);
            if (extHref && window.__koraOpenExternalUrl(extHref)) {
              return;
            }
          }
        } catch (e) {}
        return origAnchorClick.apply(this, arguments);
      };
    }
  } catch (e) {}

  // Capture-phase click interceptor for user-clicked external <a href="https://..."> links (e.g. API key pages)
  try {
    document.addEventListener(
      'click',
      function (ev) {
        try {
          if (!isNativeCapacitorHost() || !ev || ev.defaultPrevented) return;
          var el = ev.target;
          while (el && el.nodeType === 1 && el.tagName !== 'A') {
            el = el.parentElement;
          }
          if (!el || el.tagName !== 'A') return;
          if (el.getAttribute('download') !== null) return;
          var rawHref = el.getAttribute('href') || '';
          var extHref = resolveExternalHttpUrl(rawHref);
          if (!extHref) return;
          ev.preventDefault();
          ev.stopPropagation();
          window.__koraOpenExternalUrl(extHref);
        } catch (e) {}
      },
      true
    );
  } catch (e) {}

  // Clipboard writeText fallback for Android WebView iframes where navigator.clipboard may reject
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      var origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = function (text) {
        return origWriteText(text).catch(function (err) {
          var ta = null;
          try {
            ta = document.createElement('textarea');
            ta.value = String(text == null ? '' : text);
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            ta.style.top = '0';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            ta.setSelectionRange(0, ta.value.length);
            var ok = document.execCommand('copy');
            if (ok) return;
          } catch (e2) {} finally {
            if (ta && ta.parentNode) {
              try { ta.parentNode.removeChild(ta); } catch (e3) {}
            }
          }
          throw err;
        });
      };
    }
  } catch (e) {}

  // Unobtrusive boot-hang recovery bar: ONLY appears if RisuAI stays stuck on its
  // initial "Loading..." / "Checking Account Data..." screen for >12 seconds.
  try {
    var bootStartMs = Date.now();
    var recoveryBarId = 'kora-risu-boot-recovery';
    var bootWatchTimer = setInterval(function () {
      try {
        var mainEl = document.querySelector('main');
        var bodyText = (document.body && document.body.innerText) ? document.body.innerText : '';
        var isStillLoadingScreen =
          bodyText.indexOf('Loading...') !== -1 &&
          (bodyText.indexOf('Checking Account') !== -1 ||
            bodyText.indexOf('Loading Remote Save File') !== -1 ||
            bodyText.indexOf('Loading Local Save File') !== -1 ||
            bodyText.indexOf('Checking Drive Sync') !== -1);

        if (!isStillLoadingScreen && mainEl && document.querySelectorAll('button').length > 2) {
          var existing = document.getElementById(recoveryBarId);
          if (existing) existing.remove();
          clearInterval(bootWatchTimer);
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage({ type: 'kora:risu-ready' }, window.location.origin);
            }
          } catch (eReady) {}
          return;
        }

        if (Date.now() - bootStartMs >= 60000 && !document.getElementById(recoveryBarId)) {
          clearInterval(bootWatchTimer);
          return;
        }

        if (isStillLoadingScreen && Date.now() - bootStartMs >= 12000 && !document.getElementById(recoveryBarId)) {
          var bar = document.createElement('div');
          bar.id = recoveryBarId;
          bar.style.cssText =
            'position:fixed;left:16px;right:16px;bottom:24px;z-index:2147483647;' +
            'background:rgba(15,23,42,0.96);border:1px solid rgba(148,163,184,0.35);' +
            'border-radius:14px;padding:12px 14px;color:#e2e8f0;font-family:sans-serif;' +
            'box-shadow:0 10px 30px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:10px;';

          var msg = document.createElement('div');
          msg.style.cssText = 'font-size:12px;line-height:1.45;color:#cbd5e1;';
          msg.textContent = '계정 동기화 응답이 지연되고 있습니다. 로컬 데이터는 유지한 채 동기화만 해제하고 바로 열 수 있습니다.';

          var btnRow = document.createElement('div');
          btnRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';

          var localBtn = document.createElement('button');
          localBtn.type = 'button';
          localBtn.textContent = '로컬 모드로 복구 (동기화 해제)';
          localBtn.style.cssText =
            'flex:1;min-height:38px;padding:8px 12px;border-radius:10px;border:none;' +
            'background:#3b82f6;color:#fff;font-size:12px;font-weight:600;cursor:pointer;';
          localBtn.onclick = function () {
            try {
              window.localStorage.setItem('dosync', 'avoid');
              window.localStorage.removeItem('accountst');
              window.localStorage.removeItem('fallbackRisuToken');
            } catch (e) {}
            window.location.reload();
          };

          var retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.textContent = '다시 시도';
          retryBtn.style.cssText =
            'min-height:38px;padding:8px 14px;border-radius:10px;' +
            'border:1px solid rgba(148,163,184,0.4);background:transparent;' +
            'color:#e2e8f0;font-size:12px;font-weight:600;cursor:pointer;';
          retryBtn.onclick = function () {
            window.location.reload();
          };

          btnRow.appendChild(localBtn);
          btnRow.appendChild(retryBtn);
          bar.appendChild(msg);
          bar.appendChild(btnRow);
          (document.body || document.documentElement).appendChild(bar);
        }
      } catch (e) {}
    }, 1500);
  } catch (e) {}

  // Expose lightweight runtime status for parent Kora Studio
  window.__koraRisuBridge = {
    version: '1.7.0',
    flushNow: flushRisuDbNow,
    setLanguage: applyRisuLanguage,
  };
})();
