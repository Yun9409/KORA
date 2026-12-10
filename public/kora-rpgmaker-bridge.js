/**
 * Kora Studio — RPG Maker MV / MZ Runtime Bridge
 * Automatically injected into MV/MZ index.html served via Kora Studio.
 *
 * Capabilities:
 * - Locale Emulator runtime spoofing (navigator.language, Intl, timezone offset, CJK Windows font fallback)
 * - Per-game save isolation on shared https://localhost origin (MV localStorage & MZ localforage)
 * - Built-in RPG Maker MV/MZ Cheat Engine (God Mode, No-Clip, No Encounter, Gold, Party Stats, Items, Switches, Variables, Teleport, Force Save, Battle Win/Escape)
 * - Virtual Gamepad input bridge (Input._currentState + synthetic KeyboardEvent)
 * - WebAudio auto-unlock on mobile touch + master mute control
 * - Speed multiplier (1x / 1.5x / 2x) without breaking timers or animations
 * - Responsive mobile/tablet viewport scaling with accurate touch coordinate mapping
 * - Optional non-blocking real-time AI dialogue & choice translator bridge
 * - PixiJS WebGL screen capture (`SceneManager.snap`) for Vision OCR image translation overlay
 * - Save export/import backup & crash/error reporting to parent Kora UI
 */
(function () {
  if (window.__KORA_RPGMAKER_BRIDGE_LOADED__) return;
  window.__KORA_RPGMAKER_BRIDGE_LOADED__ = true;

  // 0A. Restore pristine native browser XMLHttpRequest & fetch inside the game iframe!
  // Capacitor's DOCUMENT_START_SCRIPT injects CapacitorHttp into same-origin iframes, which
  // replaces window.XMLHttpRequest (dropping xhr.open's 3rd `async` arg and breaking instanceof/prototype)
  // and wraps window.fetch. Games under /rpgmaker/* only load local same-origin assets and need native XHR/fetch.
  (function restoreNativeHttpInGameFrame() {
    try {
      if (window.location && window.location.protocol === 'blob:') return;
      if (typeof window.CapacitorWebFetch === 'function') {
        window.fetch = window.CapacitorWebFetch;
      }
      var origXhr = window.CapacitorWebXMLHttpRequest;
      if (origXhr && typeof origXhr.fullObject === 'function') {
        var proto = origXhr.prototype || origXhr.fullObject.prototype;
        if (proto) {
          if (typeof origXhr.open === 'function') proto.open = origXhr.open;
          if (typeof origXhr.send === 'function') proto.send = origXhr.send;
          if (typeof origXhr.abort === 'function') proto.abort = origXhr.abort;
          if (typeof origXhr.setRequestHeader === 'function') proto.setRequestHeader = origXhr.setRequestHeader;
          if (typeof origXhr.getAllResponseHeaders === 'function') proto.getAllResponseHeaders = origXhr.getAllResponseHeaders;
          if (typeof origXhr.getResponseHeader === 'function') proto.getResponseHeader = origXhr.getResponseHeader;
        }
        window.XMLHttpRequest = origXhr.fullObject;
      }
    } catch (_) {
      // Never block game boot
    }
  })();

  var GAME_ID = (function detectGameId() {
    if (window.__KORA_RPG_GAME_ID__) return String(window.__KORA_RPG_GAME_ID__);
    try {
      var m = (window.location.pathname || '').match(/^\/rpgmaker\/([^/]+)\//);
      if (m && m[1]) return decodeURIComponent(m[1]);
    } catch (_) {
      // ignore
    }
    return 'default';
  })();

  var DECLARED_ENGINE = window.__KORA_GAME_ENGINE__ ? String(window.__KORA_GAME_ENGINE__) : 'unknown';
  var IS_GENERIC_WEB_ENGINE =
    DECLARED_ENGINE === 'TYRANO' ||
    DECLARED_ENGINE === 'UNITY' ||
    DECLARED_ENGINE === 'GODOT' ||
    DECLARED_ENGINE === 'RENPY' ||
    DECLARED_ENGINE === 'TWINE' ||
    DECLARED_ENGINE === 'CONSTRUCT' ||
    DECLARED_ENGINE === 'GAMEMAKER' ||
    DECLARED_ENGINE === 'HTML5';
  var SKIP_NODE_NWJS_SHIM =
    DECLARED_ENGINE === 'UNITY' ||
    DECLARED_ENGINE === 'GODOT' ||
    DECLARED_ENGINE === 'RENPY' ||
    DECLARED_ENGINE === 'TWINE' ||
    DECLARED_ENGINE === 'CONSTRUCT' ||
    DECLARED_ENGINE === 'GAMEMAKER';

  // 0A-2. Node.js / NW.js Compatibility Shim for PC-targeted RPG Maker MV/MZ & TyranoScript builds
  // Fixes games whose js/rpg_managers.js or PC-only plugins call require('fs'), require('path'),
  // require('nw.gui'), process.mainModule.filename, or Buffer at top level without checking browser mode.
  // Skipped for WASM/Emscripten engines (Unity, Godot, Ren'Py, Construct, GameMaker, Twine) so they stay in browser mode.
  if (!SKIP_NODE_NWJS_SHIM) (function installNodeNwjsCompatShim() {
    try {
      if (typeof window.global === 'undefined') {
        window.global = window;
      }

      // Lightweight Buffer polyfill backed by Uint8Array
      if (typeof window.Buffer === 'undefined') {
        var utf8Enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
        var utf8Dec = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

        function strToBytes(str, encoding) {
          var enc = String(encoding || 'utf8').toLowerCase();
          if (enc === 'base64') {
            var bin = atob(str);
            var out = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
            return out;
          }
          if (enc === 'hex') {
            var clean = str.replace(/[^0-9a-f]/gi, '');
            var hexOut = new Uint8Array(Math.floor(clean.length / 2));
            for (var h = 0; h < hexOut.length; h++) {
              hexOut[h] = parseInt(clean.substr(h * 2, 2), 16) || 0;
            }
            return hexOut;
          }
          if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
            var raw = new Uint8Array(str.length);
            for (var j = 0; j < str.length; j++) raw[j] = str.charCodeAt(j) & 0xff;
            return raw;
          }
          if (utf8Enc) return utf8Enc.encode(str);
          var fallback = new Uint8Array(str.length);
          for (var k = 0; k < str.length; k++) fallback[k] = str.charCodeAt(k) & 0xff;
          return fallback;
        }

        function attachBufferMethods(u8) {
          u8._isBuffer = true;
          u8.toString = function (encoding, start, end) {
            var slice = (start !== undefined || end !== undefined) ? u8.subarray(start || 0, end) : u8;
            var enc = String(encoding || 'utf8').toLowerCase();
            if (enc === 'base64') {
              var chunks = [];
              for (var i = 0; i < slice.length; i += 0x8000) {
                chunks.push(String.fromCharCode.apply(null, slice.subarray(i, i + 0x8000)));
              }
              return btoa(chunks.join(''));
            }
            if (enc === 'hex') {
              var s = '';
              for (var h = 0; h < slice.length; h++) {
                s += (slice[h] < 16 ? '0' : '') + slice[h].toString(16);
              }
              return s;
            }
            if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
              var bin = '';
              for (var j = 0; j < slice.length; j++) bin += String.fromCharCode(slice[j]);
              return bin;
            }
            if (utf8Dec) return utf8Dec.decode(slice);
            var txt = '';
            for (var k = 0; k < slice.length; k++) txt += String.fromCharCode(slice[k]);
            return txt;
          };
          u8.equals = function (other) {
            if (!other || other.length !== u8.length) return false;
            for (var i = 0; i < u8.length; i++) if (u8[i] !== other[i]) return false;
            return true;
          };
          return u8;
        }

        var BufferShim = function (arg, encoding) {
          if (typeof arg === 'number') return attachBufferMethods(new Uint8Array(arg));
          return BufferShim.from(arg, encoding);
        };
        BufferShim.from = function (input, encoding) {
          if (typeof input === 'string') return attachBufferMethods(strToBytes(input, encoding));
          if (input instanceof ArrayBuffer) return attachBufferMethods(new Uint8Array(input));
          if (ArrayBuffer.isView(input)) {
            return attachBufferMethods(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
          }
          if (Array.isArray(input)) return attachBufferMethods(new Uint8Array(input));
          return attachBufferMethods(new Uint8Array(0));
        };
        BufferShim.alloc = function (size, fill) {
          var u8 = new Uint8Array(Math.max(0, Number(size) || 0));
          if (typeof fill === 'number') u8.fill(fill);
          return attachBufferMethods(u8);
        };
        BufferShim.allocUnsafe = function (size) {
          return BufferShim.alloc(size);
        };
        BufferShim.isBuffer = function (obj) {
          return Boolean(obj && (obj._isBuffer || obj instanceof Uint8Array));
        };
        BufferShim.byteLength = function (str, encoding) {
          if (typeof str !== 'string') return (str && str.byteLength) || 0;
          return strToBytes(str, encoding).length;
        };
        BufferShim.concat = function (list, totalLength) {
          var arr = Array.isArray(list) ? list : [];
          var len = typeof totalLength === 'number'
            ? totalLength
            : arr.reduce(function (acc, item) { return acc + (item ? item.length : 0); }, 0);
          var out = new Uint8Array(len);
          var offset = 0;
          for (var i = 0; i < arr.length && offset < len; i++) {
            var item = arr[i];
            if (!item) continue;
            var take = Math.min(item.length, len - offset);
            out.set(item.subarray ? item.subarray(0, take) : item.slice(0, take), offset);
            offset += take;
          }
          return attachBufferMethods(out);
        };
        window.Buffer = BufferShim;
      }

      // EventEmitter helper for process / nw.Window / streams
      function MiniEventEmitter() {
        this._events = Object.create(null);
      }
      MiniEventEmitter.prototype.on = function (ev, fn) {
        if (typeof fn !== 'function') return this;
        if (!this._events[ev]) this._events[ev] = [];
        this._events[ev].push(fn);
        return this;
      };
      MiniEventEmitter.prototype.addListener = MiniEventEmitter.prototype.on;
      MiniEventEmitter.prototype.once = function (ev, fn) {
        if (typeof fn !== 'function') return this;
        var self = this;
        var wrap = function () {
          self.removeListener(ev, wrap);
          fn.apply(self, arguments);
        };
        return this.on(ev, wrap);
      };
      MiniEventEmitter.prototype.removeListener = function (ev, fn) {
        var list = this._events[ev];
        if (!list) return this;
        this._events[ev] = list.filter(function (f) { return f !== fn; });
        return this;
      };
      MiniEventEmitter.prototype.off = MiniEventEmitter.prototype.removeListener;
      MiniEventEmitter.prototype.removeAllListeners = function (ev) {
        if (ev) delete this._events[ev];
        else this._events = Object.create(null);
        return this;
      };
      MiniEventEmitter.prototype.emit = function (ev) {
        var list = this._events[ev];
        if (!list || !list.length) return false;
        var args = Array.prototype.slice.call(arguments, 1);
        for (var i = 0; i < list.length; i++) {
          try { list[i].apply(this, args); } catch (_) {}
        }
        return true;
      };
      MiniEventEmitter.prototype.setMaxListeners = function () { return this; };

      // Process shim
      // NOTE: Deliberately omit `versions.node` so Emscripten WASM runtimes (RPG Maker MZ
      // effekseer.min.js & vorbisdecoder.js) detect ENVIRONMENT_IS_WEB instead of Node CLI
      // and load .wasm cleanly via fetch/WebAssembly.instantiateStreaming, while Utils.isNwjs()
      // (`typeof require === 'function' && typeof process === 'object'`) remains true!
      if (typeof window.__dirname === 'undefined') window.__dirname = '/';
      if (typeof window.__filename === 'undefined') window.__filename = '/index.html';
      if (typeof window.process === 'undefined') {
        var proc = new MiniEventEmitter();
        proc.platform = 'win32';
        proc.arch = 'x64';
        proc.env = {};
        proc.argv = ['nw', '/index.html'];
        proc.execPath = '/Game.exe';
        proc.execArgv = [];
        proc.pid = 1001;
        proc.version = 'v18.18.0';
        proc.versions = { nw: '0.78.0', chromium: '116.0.0.0', v8: '11.6.0' };
        proc.mainModule = { filename: '/index.html', id: '.', exports: {}, loaded: true, paths: ['/node_modules'] };
        proc.cwd = function () { return '/'; };
        proc.chdir = function () {};
        proc.exit = function () {};
        proc.nextTick = function (fn) {
          var args = Array.prototype.slice.call(arguments, 1);
          Promise.resolve().then(function () { if (typeof fn === 'function') fn.apply(null, args); });
        };
        proc.hrtime = function (prev) {
          var ms = performance && performance.now ? performance.now() : Date.now();
          var sec = Math.floor(ms / 1000);
          var ns = Math.floor((ms % 1000) * 1e6);
          if (Array.isArray(prev)) {
            sec -= prev[0];
            ns -= prev[1];
            if (ns < 0) { sec -= 1; ns += 1e9; }
          }
          return [sec, ns];
        };
        window.process = proc;
      }

      // Path shim (POSIX + Windows backslash aware)
      function normalizePath(p) {
        if (typeof p !== 'string' || !p) return '.';
        var s = p.replace(/\\/g, '/');
        var isAbs = s.charAt(0) === '/';
        var parts = s.split('/');
        var out = [];
        for (var i = 0; i < parts.length; i++) {
          var seg = parts[i];
          if (!seg || seg === '.') continue;
          if (seg === '..') {
            if (out.length && out[out.length - 1] !== '..') out.pop();
            else if (!isAbs) out.push('..');
          } else {
            out.push(seg);
          }
        }
        var res = (isAbs ? '/' : '') + out.join('/');
        return res || (isAbs ? '/' : '.');
      }

      var pathShim = {
        sep: '/',
        delimiter: ':',
        normalize: normalizePath,
        isAbsolute: function (p) {
          return typeof p === 'string' && (/^\//.test(p) || /^[a-zA-Z]:[\\/]/.test(p));
        },
        join: function () {
          var parts = [];
          for (var i = 0; i < arguments.length; i++) {
            var a = arguments[i];
            if (typeof a === 'string' && a.length > 0) parts.push(a);
          }
          return parts.length ? normalizePath(parts.join('/')) : '.';
        },
        resolve: function () {
          var resolved = '';
          for (var i = arguments.length - 1; i >= 0; i--) {
            var seg = arguments[i];
            if (typeof seg !== 'string' || !seg) continue;
            resolved = resolved ? (seg + '/' + resolved) : seg;
            if (pathShim.isAbsolute(seg)) break;
          }
          if (!pathShim.isAbsolute(resolved)) resolved = '/' + resolved;
          return normalizePath(resolved);
        },
        dirname: function (p) {
          var s = normalizePath(p);
          if (s === '/' || s === '.') return s;
          var idx = s.lastIndexOf('/');
          if (idx < 0) return '.';
          if (idx === 0) return '/';
          return s.slice(0, idx);
        },
        basename: function (p, ext) {
          var s = normalizePath(p);
          if (s === '/') return '';
          var idx = s.lastIndexOf('/');
          var base = idx >= 0 ? s.slice(idx + 1) : s;
          if (ext && base.endsWith(ext)) base = base.slice(0, base.length - ext.length);
          return base;
        },
        extname: function (p) {
          var base = pathShim.basename(p);
          var dot = base.lastIndexOf('.');
          return dot > 0 ? base.slice(dot) : '';
        },
        relative: function (from, to) {
          var f = pathShim.resolve(from).split('/').filter(Boolean);
          var t = pathShim.resolve(to).split('/').filter(Boolean);
          var i = 0;
          while (i < f.length && i < t.length && f[i] === t[i]) i++;
          var up = [];
          for (var j = i; j < f.length; j++) up.push('..');
          return up.concat(t.slice(i)).join('/') || '.';
        },
        parse: function (p) {
          var dir = pathShim.dirname(p);
          var base = pathShim.basename(p);
          var ext = pathShim.extname(p);
          var name = ext ? base.slice(0, base.length - ext.length) : base;
          return { root: pathShim.isAbsolute(p) ? '/' : '', dir: dir, base: base, ext: ext, name: name };
        },
        format: function (obj) {
          if (!obj) return '';
          var dir = obj.dir || obj.root || '';
          var base = obj.base || ((obj.name || '') + (obj.ext || ''));
          return dir ? pathShim.join(dir, base) : base;
        },
      };
      pathShim.posix = pathShim;
      pathShim.win32 = pathShim;

      // Virtual FS shim: localStorage-persisted writes + sync-XHR game-asset reads
      var VFS_PREFIX = 'kora_vfs_' + GAME_ID + ':';
      var vfsMemFiles = Object.create(null);
      var vfsDirs = Object.create(null);
      var xhrExistsCache = Object.create(null);
      ['', 'save', 'data', 'js', 'js/libs', 'js/plugins', 'img', 'audio', 'fonts', 'icon', 'movies'].forEach(function (d) {
        vfsDirs[d] = true;
      });

      function normVfsKey(rawPath) {
        if (typeof rawPath !== 'string') rawPath = String(rawPath || '');
        var s = rawPath.replace(/\\/g, '/');
        // Strip http(s)://host/rpgmaker/<id>/, /rpgmaker/<id>/, and file:// prefixes cleanly
        s = s.replace(/^https?:\/\/[^/]+\/rpgmaker\/[^/]+\//i, '');
        s = s.replace(/^\/rpgmaker\/[^/]+\//i, '');
        s = s.replace(/^file:\/+/i, '/');
        s = s.replace(/^[a-zA-Z]:/, '');
        s = normalizePath(s).replace(/^\/+/, '').replace(/^\.\//, '');
        if (s === '.') s = '';
        return s;
      }

      var VFS_BIN_TAG = '__kora_b64__:';

      // Hydrate previously persisted VFS files for this game
      try {
        var ls = window.localStorage;
        if (ls) {
          for (var li = 0; li < ls.length; li++) {
            var lk = ls.key(li);
            if (lk && lk.indexOf(VFS_PREFIX) === 0) {
              var rel = lk.slice(VFS_PREFIX.length);
              var storedVal = ls.getItem(lk) || '';
              if (storedVal.indexOf(VFS_BIN_TAG) === 0) {
                vfsMemFiles[rel] = window.Buffer.from(storedVal.slice(VFS_BIN_TAG.length), 'base64');
              } else {
                vfsMemFiles[rel] = storedVal;
              }
              var parentDir = pathShim.dirname('/' + rel).replace(/^\/+/, '');
              if (parentDir && parentDir !== '.') vfsDirs[parentDir] = true;
            }
          }
        }
      } catch (_) {}

      function makeStatObj(isDir, size) {
        var now = new Date();
        return {
          size: size || 0,
          mtime: now,
          ctime: now,
          atime: now,
          birthtime: now,
          mtimeMs: now.getTime(),
          ctimeMs: now.getTime(),
          atimeMs: now.getTime(),
          birthtimeMs: now.getTime(),
          isFile: function () { return !isDir; },
          isDirectory: function () { return Boolean(isDir); },
          isSymbolicLink: function () { return false; },
          isBlockDevice: function () { return false; },
          isCharacterDevice: function () { return false; },
          isFIFO: function () { return false; },
          isSocket: function () { return false; },
        };
      }

      function stripLeadingDotDot(raw) {
        var s = normVfsKey(raw);
        while (s.indexOf('../') === 0) s = s.slice(3);
        if (s === '..') s = '';
        return s;
      }

      function isVirtualSaveOnlyPath(cleanKey) {
        return cleanKey === 'save' || cleanKey.indexOf('save/') === 0;
      }

      function syncFetchAssetText(relKey) {
        var clean = stripLeadingDotDot(relKey);
        if (!clean || isVirtualSaveOnlyPath(clean)) return null;
        try {
          var xhr = new XMLHttpRequest();
          xhr.open('GET', clean, false);
          xhr.send(null);
          if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
            xhrExistsCache[clean] = true;
            return xhr.responseText;
          }
        } catch (_) {}
        xhrExistsCache[clean] = false;
        return null;
      }

      function syncFetchAssetBytes(relKey) {
        var clean = stripLeadingDotDot(relKey);
        if (!clean || isVirtualSaveOnlyPath(clean)) return null;
        try {
          var xhr = new XMLHttpRequest();
          xhr.open('GET', clean, false);
          if (typeof xhr.overrideMimeType === 'function') {
            xhr.overrideMimeType('text/plain; charset=x-user-defined');
          }
          xhr.send(null);
          if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
            xhrExistsCache[clean] = true;
            var raw = xhr.responseText || '';
            var u8 = new Uint8Array(raw.length);
            for (var i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i) & 0xff;
            return window.Buffer.from(u8);
          }
        } catch (_) {}
        xhrExistsCache[clean] = false;
        return null;
      }

      var xhrDirCache = Object.create(null);
      function syncListRealDir(relDir) {
        var clean = stripLeadingDotDot(relDir);
        if (Object.prototype.hasOwnProperty.call(xhrDirCache, clean)) {
          return xhrDirCache[clean];
        }
        try {
          var xhr = new XMLHttpRequest();
          xhr.open('GET', '__kora_fs_list__?dir=' + encodeURIComponent(clean), false);
          xhr.send(null);
          if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) {
            var parsed = JSON.parse(xhr.responseText);
            if (Array.isArray(parsed)) {
              xhrDirCache[clean] = parsed;
              return parsed;
            }
          }
        } catch (_) {}
        xhrDirCache[clean] = null;
        return null;
      }

      function syncCheckAssetExists(relKey) {
        var clean = stripLeadingDotDot(relKey);
        if (!clean || isVirtualSaveOnlyPath(clean)) return false;
        if (Object.prototype.hasOwnProperty.call(xhrExistsCache, clean)) {
          return xhrExistsCache[clean];
        }
        try {
          var xhr = new XMLHttpRequest();
          xhr.open('HEAD', clean, false);
          xhr.send(null);
          if (xhr.status >= 200 && xhr.status < 300) {
            xhrExistsCache[clean] = true;
            return true;
          }
        } catch (_) {}
        if (syncFetchAssetText(clean) !== null) return true;
        if (syncListRealDir(clean) !== null) {
          vfsDirs[clean] = true;
          return true;
        }
        return false;
      }

      // Share internal asset probe & directory listing helpers with the bridge's PluginManager dependency checker
      window.__KORA_ASSET_EXISTS__ = syncCheckAssetExists;
      window.__KORA_LIST_DIR__ = syncListRealDir;

      function getEncodingOption(opts) {
        if (typeof opts === 'string') return opts;
        if (opts && typeof opts === 'object' && typeof opts.encoding === 'string') return opts.encoding;
        return null;
      }

      var fsShim = {
        constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 },
        existsSync: function (p) {
          var key = stripLeadingDotDot(p);
          if (Object.prototype.hasOwnProperty.call(vfsMemFiles, key)) return true;
          if (vfsDirs[key]) return true;
          if (isVirtualSaveOnlyPath(key)) return false;
          return syncCheckAssetExists(key);
        },
        mkdirSync: function (p) {
          var key = stripLeadingDotDot(p);
          if (!key) return;
          var parts = key.split('/');
          var acc = '';
          for (var i = 0; i < parts.length; i++) {
            acc = acc ? (acc + '/' + parts[i]) : parts[i];
            vfsDirs[acc] = true;
          }
        },
        writeFileSync: function (p, data, opts) {
          var key = stripLeadingDotDot(p);
          var parentDir = pathShim.dirname('/' + key).replace(/^\/+/, '');
          if (parentDir && parentDir !== '.') fsShim.mkdirSync(parentDir);
          var isBin = data && (data._isBuffer || data instanceof Uint8Array || data instanceof ArrayBuffer);
          if (isBin) {
            var buf = window.Buffer.from(data);
            vfsMemFiles[key] = buf;
            try {
              if (window.localStorage) {
                window.localStorage.setItem(VFS_PREFIX + key, VFS_BIN_TAG + buf.toString('base64'));
              }
            } catch (_) {}
            return;
          }
          var strData = typeof data === 'string'
            ? data
            : (data && typeof data.toString === 'function' ? data.toString(getEncodingOption(opts) || 'utf8') : String(data || ''));
          vfsMemFiles[key] = strData;
          try {
            if (window.localStorage) window.localStorage.setItem(VFS_PREFIX + key, strData);
          } catch (_) {}
        },
        appendFileSync: function (p, data, opts) {
          var key = stripLeadingDotDot(p);
          var prevRaw = Object.prototype.hasOwnProperty.call(vfsMemFiles, key) ? vfsMemFiles[key] : '';
          var prev = typeof prevRaw === 'string' ? prevRaw : (prevRaw && typeof prevRaw.toString === 'function' ? prevRaw.toString('utf8') : '');
          var add = typeof data === 'string' ? data : String(data || '');
          fsShim.writeFileSync(key, prev + add, opts);
        },
        readFileSync: function (p, opts) {
          var key = stripLeadingDotDot(p);
          var enc = getEncodingOption(opts);
          if (Object.prototype.hasOwnProperty.call(vfsMemFiles, key)) {
            var memVal = vfsMemFiles[key];
            if (typeof memVal === 'string') {
              return enc ? memVal : window.Buffer.from(memVal, 'utf8');
            }
            var memBuf = window.Buffer.from(memVal);
            return enc ? memBuf.toString(enc) : memBuf;
          }
          if (!isVirtualSaveOnlyPath(key)) {
            if (enc) {
              var content = syncFetchAssetText(key);
              if (content !== null) return content;
            } else {
              var bytes = syncFetchAssetBytes(key);
              if (bytes !== null) return bytes;
            }
          }
          var err = new Error("ENOENT: no such file or directory, open '" + p + "'");
          err.code = 'ENOENT';
          throw err;
        },
        unlinkSync: function (p) {
          var key = stripLeadingDotDot(p);
          delete vfsMemFiles[key];
          try {
            if (window.localStorage) window.localStorage.removeItem(VFS_PREFIX + key);
          } catch (_) {}
        },
        rmSync: function (p) { fsShim.unlinkSync(p); },
        rmdirSync: function (p) { delete vfsDirs[stripLeadingDotDot(p)]; },
        renameSync: function (oldP, newP) {
          var oldKey = stripLeadingDotDot(oldP);
          if (Object.prototype.hasOwnProperty.call(vfsMemFiles, oldKey)) {
            fsShim.writeFileSync(newP, vfsMemFiles[oldKey]);
            fsShim.unlinkSync(oldKey);
          }
        },
        copyFileSync: function (src, dest) {
          fsShim.writeFileSync(dest, fsShim.readFileSync(src, 'utf8'));
        },
        readdirSync: function (p) {
          var dirKey = stripLeadingDotDot(p);
          var prefix = dirKey ? (dirKey + '/') : '';
          var names = Object.create(null);
          var realList = syncListRealDir(dirKey);
          if (Array.isArray(realList)) {
            for (var ri = 0; ri < realList.length; ri++) {
              if (realList[ri]) names[realList[ri]] = true;
            }
          }
          Object.keys(vfsMemFiles).forEach(function (k) {
            if (k.indexOf(prefix) === 0) {
              var rest = k.slice(prefix.length);
              var seg = rest.split('/')[0];
              if (seg) names[seg] = true;
            }
          });
          Object.keys(vfsDirs).forEach(function (d) {
            if (d && d.indexOf(prefix) === 0) {
              var rest = d.slice(prefix.length);
              var seg = rest.split('/')[0];
              if (seg) names[seg] = true;
            }
          });
          return Object.keys(names);
        },
        statSync: function (p) {
          var key = stripLeadingDotDot(p);
          if (Object.prototype.hasOwnProperty.call(vfsMemFiles, key)) {
            return makeStatObj(false, vfsMemFiles[key].length);
          }
          if (vfsDirs[key]) return makeStatObj(true, 0);
          var realList = syncListRealDir(key);
          if (realList !== null) {
            vfsDirs[key] = true;
            return makeStatObj(true, 0);
          }
          var txt = syncFetchAssetText(key);
          if (txt !== null) return makeStatObj(false, txt.length);
          var err = new Error("ENOENT: no such file or directory, stat '" + p + "'");
          err.code = 'ENOENT';
          throw err;
        },
        lstatSync: function (p) { return fsShim.statSync(p); },
        accessSync: function (p) {
          if (!fsShim.existsSync(p)) {
            var err = new Error("ENOENT: no such file or directory, access '" + p + "'");
            err.code = 'ENOENT';
            throw err;
          }
        },
        chmodSync: function () {},
        realpathSync: function (p) { return '/' + normVfsKey(p); },
        openSync: function () { return 1; },
        closeSync: function () {},
        writeSync: function () { return 0; },
        readSync: function () { return 0; },
        watch: function () { return { close: function () {} }; },
        createWriteStream: function (p) {
          var chunks = [];
          var emitter = new MiniEventEmitter();
          emitter.write = function (c) { chunks.push(String(c || '')); return true; };
          emitter.end = function (c, cb) {
            if (c !== undefined && typeof c !== 'function') chunks.push(String(c));
            fsShim.writeFileSync(p, chunks.join(''));
            emitter.emit('finish');
            if (typeof c === 'function') c();
            if (typeof cb === 'function') cb();
          };
          return emitter;
        },
        createReadStream: function (p) {
          var emitter = new MiniEventEmitter();
          Promise.resolve().then(function () {
            try {
              var data = fsShim.readFileSync(p);
              emitter.emit('data', data);
              emitter.emit('end');
            } catch (e) {
              emitter.emit('error', e);
            }
          });
          return emitter;
        },
      };
      // Callback async wrappers + fs.promises
      function wrapAsync(syncFn) {
        return function () {
          var args = Array.prototype.slice.call(arguments);
          var cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
          Promise.resolve().then(function () {
            try {
              var res = syncFn.apply(fsShim, args);
              if (cb) cb(null, res);
            } catch (e) {
              if (cb) cb(e);
            }
          });
        };
      }
      fsShim.readFile = wrapAsync(fsShim.readFileSync);
      fsShim.writeFile = wrapAsync(fsShim.writeFileSync);
      fsShim.appendFile = wrapAsync(fsShim.appendFileSync);
      fsShim.mkdir = wrapAsync(fsShim.mkdirSync);
      fsShim.unlink = wrapAsync(fsShim.unlinkSync);
      fsShim.rm = wrapAsync(fsShim.rmSync);
      fsShim.rmdir = wrapAsync(fsShim.rmdirSync);
      fsShim.readdir = wrapAsync(fsShim.readdirSync);
      fsShim.stat = wrapAsync(fsShim.statSync);
      fsShim.lstat = wrapAsync(fsShim.lstatSync);
      fsShim.rename = wrapAsync(fsShim.renameSync);
      fsShim.copyFile = wrapAsync(fsShim.copyFileSync);
      fsShim.access = wrapAsync(fsShim.accessSync);
      fsShim.exists = function (p, cb) {
        Promise.resolve().then(function () { if (typeof cb === 'function') cb(fsShim.existsSync(p)); });
      };
      fsShim.promises = {
        readFile: function (p, o) { return Promise.resolve().then(function () { return fsShim.readFileSync(p, o); }); },
        writeFile: function (p, d, o) { return Promise.resolve().then(function () { fsShim.writeFileSync(p, d, o); }); },
        appendFile: function (p, d, o) { return Promise.resolve().then(function () { fsShim.appendFileSync(p, d, o); }); },
        mkdir: function (p) { return Promise.resolve().then(function () { fsShim.mkdirSync(p); }); },
        unlink: function (p) { return Promise.resolve().then(function () { fsShim.unlinkSync(p); }); },
        rm: function (p) { return Promise.resolve().then(function () { fsShim.rmSync(p); }); },
        rmdir: function (p) { return Promise.resolve().then(function () { fsShim.rmdirSync(p); }); },
        readdir: function (p) { return Promise.resolve().then(function () { return fsShim.readdirSync(p); }); },
        stat: function (p) { return Promise.resolve().then(function () { return fsShim.statSync(p); }); },
        lstat: function (p) { return Promise.resolve().then(function () { return fsShim.lstatSync(p); }); },
        rename: function (a, b) { return Promise.resolve().then(function () { fsShim.renameSync(a, b); }); },
        copyFile: function (a, b) { return Promise.resolve().then(function () { fsShim.copyFileSync(a, b); }); },
        access: function (p) { return Promise.resolve().then(function () { fsShim.accessSync(p); }); },
      };

      // NW.js (nw / nw.gui) shim
      var nwWin = new MiniEventEmitter();
      nwWin.window = window;
      nwWin.title = document.title || 'RPG Maker';
      nwWin.width = window.innerWidth || 816;
      nwWin.height = window.innerHeight || 624;
      nwWin.x = 0;
      nwWin.y = 0;
      nwWin.zoomLevel = 0;
      nwWin.isFullscreen = false;
      nwWin.menu = null;
      ['show', 'hide', 'focus', 'blur', 'close', 'reload', 'reloadIgnoringCache',
       'maximize', 'unmaximize', 'minimize', 'restore', 'resizeTo', 'resizeBy',
       'moveTo', 'moveBy', 'setPosition', 'setMaximumSize', 'setMinimumSize',
       'setResizable', 'setAlwaysOnTop', 'showDevTools', 'closeDevTools',
       'setShowInTaskbar', 'setTitle', 'requestAttention'].forEach(function (m) {
        nwWin[m] = function () {};
      });
      nwWin.enterFullscreen = function () { nwWin.isFullscreen = true; };
      nwWin.leaveFullscreen = function () { nwWin.isFullscreen = false; };
      nwWin.toggleFullscreen = function () { nwWin.isFullscreen = !nwWin.isFullscreen; };

      function DummyMenu() { this.items = []; }
      DummyMenu.prototype.append = function (item) { this.items.push(item); };
      DummyMenu.prototype.insert = function (item) { this.items.push(item); };
      DummyMenu.prototype.remove = function () {};
      DummyMenu.prototype.createMacBuiltin = function () {};
      function DummyMenuItem(opts) { Object.assign(this, opts || {}); }

      var nwShim = {
        Window: {
          get: function () { return nwWin; },
          open: function () { return nwWin; },
        },
        App: {
          argv: [],
          fullArgv: [],
          filteredArgv: [],
          dataPath: '/kora-data',
          manifest: {},
          quit: function () {},
          closeAllWindows: function () {},
          clearCache: function () {},
          registerGlobalHotKey: function () {},
          unregisterGlobalHotKey: function () {},
          on: function () {},
        },
        Shell: {
          openExternal: function () {},
          openItem: function () {},
          showItemInFolder: function () {},
        },
        Screen: {
          Init: function () {},
          screens: [{
            id: 0,
            bounds: { x: 0, y: 0, width: window.innerWidth || 1280, height: window.innerHeight || 720 },
            work_area: { x: 0, y: 0, width: window.innerWidth || 1280, height: window.innerHeight || 720 },
            scaleFactor: window.devicePixelRatio || 1,
            isBuiltIn: true,
          }],
          on: function () {},
        },
        Menu: DummyMenu,
        MenuItem: DummyMenuItem,
        Clipboard: { get: function () { return { get: function () { return ''; }, set: function () {}, clear: function () {} }; } },
        Shortcut: function () {},
      };
      if (typeof window.nw === 'undefined') {
        window.nw = nwShim;
      }

      // Additional lightweight Node core modules
      var osShim = {
        platform: function () { return 'win32'; },
        type: function () { return 'Windows_NT'; },
        arch: function () { return 'x64'; },
        release: function () { return '10.0.19045'; },
        homedir: function () { return '/home'; },
        tmpdir: function () { return '/tmp'; },
        hostname: function () { return 'kora-mobile'; },
        EOL: '\n',
        cpus: function () { return [{ model: 'ARM64', speed: 2400 }]; },
        totalmem: function () { return 8 * 1024 * 1024 * 1024; },
        freemem: function () { return 6 * 1024 * 1024 * 1024; },
        userInfo: function () { return { username: 'player', homedir: '/home' }; },
      };

      var cryptoShim = {
        randomBytes: function (n) {
          var arr = new Uint8Array(Math.max(0, Number(n) || 0));
          if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(arr);
          } else {
            for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
          }
          return window.Buffer.from(arr);
        },
        randomUUID: function () {
          if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
          return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = (Math.random() * 16) | 0;
            return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
          });
        },
        createHash: function () {
          var acc = '';
          return {
            update: function (d) { acc += String(d || ''); return this; },
            digest: function () {
              var h = 2166136261;
              for (var i = 0; i < acc.length; i++) {
                h ^= acc.charCodeAt(i);
                h = Math.imul(h, 16777619);
              }
              return ('00000000' + (h >>> 0).toString(16)).slice(-8);
            },
          };
        },
      };

      var utilShim = {
        format: function () { return Array.prototype.slice.call(arguments).join(' '); },
        inspect: function (v) { try { return JSON.stringify(v); } catch (_) { return String(v); } },
        inherits: function (ctor, superCtor) {
          ctor.super_ = superCtor;
          ctor.prototype = Object.create(superCtor.prototype, {
            constructor: { value: ctor, enumerable: false, writable: true, configurable: true },
          });
        },
        promisify: function (fn) {
          return function () {
            var args = Array.prototype.slice.call(arguments);
            return new Promise(function (resolve, reject) {
              args.push(function (err, val) { if (err) reject(err); else resolve(val); });
              fn.apply(null, args);
            });
          };
        },
        TextDecoder: typeof TextDecoder !== 'undefined' ? TextDecoder : undefined,
        TextEncoder: typeof TextEncoder !== 'undefined' ? TextEncoder : undefined,
      };

      var childProcessShim = {
        exec: function (_cmd, _opts, cb) {
          var fn = typeof _opts === 'function' ? _opts : cb;
          if (typeof fn === 'function') fn(null, '', '');
          return new MiniEventEmitter();
        },
        execSync: function () { return ''; },
        spawn: function () { return new MiniEventEmitter(); },
        execFile: function (_f, _a, _o, cb) {
          var fn = typeof _a === 'function' ? _a : (typeof _o === 'function' ? _o : cb);
          if (typeof fn === 'function') fn(null, '', '');
          return new MiniEventEmitter();
        },
      };

      var electronShim = {
        ipcRenderer: Object.assign(new MiniEventEmitter(), {
          send: function () {},
          sendSync: function () { return null; },
          invoke: function () { return Promise.resolve(null); },
        }),
        shell: nwShim.Shell,
        clipboard: { readText: function () { return ''; }, writeText: function () {} },
        remote: {
          getCurrentWindow: function () { return nwWin; },
          app: { getPath: function () { return '/kora-data'; }, getAppPath: function () { return '/'; }, quit: function () {} },
        },
      };

      var builtinModules = {
        fs: fsShim,
        'fs/promises': fsShim.promises,
        path: pathShim,
        os: osShim,
        'nw.gui': nwShim,
        nw: nwShim,
        electron: electronShim,
        crypto: cryptoShim,
        events: Object.assign(MiniEventEmitter, { EventEmitter: MiniEventEmitter }),
        util: utilShim,
        buffer: { Buffer: window.Buffer },
        process: window.process,
        child_process: childProcessShim,
        url: {
          URL: window.URL,
          URLSearchParams: window.URLSearchParams,
          parse: function (u) { try { return new URL(u, window.location.href); } catch (_) { return { href: u, pathname: u }; } },
          format: function (o) { return (o && o.href) || String(o || ''); },
          fileURLToPath: function (u) { return String(u || '').replace(/^file:\/+/i, '/'); },
          pathToFileURL: function (p) { return new URL('file:///' + normVfsKey(p)); },
        },
        querystring: {
          parse: function (s) {
            var res = {};
            new URLSearchParams(String(s || '')).forEach(function (v, k) { res[k] = v; });
            return res;
          },
          stringify: function (o) { return new URLSearchParams(o || {}).toString(); },
        },
        stream: { Stream: MiniEventEmitter, Readable: MiniEventEmitter, Writable: MiniEventEmitter, Duplex: MiniEventEmitter, Transform: MiniEventEmitter },
        assert: function (cond, msg) { if (!cond) throw new Error(msg || 'Assertion failed'); },
        http: { get: function () { return new MiniEventEmitter(); }, request: function () { return new MiniEventEmitter(); } },
        https: { get: function () { return new MiniEventEmitter(); }, request: function () { return new MiniEventEmitter(); } },
        zlib: {
          gzipSync: function (b) { return window.Buffer.from(b); },
          gunzipSync: function (b) { return window.Buffer.from(b); },
          deflateSync: function (b) { return window.Buffer.from(b); },
          inflateSync: function (b) { return window.Buffer.from(b); },
        },
      };

      function createSafeStubProxy(modName) {
        if (typeof Proxy === 'undefined') return {};
        var fn = function () { return proxy; };
        var proxy = new Proxy(fn, {
          get: function (_target, prop) {
            if (prop === 'then' || prop === 'catch' || prop === 'finally') return undefined;
            if (prop === '__esModule') return false;
            if (prop === 'default') return proxy;
            if (prop === Symbol.toPrimitive) return function () { return ''; };
            if (prop === 'toString') return function () { return '[KoraStub:' + modName + ']'; };
            return proxy;
          },
          apply: function () { return proxy; },
          construct: function () { return proxy; },
        });
        return proxy;
      }

      var cjsCache = Object.create(null);

      if (typeof window.require !== 'function') {
        var koraRequire = function (id) {
          var name = String(id || '').trim();
          var stripped = name.replace(/^node:/i, '');
          if (Object.prototype.hasOwnProperty.call(builtinModules, stripped)) {
            return builtinModules[stripped];
          }
          // Relative or local CommonJS module / JSON file inside the game folder
          if (name.indexOf('./') === 0 || name.indexOf('../') === 0 || name.indexOf('/') === 0 || /\.(?:js|json)$/i.test(name)) {
            var rel = normVfsKey(name);
            var candidates = [rel];
            if (!/\.(?:js|json)$/i.test(rel)) {
              candidates.push(rel + '.js', rel + '.json', rel + '/index.js');
            }
            for (var ci = 0; ci < candidates.length; ci++) {
              var cand = candidates[ci];
              if (Object.prototype.hasOwnProperty.call(cjsCache, cand)) {
                return cjsCache[cand].exports;
              }
              var src = syncFetchAssetText(cand);
              if (src !== null) {
                var mod = { exports: {}, id: cand, filename: '/' + cand, loaded: false };
                cjsCache[cand] = mod;
                if (cand.toLowerCase().endsWith('.json')) {
                  try { mod.exports = JSON.parse(src); } catch (_) { mod.exports = {}; }
                } else {
                  var fn = new Function('exports', 'require', 'module', '__filename', '__dirname', src);
                  fn(mod.exports, koraRequire, mod, '/' + cand, pathShim.dirname('/' + cand));
                }
                mod.loaded = true;
                return mod.exports;
              }
            }
          }
          // Unknown optional PC native addon (e.g. greenworks, discord-rpc, steamworks) -> non-crashing proxy stub
          if (!cjsCache[name]) {
            cjsCache[name] = { exports: createSafeStubProxy(name) };
          }
          return cjsCache[name].exports;
        };
        koraRequire.resolve = function (id) { return String(id || ''); };
        koraRequire.cache = cjsCache;
        window.require = koraRequire;
      }
    } catch (_) {
      // Never block game boot
    }
  })();

  // 0B. Early Locale Emulator Spoofing (must run BEFORE RPG Maker core scripts read navigator/Intl/fonts)
  (function applyEarlyLocaleEmulator() {
    var prof = window.__KORA_LOCALE_PROFILE__;
    if (!prof || typeof prof !== 'object') return;
    try {
      if (prof.spoofNavigator && prof.locale) {
        var lang = String(prof.locale);
        var baseLang = lang.split('-')[0] || lang;
        var langs = Object.freeze(lang === baseLang ? [lang] : [lang, baseLang]);
        try {
          Object.defineProperty(Navigator.prototype, 'language', {
            get: function () { return lang; },
            configurable: true,
          });
        } catch (_) {
          try {
            Object.defineProperty(navigator, 'language', {
              get: function () { return lang; },
              configurable: true,
            });
          } catch (__) {}
        }
        try {
          Object.defineProperty(Navigator.prototype, 'languages', {
            get: function () { return langs; },
            configurable: true,
          });
        } catch (_) {
          try {
            Object.defineProperty(navigator, 'languages', {
              get: function () { return langs; },
              configurable: true,
            });
          } catch (__) {}
        }
      }

      if (prof.spoofTimezone && typeof prof.tzOffsetMinutes === 'number' && isFinite(prof.tzOffsetMinutes)) {
        var targetOffset = prof.tzOffsetMinutes;
        Date.prototype.getTimezoneOffset = function () {
          return targetOffset;
        };
      }

      if (prof.spoofNavigator && prof.locale && window.Intl && window.Intl.DateTimeFormat) {
        var OrigDTF = window.Intl.DateTimeFormat;
        var PatchedDTF = function (locales, options) {
          var effLocales = locales || prof.locale;
          var effOptions = options ? Object.assign({}, options) : {};
          if (prof.spoofTimezone && prof.timezone && !effOptions.timeZone) {
            effOptions.timeZone = prof.timezone;
          }
          return new OrigDTF(effLocales, effOptions);
        };
        PatchedDTF.prototype = OrigDTF.prototype;
        PatchedDTF.supportedLocalesOf = OrigDTF.supportedLocalesOf;
        window.Intl.DateTimeFormat = PatchedDTF;
      }

      // Windows CJK font-family alias fallbacks for Android WebView
      var fb = prof.fontFallback || '';
      var fallbackStack =
        fb === 'jp'
          ? '"Noto Sans CJK JP", "Droid Sans Japanese", "Hiragino Sans", sans-serif'
          : fb === 'sc'
          ? '"Noto Sans CJK SC", "Droid Sans Fallback", sans-serif'
          : fb === 'tc'
          ? '"Noto Sans CJK TC", "Droid Sans Fallback", sans-serif'
          : fb === 'kr'
          ? '"Noto Sans CJK KR", "Apple SD Gothic Neo", sans-serif'
          : 'sans-serif';

      var fontCss =
        '@font-face{font-family:"MS Gothic";src:local("Noto Sans CJK JP"),local("Droid Sans Fallback");}' +
        '@font-face{font-family:"MS PGothic";src:local("Noto Sans CJK JP"),local("Droid Sans Fallback");}' +
        '@font-face{font-family:"MS Mincho";src:local("Noto Serif CJK JP"),local("Noto Sans CJK JP");}' +
        '@font-face{font-family:"Meiryo";src:local("Noto Sans CJK JP"),local("Droid Sans Fallback");}' +
        '@font-face{font-family:"SimSun";src:local("Noto Sans CJK SC"),local("Droid Sans Fallback");}' +
        '@font-face{font-family:"SimHei";src:local("Noto Sans CJK SC"),local("Droid Sans Fallback");}' +
        '@font-face{font-family:"Microsoft YaHei";src:local("Noto Sans CJK SC"),local("Droid Sans Fallback");}' +
        '@font-face{font-family:"Gulim";src:local("Noto Sans CJK KR"),local("Droid Sans Fallback");}' +
        'body{font-family:' + fallbackStack + ';}';

      var styleEl = document.createElement('style');
      styleEl.id = 'kora-locale-font-fallback';
      styleEl.textContent = fontCss;
      (document.head || document.documentElement).appendChild(styleEl);
    } catch (_) {
      // Never block game boot if browser restricts a property
    }
  })();

  var SAVE_PREFIX = 'kora_rm_' + GAME_ID + ':';
  var _rawLsGet = typeof Storage !== 'undefined' ? Storage.prototype.getItem : null;
  var _rawLsSet = typeof Storage !== 'undefined' ? Storage.prototype.setItem : null;
  var _rawLsKey = typeof Storage !== 'undefined' ? Storage.prototype.key : null;
  var _rawLsLenDesc = typeof Storage !== 'undefined' ? Object.getOwnPropertyDescriptor(Storage.prototype, 'length') : null;
  var _rawLsLenGet = _rawLsLenDesc && typeof _rawLsLenDesc.get === 'function' ? _rawLsLenDesc.get : null;

  // 0B. Per-game localStorage isolation for non-MV/MZ Web/WASM games (before game scripts run)
  (function installGenericStorageIsolation() {
    if (!IS_GENERIC_WEB_ENGINE) return;
    try {
      var ls = window.localStorage;
      if (!ls) return;
      var origGet = Storage.prototype.getItem;
      var origSet = Storage.prototype.setItem;
      var origRemove = Storage.prototype.removeItem;
      var origKey = Storage.prototype.key;
      var origClear = Storage.prototype.clear;
      var lengthDesc = Object.getOwnPropertyDescriptor(Storage.prototype, 'length');
      var origLenGet = lengthDesc && typeof lengthDesc.get === 'function' ? lengthDesc.get : null;

      function getScopedRawKeys() {
        var keys = [];
        var total = origLenGet ? origLenGet.call(ls) : 0;
        for (var i = 0; i < total; i++) {
          var rawKey = origKey.call(ls, i);
          if (typeof rawKey === 'string' && rawKey.indexOf(SAVE_PREFIX) === 0) {
            keys.push(rawKey);
          }
        }
        return keys;
      }

      Storage.prototype.getItem = function (k) {
        if (this === ls && typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0 && k.indexOf('kora_vfs_') !== 0) {
          return origGet.call(this, SAVE_PREFIX + k);
        }
        return origGet.call(this, k);
      };
      Storage.prototype.setItem = function (k, v) {
        if (this === ls && typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0 && k.indexOf('kora_vfs_') !== 0) {
          return origSet.call(this, SAVE_PREFIX + k, v);
        }
        return origSet.call(this, k, v);
      };
      Storage.prototype.removeItem = function (k) {
        if (this === ls && typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0 && k.indexOf('kora_vfs_') !== 0) {
          return origRemove.call(this, SAVE_PREFIX + k);
        }
        return origRemove.call(this, k);
      };
      Storage.prototype.key = function (idx) {
        if (this === ls) {
          var scoped = getScopedRawKeys();
          if (idx < 0 || idx >= scoped.length) return null;
          return scoped[idx].slice(SAVE_PREFIX.length);
        }
        return origKey.call(this, idx);
      };
      Storage.prototype.clear = function () {
        if (this === ls) {
          var scoped = getScopedRawKeys();
          for (var i = 0; i < scoped.length; i++) {
            origRemove.call(ls, scoped[i]);
          }
          return;
        }
        if (origClear) return origClear.call(this);
      };
      try {
        Object.defineProperty(Storage.prototype, 'length', {
          configurable: true,
          get: function () {
            if (this === ls) return getScopedRawKeys().length;
            return origLenGet ? origLenGet.call(this) : 0;
          },
        });
      } catch (_) {}
      if (Object.prototype.hasOwnProperty.call(ls, 'getItem')) {
        ls.getItem = function (k) {
          if (typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0 && k.indexOf('kora_vfs_') !== 0) {
            return origGet.call(ls, SAVE_PREFIX + k);
          }
          return origGet.call(ls, k);
        };
        ls.setItem = function (k, v) {
          if (typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0 && k.indexOf('kora_vfs_') !== 0) {
            return origSet.call(ls, SAVE_PREFIX + k, v);
          }
          return origSet.call(ls, k, v);
        };
        ls.removeItem = function (k) {
          if (typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0 && k.indexOf('kora_vfs_') !== 0) {
            return origRemove.call(ls, SAVE_PREFIX + k);
          }
          return origRemove.call(ls, k);
        };
        ls.key = function (idx) {
          var scoped = getScopedRawKeys();
          if (idx < 0 || idx >= scoped.length) return null;
          return scoped[idx].slice(SAVE_PREFIX.length);
        };
        ls.clear = function () {
          var scoped = getScopedRawKeys();
          for (var i = 0; i < scoped.length; i++) {
            origRemove.call(ls, scoped[i]);
          }
        };
        try {
          Object.defineProperty(ls, 'length', {
            configurable: true,
            get: function () {
              return getScopedRawKeys().length;
            },
          });
        } catch (_) {}
      }
    } catch (_) {
      // ignore if storage prototype is locked
    }
  })();

  var state = {
    muted: false,
    prevVolume: 1,
    speed: 1,
    fitMode: 'contain',
    translateEnabled: false,
    translateTargetLang: '한국어',
    engine: DECLARED_ENGINE,
    readyPosted: false,
    pressedInputs: Object.create(null),
    translationCache: Object.create(null),
    lastTranslatedText: '',
    reqSeq: 1,
    cheats: {
      godMode: false,
      through: false,
      noEncounter: false,
    },
  };

  var PARENT_ORIGIN = (function resolveParentOrigin() {
    if (typeof window.__KORA_PARENT_ORIGIN__ === 'string' && window.__KORA_PARENT_ORIGIN__) {
      return window.__KORA_PARENT_ORIGIN__;
    }
    try {
      if (window.location && window.location.origin && window.location.origin !== 'null') {
        return window.location.origin;
      }
    } catch (_) {}
    return '';
  })();

  function postParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        var targetOrigin = PARENT_ORIGIN || (window.location && window.location.origin !== 'null' ? window.location.origin : '');
        if (!targetOrigin) return;
        window.parent.postMessage(
          Object.assign({ __koraRpgBridge: true, gameId: GAME_ID }, payload),
          targetOrigin
        );
      }
    } catch (_) {
      // ignore cross-origin restrictions
    }
  }

  // 1. Mobile-friendly styles & canvas viewport normalization
  function applyViewportStyle() {
    var styleId = 'kora-rpgmaker-bridge-style';
    var styleEl = document.getElementById(styleId);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      (document.head || document.documentElement).appendChild(styleEl);
    }
    var isFill = state.fitMode === 'fill';
    var objectFit = isFill ? 'fill' : 'contain';
    var isRpgMaker = state.engine === 'MV' || state.engine === 'MZ' || state.engine === 'unknown';
    styleEl.textContent =
      'html, body {' +
      '  margin: 0 !important; padding: 0 !important;' +
      '  width: 100% !important; height: 100% !important;' +
      '  overflow: hidden !important; background: #000 !important;' +
      '  user-select: none !important; -webkit-user-select: none !important;' +
      '  -webkit-touch-callout: none !important;' +
      '  touch-action: manipulation !important;' +
      '}' +
      (isRpgMaker
        ? '#GameCanvas, #gameCanvas {' +
          '  object-fit: ' + objectFit + ' !important;' +
          '  touch-action: none !important;' +
          (isFill
            ? '  width: 100% !important; height: 100% !important;'
            : '  max-width: 100vw !important; max-height: 100vh !important;') +
          '}'
        : '');
  }
  applyViewportStyle();

  // Keep MV/MZ native Graphics aspect-ratio scaler synced on orientation or immersive viewport changes
  var rescaleTimer = null;
  function scheduleCanvasRescale() {
    if (rescaleTimer) clearTimeout(rescaleTimer);
    rescaleTimer = setTimeout(function () {
      try {
        if (window.Graphics) {
          if (typeof window.Graphics._updateRealScale === 'function') {
            window.Graphics._updateRealScale();
          }
          if (typeof window.Graphics._updateAllElements === 'function') {
            window.Graphics._updateAllElements();
          } else if (typeof window.Graphics._onWindowResize === 'function') {
            window.Graphics._onWindowResize();
          }
        }
      } catch (_) {}
    }, 90);
  }
  window.addEventListener('orientationchange', scheduleCanvasRescale, { passive: true });
  window.addEventListener('resize', scheduleCanvasRescale, { passive: true });

  // Top-edge swipe-down gesture inside game iframe -> reveal parent Kora floating toolbar
  (function installTopEdgeSwipeReveal() {
    var swipeActive = false;
    var startX = 0;
    var startY = 0;
    var triggered = false;
    window.addEventListener(
      'touchstart',
      function (ev) {
        if (!ev.touches || ev.touches.length !== 1) {
          swipeActive = false;
          return;
        }
        var t = ev.touches[0];
        if (t.clientY <= 52) {
          swipeActive = true;
          triggered = false;
          startX = t.clientX;
          startY = t.clientY;
        } else {
          swipeActive = false;
        }
      },
      { passive: true, capture: true }
    );
    window.addEventListener(
      'touchmove',
      function (ev) {
        if (!swipeActive || triggered || !ev.touches || ev.touches.length !== 1) return;
        var t = ev.touches[0];
        var dy = t.clientY - startY;
        var dx = Math.abs(t.clientX - startX);
        if (dy >= 26 && dy > dx * 1.15) {
          triggered = true;
          swipeActive = false;
          postParent({ type: 'kora-rpg-reveal-toolbar' });
        }
      },
      { passive: true, capture: true }
    );
    window.addEventListener(
      'touchend',
      function () {
        swipeActive = false;
      },
      { passive: true, capture: true }
    );
  })();

  // 1B. Direct Touchscreen-to-Mouse Emulation Bridge (for mouse-driven RPG Maker plugins & HTML5 PC games)
  var lastNativeTouchEventMs = 0;
  var touchInputHandledStart = false;
  var canvasCoordHooked = false;
  var touchInputHooked = false;

  function getRenderedCanvasRect(canvas) {
    if (!canvas || typeof canvas.getBoundingClientRect !== 'function') return null;
    var rect = canvas.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    var cw = canvas.width || rect.width;
    var ch = canvas.height || rect.height;
    if (state.fitMode === 'fill' || cw <= 0 || ch <= 0) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
    var scale = Math.min(rect.width / cw, rect.height / ch);
    var renderW = cw * scale;
    var renderH = ch * scale;
    return {
      left: rect.left + (rect.width - renderW) / 2,
      top: rect.top + (rect.height - renderH) / 2,
      width: renderW,
      height: renderH,
    };
  }

  (function installDirectTouchToMouseBridge() {
    var activeTouchId = null;
    var startClientX = 0;
    var startClientY = 0;
    var lastClientX = 0;
    var lastClientY = 0;
    var lastScreenX = 0;
    var lastScreenY = 0;
    var startTimeMs = 0;
    var startTarget = null;
    var movedFar = false;
    var wasTwoFinger = false;
    var touchStartPrevented = false;
    var mouseDownFired = false;
    var mouseDownTimeMs = 0;
    var downTimer = null;
    var upTimer = null;
    var rightUpTimer = null;
    var pendingRelease = null;

    var HOVER_TO_DOWN_MS = 34;
    var MIN_DOWN_HOLD_MS = 52;

    function isNativeHtmlInteractive(el) {
      if (!el || !el.tagName) return false;
      var tag = String(el.tagName).toUpperCase();
      return tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'LABEL';
    }

    function isRpgTouchEngine() {
      return Boolean(window.TouchInput && window.Graphics);
    }

    function dispatchSyntheticMouse(type, target, clientX, clientY, screenX, screenY, button, buttons, detail) {
      try {
        var el =
          target && target.isConnected
            ? target
            : document.elementFromPoint(clientX, clientY) ||
              document.getElementById('GameCanvas') ||
              document.getElementById('gameCanvas') ||
              document.body;
        if (!el) return;
        var ev = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          view: window,
          detail: detail || 0,
          screenX: screenX || clientX,
          screenY: screenY || clientY,
          clientX: clientX,
          clientY: clientY,
          button: button || 0,
          buttons: buttons || 0,
        });
        var expectedPageX = clientX + (window.scrollX || window.pageXOffset || 0);
        var expectedPageY = clientY + (window.scrollY || window.pageYOffset || 0);
        try {
          if (Math.abs((ev.pageX || 0) - expectedPageX) > 2) {
            Object.defineProperty(ev, 'pageX', { get: function () { return expectedPageX; } });
          }
          if (Math.abs((ev.pageY || 0) - expectedPageY) > 2) {
            Object.defineProperty(ev, 'pageY', { get: function () { return expectedPageY; } });
          }
        } catch (_) {}
        ev.__koraSyntheticMouse = true;
        el.dispatchEvent(ev);
      } catch (_) {}
    }

    function clearPendingTimers() {
      if (downTimer) {
        window.clearTimeout(downTimer);
        downTimer = null;
      }
      if (upTimer) {
        window.clearTimeout(upTimer);
        upTimer = null;
      }
    }

    function finishPendingTapRelease(rel) {
      if (!rel) return;
      mouseDownFired = false;
      pendingRelease = null;
      dispatchSyntheticMouse('mouseup', rel.target, rel.cx, rel.cy, rel.sx, rel.sy, 0, 0, 1);
      if (!rel.movedFar && (rel.prevented || !isNativeHtmlInteractive(rel.target))) {
        dispatchSyntheticMouse('click', rel.target, rel.cx, rel.cy, rel.sx, rel.sy, 0, 0, 1);
      }
    }

    function flushPreviousGesture() {
      clearPendingTimers();
      if (pendingRelease) {
        var rel = pendingRelease;
        pendingRelease = null;
        if (!mouseDownFired) {
          mouseDownFired = true;
          mouseDownTimeMs = Date.now();
          dispatchSyntheticMouse('mousedown', rel.target, rel.cx, rel.cy, rel.sx, rel.sy, 0, 1, 1);
        }
        finishPendingTapRelease(rel);
      } else if (mouseDownFired) {
        mouseDownFired = false;
        dispatchSyntheticMouse('mouseup', startTarget, lastClientX, lastClientY, lastScreenX, lastScreenY, 0, 0, 0);
      }
    }

    function fireLeftMouseDown(target, cx, cy, sx, sy) {
      if (mouseDownFired) return;
      mouseDownFired = true;
      mouseDownTimeMs = Date.now();
      dispatchSyntheticMouse('mousedown', target, cx, cy, sx, sy, 0, 1, 1);
      if (pendingRelease) {
        var rel = pendingRelease;
        upTimer = window.setTimeout(function () {
          upTimer = null;
          finishPendingTapRelease(rel);
        }, MIN_DOWN_HOLD_MS);
      }
    }

    // Use capture phase on window so RPG Maker TouchInput receives ONE unified PC Mouse path
    // (mousemove hover -> frame-safe mousedown -> frame-safe mouseup + click) with zero double-triggering.
    window.addEventListener(
      'touchstart',
      function (ev) {
        if (!ev.touches || ev.touches.length === 0) return;
        unlockWebAudio();
        lastNativeTouchEventMs = Date.now();

        if (!isRpgTouchEngine()) {
          activeTouchId = null;
          wasTwoFinger = false;
          flushPreviousGesture();
          return;
        }

        var firstTouch = ev.touches[0];
        var hitEl = document.elementFromPoint(firstTouch.clientX, firstTouch.clientY) || ev.target;
        var nativeInteractive = isNativeHtmlInteractive(hitEl);
        var interceptRpgTouch = !nativeInteractive;

        if (interceptRpgTouch) {
          if (ev.cancelable) ev.preventDefault();
          ev.stopPropagation();
          touchStartPrevented = true;
        } else {
          touchStartPrevented = Boolean(ev.defaultPrevented);
        }

        if (ev.touches.length >= 2) {
          flushPreviousGesture();
          wasTwoFinger = true;
          activeTouchId = null;
          startTimeMs = Date.now();
          var t0 = ev.touches[0];
          var t1 = ev.touches[1];
          lastClientX = (t0.clientX + t1.clientX) / 2;
          lastClientY = (t0.clientY + t1.clientY) / 2;
          lastScreenX = (t0.screenX + t1.screenX) / 2;
          lastScreenY = (t0.screenY + t1.screenY) / 2;
          startTarget = document.elementFromPoint(lastClientX, lastClientY) || hitEl;
          return;
        }

        // Flush any previous tap's pending timers cleanly before starting a new gesture
        flushPreviousGesture();

        var t = ev.touches[0];
        activeTouchId = t.identifier;
        wasTwoFinger = false;
        movedFar = false;
        mouseDownFired = false;
        pendingRelease = null;
        startTimeMs = Date.now();
        startClientX = t.clientX;
        startClientY = t.clientY;
        lastClientX = t.clientX;
        lastClientY = t.clientY;
        lastScreenX = t.screenX;
        lastScreenY = t.screenY;
        startTarget = hitEl;

        if (!interceptRpgTouch) {
          return;
        }

        // Step 1 (Frame N): Move pointer to tapped location so hover/highlight/PictureCallCommon Enter runs first
        dispatchSyntheticMouse('mousemove', startTarget, t.clientX, t.clientY, t.screenX, t.screenY, 0, 0, 0);

        // Step 2 (Frame N+2): Press left mouse button so Scene_Map/PictureCallCommon/Window_Selectable sees
        // the button already hovered AND triggers click cleanly!
        downTimer = window.setTimeout(function () {
          downTimer = null;
          fireLeftMouseDown(startTarget, lastClientX, lastClientY, lastScreenX, lastScreenY);
        }, HOVER_TO_DOWN_MS);
      },
      { capture: true, passive: false }
    );

    window.addEventListener(
      'touchmove',
      function (ev) {
        if (!isRpgTouchEngine()) return;
        var interceptRpgTouch = !isNativeHtmlInteractive(startTarget);
        if (interceptRpgTouch) {
          if (ev.cancelable) ev.preventDefault();
          ev.stopPropagation();
        } else {
          return;
        }
        if (wasTwoFinger || activeTouchId === null || !ev.touches) return;
        var t = null;
        for (var i = 0; i < ev.touches.length; i++) {
          if (ev.touches[i].identifier === activeTouchId) {
            t = ev.touches[i];
            break;
          }
        }
        if (!t) return;
        lastNativeTouchEventMs = Date.now();
        lastClientX = t.clientX;
        lastClientY = t.clientY;
        lastScreenX = t.screenX;
        lastScreenY = t.screenY;
        if (Math.abs(t.clientX - startClientX) > 20 || Math.abs(t.clientY - startClientY) > 20) {
          movedFar = true;
        }
        var moveTarget = document.elementFromPoint(t.clientX, t.clientY) || startTarget;
        if (!mouseDownFired && movedFar && downTimer) {
          window.clearTimeout(downTimer);
          downTimer = null;
          fireLeftMouseDown(moveTarget, t.clientX, t.clientY, t.screenX, t.screenY);
        }
        dispatchSyntheticMouse('mousemove', moveTarget, t.clientX, t.clientY, t.screenX, t.screenY, 0, mouseDownFired ? 1 : 0, 0);
      },
      { capture: true, passive: false }
    );

    window.addEventListener(
      'touchend',
      function (ev) {
        lastNativeTouchEventMs = Date.now();
        if (!isRpgTouchEngine()) return;
        var interceptRpgTouch = !isNativeHtmlInteractive(startTarget);
        if (interceptRpgTouch) {
          if (ev.cancelable) ev.preventDefault();
          ev.stopPropagation();
        } else {
          return;
        }
        if (wasTwoFinger) {
          if (!ev.touches || ev.touches.length === 0) {
            wasTwoFinger = false;
            // Quick 2-finger tap -> right-click (menu/cancel in mouse-driven PC games)
            if (Date.now() - startTimeMs < 480) {
              var rx = lastClientX;
              var ry = lastClientY;
              var rsx = lastScreenX;
              var rsy = lastScreenY;
              var rTarget = startTarget;
              if (rightUpTimer) {
                window.clearTimeout(rightUpTimer);
                rightUpTimer = null;
              }
              dispatchSyntheticMouse('mousedown', rTarget, rx, ry, rsx, rsy, 2, 2, 1);
              rightUpTimer = window.setTimeout(function () {
                rightUpTimer = null;
                dispatchSyntheticMouse('mouseup', rTarget, rx, ry, rsx, rsy, 2, 0, 1);
                dispatchSyntheticMouse('contextmenu', rTarget, rx, ry, rsx, rsy, 2, 0, 1);
              }, MIN_DOWN_HOLD_MS);
            }
          }
          return;
        }
        if (activeTouchId === null) return;
        var ended = null;
        if (ev.changedTouches) {
          for (var i = 0; i < ev.changedTouches.length; i++) {
            if (ev.changedTouches[i].identifier === activeTouchId) {
              ended = ev.changedTouches[i];
              break;
            }
          }
        }
        if (!ended) return;
        activeTouchId = null;
        var cx = ended.clientX;
        var cy = ended.clientY;
        var sx = ended.screenX;
        var sy = ended.screenY;
        var endTarget = document.elementFromPoint(cx, cy) || startTarget;

        if (!interceptRpgTouch && isNativeHtmlInteractive(endTarget)) {
          return;
        }

        var rel = {
          target: endTarget,
          cx: cx,
          cy: cy,
          sx: sx,
          sy: sy,
          movedFar: movedFar,
          prevented: touchStartPrevented || ev.defaultPrevented,
        };

        if (!mouseDownFired) {
          // User tapped faster than HOVER_TO_DOWN_MS: let downTimer fire mousedown on Frame N+2,
          // then automatically release MIN_DOWN_HOLD_MS later!
          pendingRelease = rel;
          if (!downTimer) {
            fireLeftMouseDown(endTarget, cx, cy, sx, sy);
          }
          return;
        }

        var heldMs = Date.now() - mouseDownTimeMs;
        if (heldMs < MIN_DOWN_HOLD_MS) {
          pendingRelease = rel;
          upTimer = window.setTimeout(function () {
            upTimer = null;
            finishPendingTapRelease(rel);
          }, MIN_DOWN_HOLD_MS - heldMs);
        } else {
          finishPendingTapRelease(rel);
        }
      },
      { capture: true, passive: false }
    );

    window.addEventListener(
      'touchcancel',
      function (ev) {
        var interceptRpgTouch = isRpgTouchEngine() && !isNativeHtmlInteractive(startTarget);
        if (interceptRpgTouch) {
          ev.stopPropagation();
        }
        activeTouchId = null;
        wasTwoFinger = false;
        clearPendingTimers();
        pendingRelease = null;
        if (mouseDownFired) {
          mouseDownFired = false;
          dispatchSyntheticMouse('mouseup', startTarget, lastClientX, lastClientY, lastScreenX, lastScreenY, 0, 0, 0);
        }
      },
      { capture: true, passive: false }
    );
  })();

  // 2. WebAudio auto-unlock on first user gesture (Android WebView / Chrome autoplay policy)
  function unlockWebAudio() {
    try {
      if (window.WebAudio && window.WebAudio._context) {
        var ctx = window.WebAudio._context;
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          ctx.resume().catch(function () {});
        }
      }
      if (window.WebAudio && typeof window.WebAudio._onTouchStart === 'function') {
        try {
          window.WebAudio._onTouchStart();
        } catch (_) {}
      }
    } catch (_) {}
  }
  window.addEventListener('pointerdown', unlockWebAudio, { passive: true });
  window.addEventListener('touchstart', unlockWebAudio, { passive: true });
  window.addEventListener('keydown', unlockWebAudio, { passive: true });

  // 3. Master Mute Control
  function applyMuteState() {
    try {
      if (window.WebAudio && window.WebAudio._masterGainNode && window.WebAudio._context) {
        var gain = window.WebAudio._masterGainNode.gain;
        var now = window.WebAudio._context.currentTime || 0;
        if (state.muted) {
          if (typeof gain.setValueAtTime === 'function') gain.setValueAtTime(0, now);
          else gain.value = 0;
        } else {
          var v = window.WebAudio._masterVolume != null ? window.WebAudio._masterVolume : 1;
          if (typeof gain.setValueAtTime === 'function') gain.setValueAtTime(v, now);
          else gain.value = v;
        }
      } else if (window.AudioManager && typeof window.AudioManager.masterVolume !== 'undefined') {
        if (state.muted) {
          if (window.AudioManager.masterVolume > 0) state.prevVolume = window.AudioManager.masterVolume;
          window.AudioManager.masterVolume = 0;
        } else {
          window.AudioManager.masterVolume = state.prevVolume || 1;
        }
      }
      var mediaEls = document.querySelectorAll('audio, video');
      for (var i = 0; i < mediaEls.length; i++) {
        mediaEls[i].muted = state.muted;
      }
    } catch (_) {}
  }

  // 4. Virtual Gamepad Key Dispatch (works with MV/MZ Input class AND custom key plugins)
  function triggerVirtualKey(inputName, key, code, keyCode, isDown) {
    unlockWebAudio();
    try {
      if (inputName) {
        if (isDown) {
          state.pressedInputs[inputName] = { key: key, code: code, keyCode: keyCode };
        } else {
          delete state.pressedInputs[inputName];
        }
      }

      if (window.Input && window.Input._currentState && inputName) {
        window.Input._currentState[inputName] = Boolean(isDown);
        if (isDown) {
          window.Input._latestButton = inputName;
          window.Input._pressedTime = 0;
        }
      }

      var evType = isDown ? 'keydown' : 'keyup';
      var ev = new KeyboardEvent(evType, {
        key: key || '',
        code: code || '',
        keyCode: keyCode || 0,
        which: keyCode || 0,
        bubbles: true,
        cancelable: true,
      });
      try {
        Object.defineProperty(ev, 'keyCode', { get: function () { return keyCode || 0; } });
        Object.defineProperty(ev, 'which', { get: function () { return keyCode || 0; } });
      } catch (_) {}
      document.dispatchEvent(ev);
    } catch (_) {}
  }

  function releaseAllVirtualKeys() {
    var keys = Object.keys(state.pressedInputs);
    for (var i = 0; i < keys.length; i++) {
      var name = keys[i];
      var info = state.pressedInputs[name];
      if (info) {
        triggerVirtualKey(name, info.key, info.code, info.keyCode, false);
      }
    }
    state.pressedInputs = Object.create(null);
  }
  window.addEventListener('blur', releaseAllVirtualKeys);

  // 5. RPG Maker MV / MZ Engine Hooks (Plugin Serialization, Save Isolation, Speed, Audio, Live AI Translation, Cheats, Boot Watchdog)
  var pluginManagerHooked = false;
  var sceneRunHooked = false;
  var storageHooked = false;
  var audioExtHooked = false;
  var graphicsErrorHooked = false;
  var speedHooked = false;
  var messageHooked = false;
  var audioHooked = false;
  var cheatHooked = false;
  var tyranoObserverHooked = false;

  // Strict sequential plugin loader state (guarantees base plugins like PluginCommonBase.js and
  // CGMZ_Core.js finish executing BEFORE dependent plugins and BEFORE SceneManager.run starts)
  var pluginQueue = [];
  var pluginLoading = false;
  var pendingSceneRunClass = null;
  var failedAssetUrls = [];

  function recordFailedAsset(url, status) {
    if (!url) return;
    var s = String(url);
    if (s.indexOf('__kora_fs_list__') !== -1 || s.indexOf('favicon.ico') !== -1 || /(^|\/)save\//i.test(s)) {
      return;
    }
    var shortPath = s.replace(/^https?:\/\/[^/]+\/rpgmaker\/[^/]+\//i, '').replace(/^\/rpgmaker\/[^/]+\//i, '');
    if (/(?:^|\/)fonts\/|\.(?:ttf|otf|woff2?)(?:$|\?)/i.test(shortPath)) {
      fontAssetFailed = true;
    }
    var label = shortPath + (status ? ' (HTTP ' + status + ')' : '');
    if (failedAssetUrls.indexOf(label) === -1 && failedAssetUrls.length < 12) {
      failedAssetUrls.push(label);
    }
  }

  // Track 404 XHRs during boot so silent "Now Loading..." stalls surface the exact missing file
  (function installBootXhrTracker() {
    try {
      var XHR = window.XMLHttpRequest;
      if (!XHR || !XHR.prototype || XHR.prototype.__koraTracked) return;
      XHR.prototype.__koraTracked = true;
      var origOpen = XHR.prototype.open;
      var origSend = XHR.prototype.send;
      XHR.prototype.open = function (method, url) {
        this.__koraUrl = url ? String(url) : '';
        this.__koraAsync = arguments.length < 3 ? true : Boolean(arguments[2]);
        return origOpen.apply(this, arguments);
      };
      XHR.prototype.send = function () {
        if (this.__koraAsync && this.__koraUrl) {
          this.addEventListener(
            'loadend',
            function () {
              if (this.status === 404 || this.status >= 500) {
                recordFailedAsset(this.__koraUrl, this.status);
              }
            },
            { once: true }
          );
        }
        return origSend.apply(this, arguments);
      };
    } catch (_) {}
  })();

  var BRIDGE_BUILD_TAG = 'b9';
  var cachedPluginDirMap = null;
  var fontForceUnlocked = false;
  var fontAssetFailed = false;
  var fontHooked = false;
  var decrypterHooked = false;
  var mvOrigLoadGlobalInfo = null;

  function scanPluginsDirIndex() {
    if (cachedPluginDirMap !== null) return cachedPluginDirMap;
    cachedPluginDirMap = Object.create(null);
    var listDir = typeof window.__KORA_LIST_DIR__ === 'function' ? window.__KORA_LIST_DIR__ : null;
    if (!listDir) return cachedPluginDirMap;
    try {
      var topEntries = listDir('js/plugins');
      if (!Array.isArray(topEntries)) return cachedPluginDirMap;
      for (var i = 0; i < topEntries.length; i++) {
        var entry = String(topEntries[i] || '');
        if (!entry) continue;
        if (/\.js$/i.test(entry)) {
          var noExt = entry.replace(/\.js$/i, '');
          var key = noExt.toLowerCase();
          if (!cachedPluginDirMap[key]) cachedPluginDirMap[key] = noExt;
        } else if (entry.indexOf('.') === -1) {
          var subEntries = listDir('js/plugins/' + entry);
          if (Array.isArray(subEntries)) {
            for (var j = 0; j < subEntries.length; j++) {
              var sub = String(subEntries[j] || '');
              if (/\.js$/i.test(sub)) {
                var subNoExt = sub.replace(/\.js$/i, '');
                var subKey = subNoExt.toLowerCase();
                if (!cachedPluginDirMap[subKey]) cachedPluginDirMap[subKey] = entry + '/' + subNoExt;
              }
            }
          }
        }
      }
    } catch (_) {}
    return cachedPluginDirMap;
  }

  function hasQueuedPluginMatching(baseLower) {
    for (var i = 0; i < pluginQueue.length; i++) {
      if (pluginQueue[i] && extractBasePluginName(pluginQueue[i].url) === baseLower) {
        return true;
      }
    }
    return false;
  }

  // Last-resort compatible PluginManagerEx implementation used ONLY when a game's js/plugins/
  // genuinely lacks PluginCommonBase.js (or failed to define PluginManagerEx before dependent plugins run).
  function installPluginManagerExFallbackShim() {
    if (typeof window.PluginManagerEx !== 'undefined') return;

    function parseParamValue(val) {
      if (val === null || val === undefined) return val;
      if (typeof val === 'boolean' || typeof val === 'number') return val;
      if (Array.isArray(val)) {
        return val.map(parseParamValue);
      }
      if (typeof val === 'object') {
        var objOut = {};
        var keys = Object.keys(val);
        for (var i = 0; i < keys.length; i++) {
          objOut[keys[i]] = parseParamValue(val[keys[i]]);
        }
        return objOut;
      }
      var s = String(val);
      if (s === 'true') return true;
      if (s === 'false') return false;
      if (s !== '' && !isNaN(Number(s)) && /^-?\d+(?:\.\d+)?$/.test(s.trim())) {
        return Number(s);
      }
      var trimmed = s.trim();
      if ((trimmed.charAt(0) === '{' && trimmed.charAt(trimmed.length - 1) === '}') ||
          (trimmed.charAt(0) === '[' && trimmed.charAt(trimmed.length - 1) === ']')) {
        try {
          return parseParamValue(JSON.parse(trimmed));
        } catch (_) {
          return s;
        }
      }
      return s;
    }

    function findPluginName(script) {
      var src = script && script.src ? String(script.src) : '';
      if (!src && document.currentScript && document.currentScript.src) {
        src = String(document.currentScript.src);
      }
      var clean = src.split('?')[0].split('#')[0];
      var m = clean.match(/\/js\/plugins\/(.+)\.js$/i);
      if (m && m[1]) {
        try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
      }
      var base = clean.replace(/^.*\/([^/]+)\.js$/i, '$1');
      try { return decodeURIComponent(base); } catch (_) { return base; }
    }

    function convertVariables(text) {
      if (typeof text !== 'string') return text;
      var out = text.replace(/\\V\[(\d+)\]/gi, function (_, id) {
        try {
          return window.$gameVariables ? String(window.$gameVariables.value(parseInt(id, 10))) : '0';
        } catch (_) {
          return '0';
        }
      });
      return out;
    }

    window.PluginManagerEx = {
      __koraShim: true,
      findPluginName: findPluginName,
      createParameter: function (script) {
        var name = findPluginName(script);
        var raw = (window.PluginManager && typeof window.PluginManager.parameters === 'function')
          ? window.PluginManager.parameters(name)
          : {};
        if ((!raw || Object.keys(raw).length === 0) && name.indexOf('/') !== -1 && window.PluginManager) {
          raw = window.PluginManager.parameters(name.split('/').pop());
        }
        return parseParamValue(raw || {});
      },
      convertVariables: convertVariables,
      convertEscapeCharacters: convertVariables,
      escapeMetaName: function (name) {
        return String(name || '');
      },
      findMetaValue: function (obj, names) {
        if (!obj || !obj.meta) return undefined;
        var list = Array.isArray(names) ? names : [names];
        for (var i = 0; i < list.length; i++) {
          var key = list[i];
          if (Object.prototype.hasOwnProperty.call(obj.meta, key)) {
            return parseParamValue(obj.meta[key]);
          }
        }
        return undefined;
      },
      findMetaProperty: function (obj, names) {
        return this.findMetaValue(obj, names);
      },
      registerCommand: function (script, commandName, func) {
        var pluginName = findPluginName(script);
        if (window.PluginManager && typeof window.PluginManager.registerCommand === 'function') {
          window.PluginManager.registerCommand(pluginName, commandName, function (args) {
            return func.call(this, parseParamValue(args || {}));
          });
        }
      },
      throwError: function (message, script) {
        throw new Error('[' + findPluginName(script) + '] ' + String(message || 'Plugin error'));
      },
    };
  }

  // Last-resort compatible CGMZ_Core / CGMZ_Temp / CGMZ_Utils stub used ONLY when a CGMZ_* plugin
  // is about to execute and CGMZ_Core.js is absent from disk or failed to define CGMZ_Core / CGMZ_Temp.
  function installCgmzCoreFallbackShim() {
    window.CGMZ = window.CGMZ || {};
    window.Imported = window.Imported || {};

    if (typeof window.CGMZ_Utils === 'undefined') {
      window.CGMZ_Utils = {
        __koraShim: true,
        parseJSON: function (jsonString, defaultValue) {
          try { return JSON.parse(jsonString); } catch (_) { return defaultValue; }
        },
        getImageData: function (imgPath, folder) {
          var s = String(imgPath || '');
          var idx = s.lastIndexOf('/');
          return {
            folder: folder || (idx >= 0 ? 'img/' + s.slice(0, idx + 1) : 'img/pictures/'),
            filename: idx >= 0 ? s.slice(idx + 1) : s,
          };
        },
        numberSplit: function (num) { return String(num == null ? '' : num); },
        stringSplit: function (str) { return String(str == null ? '' : str); },
        getMetaData: function (obj, tag) { return obj && obj.meta ? obj.meta[tag] : undefined; },
        isObject: function (v) { return Boolean(v && typeof v === 'object' && !Array.isArray(v)); },
        isArray: function (v) { return Array.isArray(v); },
      };
    }

    if (typeof window.CGMZ_Core === 'undefined') {
      function CGMZ_Core() {
        this.initialize.apply(this, arguments);
      }
      CGMZ_Core.prototype.initialize = function () {
        this._pluginData = Object.create(null);
        this.createPluginData();
      };
      CGMZ_Core.prototype.createPluginData = function () {};
      CGMZ_Core.prototype.checkPluginData = function () {};
      CGMZ_Core.prototype.onAfterLoad = function () {};
      CGMZ_Core.prototype.load = function () {};
      CGMZ_Core.prototype.save = function () {};
      CGMZ_Core.prototype.createGlobalData = function () {};
      CGMZ_Core.prototype.getPluginData = function (key) { return this._pluginData[key]; };
      CGMZ_Core.prototype.addPluginData = function (key, val) { this._pluginData[key] = val; };
      CGMZ_Core.__koraShim = true;
      window.CGMZ_Core = CGMZ_Core;
    }

    if (typeof window.CGMZ_Temp === 'undefined') {
      function CGMZ_Temp() {
        this.initialize.apply(this, arguments);
      }
      CGMZ_Temp.prototype.initialize = function () {
        this._pluginData = Object.create(null);
        this._updateListeners = [];
        this.createPluginData();
        this.registerPluginCommands();
      };
      CGMZ_Temp.prototype.createPluginData = function () {};
      CGMZ_Temp.prototype.registerPluginCommands = function () {};
      CGMZ_Temp.prototype.addUpdateListener = function (fn) {
        if (typeof fn === 'function') this._updateListeners.push(fn);
      };
      CGMZ_Temp.prototype.update = function () {};
      CGMZ_Temp.prototype.getPluginData = function (key) { return this._pluginData[key]; };
      CGMZ_Temp.prototype.addPluginData = function (key, val) { this._pluginData[key] = val; };
      CGMZ_Temp.prototype.addImage = function () {};
      CGMZ_Temp.prototype.getImage = function () { return null; };
      CGMZ_Temp.prototype.createGlobalData = function () {};
      CGMZ_Temp.prototype.loadGlobalData = function () {};
      CGMZ_Temp.prototype.saveGlobalData = function () {};
      CGMZ_Temp.prototype.isGlobalDataLoaded = function () { return true; };
      CGMZ_Temp.__koraShim = true;
      window.CGMZ_Temp = CGMZ_Temp;
    }

    if (typeof window.$cgmz === 'undefined') {
      try { window.$cgmz = new window.CGMZ_Core(); } catch (_) {}
    }
    if (typeof window.$cgmzTemp === 'undefined') {
      try { window.$cgmzTemp = new window.CGMZ_Temp(); } catch (_) {}
    }
  }

  function ensureMissingBasePluginCompat(itemUrl) {
    var base = extractBasePluginName(itemUrl);
    if (!base) return;
    if (
      base !== 'plugincommonbase' &&
      typeof window.PluginManagerEx === 'undefined' &&
      !hasQueuedPluginMatching('plugincommonbase')
    ) {
      installPluginManagerExFallbackShim();
    }
    if (
      base.indexOf('cgmz_') === 0 &&
      base !== 'cgmz_core' &&
      (typeof window.CGMZ_Temp === 'undefined' || typeof window.CGMZ_Core === 'undefined') &&
      !hasQueuedPluginMatching('cgmz_core')
    ) {
      installCgmzCoreFallbackShim();
    }
  }

  function flushNextPluginScript() {
    if (pluginLoading) return;
    if (pluginQueue.length === 0) {
      if (pendingSceneRunClass !== null && window.SceneManager && typeof window.SceneManager.run === 'function') {
        var sceneCls = pendingSceneRunClass;
        pendingSceneRunClass = null;
        try {
          window.SceneManager.run(sceneCls);
        } catch (err) {
          reportGameError(String(err && err.message ? err.message : err), '', 0);
        }
      }
      return;
    }
    pluginLoading = true;
    var item = pluginQueue.shift();
    ensureMissingBasePluginCompat(item.url);
    var script = document.createElement('script');
    script.type = 'text/javascript';
    script.src = item.url;
    script.async = false;
    script._url = item.url;
    script.__koraManagedPlugin = true;
    var settled = false;
    var safetyTimer = null;
    var finish = function () {
      if (settled) return;
      settled = true;
      if (safetyTimer) window.clearTimeout(safetyTimer);
      // If an MZ-only CGMZ_* plugin overwrote MV's synchronous DataManager.loadGlobalInfo(),
      // preserve MV's synchronous array return so DataManager.isAnySavefileExists / Scene_Load never break!
      try {
        if (
          mvOrigLoadGlobalInfo &&
          window.Utils && window.Utils.RPGMAKER_NAME === 'MV' &&
          window.DataManager &&
          typeof window.DataManager.loadGlobalInfo === 'function' &&
          window.DataManager.loadGlobalInfo !== mvOrigLoadGlobalInfo &&
          !window.DataManager.loadGlobalInfo.__koraMvWrapped
        ) {
          var pluginLoadGlobalInfo = window.DataManager.loadGlobalInfo;
          var wrappedLoadGlobalInfo = function () {
            try {
              var res = pluginLoadGlobalInfo.apply(this, arguments);
              if (Array.isArray(res)) return res;
            } catch (_) {}
            return mvOrigLoadGlobalInfo.apply(this, arguments);
          };
          wrappedLoadGlobalInfo.__koraMvWrapped = true;
          window.DataManager.loadGlobalInfo = wrappedLoadGlobalInfo;
        }
      } catch (_) {}
      pluginLoading = false;
      tryInstallEngineHooks();
      flushNextPluginScript();
    };
    safetyTimer = window.setTimeout(finish, 15000);
    script.onload = finish;
    script.onerror = function (ev) {
      recordFailedAsset(item.url, 404);
      try {
        if (typeof item.onError === 'function') item.onError(ev);
      } catch (_) {}
      finish();
    };
    (document.body || document.head || document.documentElement).appendChild(script);
  }

  function extractBasePluginName(rawName) {
    var s = String(rawName || '').replace(/\\/g, '/').replace(/\.js$/i, '');
    var idx = s.lastIndexOf('/');
    return (idx >= 0 ? s.slice(idx + 1) : s).toLowerCase();
  }

  function prepareOrderedPlugins(rawPlugins) {
    if (!Array.isArray(rawPlugins)) return rawPlugins;
    var list = rawPlugins.slice();
    var checkExists = typeof window.__KORA_ASSET_EXISTS__ === 'function' ? window.__KORA_ASSET_EXISTS__ : null;
    var pluginDirIndex = scanPluginsDirIndex();

    function findEnabledIndex(baseLower) {
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].status && extractBasePluginName(list[i].name) === baseLower) {
          return i;
        }
      }
      return -1;
    }

    function findFirstPrefixEnabledIndex(prefixLower, excludeBaseLower) {
      for (var i = 0; i < list.length; i++) {
        if (!list[i] || !list[i].status) continue;
        var b = extractBasePluginName(list[i].name);
        if (b !== excludeBaseLower && b.indexOf(prefixLower) === 0) {
          return i;
        }
      }
      return -1;
    }

    // 1. Guarantee known core/base plugins always load before any dependent plugins that require them
    var corePrefixRules = [
      { base: 'plugincommonbase', candidates: ['PluginCommonBase', 'official/PluginCommonBase'], prefix: null },
      { base: 'cgmz_core', candidates: ['CGMZ_Core', 'CGMZ/CGMZ_Core'], prefix: 'cgmz_' },
      { base: 'visumz_0_coreengine', candidates: ['VisuMZ_0_CoreEngine'], prefix: 'visumz_' },
      { base: 'yep_coreengine', candidates: ['YEP_CoreEngine'], prefix: 'yep_' },
      { base: 'nuun_base', candidates: ['NUUN_Base'], prefix: 'nuun_' },
      { base: 'torigoyamz_frametween', candidates: ['TorigoyaMZ_FrameTween'], prefix: 'torigoyamz_' },
      { base: 'elimz_book', candidates: ['EliMZ_Book'], prefix: 'elimz_' },
      { base: 'dktools', candidates: ['DKTools'], prefix: 'dktools_' },
    ];

    for (var r = 0; r < corePrefixRules.length; r++) {
      var rule = corePrefixRules[r];
      var baseIdx = findEnabledIndex(rule.base);
      var depIdx = rule.prefix ? findFirstPrefixEnabledIndex(rule.prefix, rule.base) : 0;

      if (baseIdx > 0 && (rule.prefix === null || (depIdx >= 0 && baseIdx > depIdx))) {
        var moved = list.splice(baseIdx, 1)[0];
        var insertAt = rule.prefix === null ? 0 : Math.min(depIdx, list.length);
        list.splice(insertAt, 0, moved);
      } else if (baseIdx === -1) {
        // If a dependent plugin is enabled (or PluginCommonBase.js exists on disk) and base wasn't enabled,
        // locate the base plugin file anywhere under js/plugins/ (including subfolders) and auto-prepend it safely!
        var shouldProbe = rule.prefix !== null
          ? depIdx >= 0
          : Boolean(pluginDirIndex[rule.base] || state.engine === 'MZ' || (window.Utils && window.Utils.RPGMAKER_NAME === 'MZ'));
        if (shouldProbe) {
          var foundRelName = pluginDirIndex[rule.base] || null;
          if (!foundRelName && checkExists) {
            for (var c = 0; c < rule.candidates.length; c++) {
              if (checkExists('js/plugins/' + rule.candidates[c] + '.js')) {
                foundRelName = rule.candidates[c];
                break;
              }
            }
          }
          if (foundRelName) {
            var existingDisabled = null;
            for (var k = 0; k < list.length; k++) {
              if (list[k] && extractBasePluginName(list[k].name) === rule.base) {
                existingDisabled = list[k];
                break;
              }
            }
            var injected = {
              name: existingDisabled ? existingDisabled.name : foundRelName,
              status: true,
              description: (existingDisabled && existingDisabled.description) || '',
              parameters: (existingDisabled && existingDisabled.parameters) || {},
            };
            var at = rule.prefix === null ? 0 : Math.max(0, depIdx);
            list.splice(at, 0, injected);
          }
        }
      }
    }

    return list;
  }

  function cleanRpgEscapeCodesForTranslation(text) {
    return String(text || '')
      .replace(/\\(?:C|I|V|N|P|G|PX|PY|FS)\[\d+\]/gi, '')
      .replace(/\\[.$|^!><{}\\]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function requestDialogueTranslation(rawLines, choices) {
    if (!state.translateEnabled) return;
    var joinedLines = (rawLines || []).join('\n').trim();
    var cleanJoined = cleanRpgEscapeCodesForTranslation(joinedLines);
    var cleanChoices = (choices || [])
      .map(function (c) { return cleanRpgEscapeCodesForTranslation(c); })
      .filter(Boolean);

    if (!cleanJoined && cleanChoices.length === 0) return;

    var cacheKey = cleanJoined + '||' + cleanChoices.join('|');
    if (cacheKey === state.lastTranslatedText) return;
    state.lastTranslatedText = cacheKey;

    if (state.translationCache[cacheKey]) {
      postParent({
        type: 'kora-rpg-translation-ready',
        source: cleanJoined,
        translated: state.translationCache[cacheKey].translated,
        choices: state.translationCache[cacheKey].choices,
        cached: true,
      });
      return;
    }

    var reqId = 'tr-' + Date.now() + '-' + state.reqSeq++;
    postParent({
      type: 'kora-rpg-translate-req',
      reqId: reqId,
      cacheKey: cacheKey,
      text: cleanJoined,
      choices: cleanChoices,
      targetLang: state.translateTargetLang,
    });
  }

  function tryInstallEngineHooks() {
    if (state.engine === 'unknown' && window.Utils) {
      if (window.Utils.RPGMAKER_NAME === 'MZ') state.engine = 'MZ';
      else if (window.Utils.RPGMAKER_NAME === 'MV') state.engine = 'MV';
    }

    // 5-0. Strict Sequential PluginManager Hook + Base Plugin Dependency Ordering (MV & MZ)
    if (!pluginManagerHooked && window.PluginManager && typeof window.PluginManager.loadScript === 'function') {
      pluginManagerHooked = true;
      var pm = window.PluginManager;
      var origPmSetup = typeof pm.setup === 'function' ? pm.setup.bind(pm) : null;
      pm.loadScript = function (filename) {
        var url = typeof this.makeUrl === 'function'
          ? this.makeUrl(filename)
          : (this._path || 'js/plugins/') + filename;
        pluginQueue.push({
          url: url,
          onError: typeof this.onError === 'function' ? this.onError.bind(this) : null,
        });
        flushNextPluginScript();
      };
      if (origPmSetup) {
        pm.setup = function (plugins) {
          var ordered = prepareOrderedPlugins(plugins);
          return origPmSetup(ordered);
        };
      }
    }

    // 5-0B. SceneManager.run Barrier (guarantees ALL plugins finish executing before Scene_Boot starts)
    if (!sceneRunHooked && window.SceneManager && typeof window.SceneManager.run === 'function') {
      sceneRunHooked = true;
      var origSceneRun = window.SceneManager.run;
      window.SceneManager.run = function (sceneClass) {
        if (pluginLoading || pluginQueue.length > 0) {
          pendingSceneRunClass = sceneClass;
          return;
        }
        return origSceneRun.apply(this, arguments);
      };
    }

    // 5A. Per-game Save Isolation Hook (MV localStorage & MZ localforage)
    // IMPORTANT: Chromium has a built-in W3C `window.StorageManager` interface BEFORE rpg_managers.js loads!
    // Always verify RPG Maker's actual static methods exist and tag the object itself so we never hook the browser class by mistake.
    var isRpgStorageManager = Boolean(
      window.StorageManager &&
      (typeof window.StorageManager.isLocalMode === 'function' ||
        typeof window.StorageManager.webStorageKey === 'function' ||
        typeof window.StorageManager.forageKey === 'function' ||
        typeof window.StorageManager.save === 'function')
    );
    if (isRpgStorageManager && !window.StorageManager.__koraStorageHooked) {
      window.StorageManager.__koraStorageHooked = true;
      storageHooked = true;
      if (typeof window.StorageManager.webStorageKey === 'function') {
        var origWebStorageKey = window.StorageManager.webStorageKey.bind(window.StorageManager);
        window.StorageManager.webStorageKey = function (savefileId) {
          var baseKey = origWebStorageKey(savefileId);
          if (typeof baseKey === 'string' && baseKey.indexOf(SAVE_PREFIX) !== 0) {
            return SAVE_PREFIX + baseKey;
          }
          return baseKey;
        };
      }
      if (typeof window.StorageManager.forageKey === 'function') {
        var origForageKey = window.StorageManager.forageKey.bind(window.StorageManager);
        window.StorageManager.forageKey = function (saveName) {
          var baseKey = origForageKey(saveName);
          if (typeof baseKey === 'string' && baseKey.indexOf(SAVE_PREFIX) !== 0) {
            return SAVE_PREFIX + baseKey;
          }
          return baseKey;
        };
      }
      if (typeof window.StorageManager.makeSaveKey === 'function') {
        var origMakeSaveKey = window.StorageManager.makeSaveKey.bind(window.StorageManager);
        window.StorageManager.makeSaveKey = function (saveName) {
          var baseKey = origMakeSaveKey(saveName);
          if (typeof baseKey === 'string' && baseKey.indexOf(SAVE_PREFIX) !== 0) {
            return SAVE_PREFIX + baseKey;
          }
          return baseKey;
        };
      }
      if (typeof window.StorageManager.isLocalMode === 'function') {
        window.StorageManager.isLocalMode = function () { return false; };
      }
      // Capture MV's original synchronous DataManager.loadGlobalInfo before MZ plugins can overwrite it
      if (!mvOrigLoadGlobalInfo && window.Utils && window.Utils.RPGMAKER_NAME === 'MV' && window.DataManager && typeof window.DataManager.loadGlobalInfo === 'function') {
        mvOrigLoadGlobalInfo = window.DataManager.loadGlobalInfo;
      }
      // MZ StorageManager.loadObject / saveObject / loadZip / saveZip compatibility polyfill on MV
      // (fixes MZ plugins like CGMZ_GlobalData.js that call StorageManager.loadObject inside MV games)
      if (typeof window.StorageManager.loadObject !== 'function') {
        window.StorageManager.loadObject = function (saveName) {
          return new Promise(function (resolve, reject) {
            try {
              var key = SAVE_PREFIX + 'mzobj_' + String(saveName || 'global');
              var raw = window.localStorage ? window.localStorage.getItem(key) : null;
              if (raw !== null && raw !== undefined) {
                resolve(JSON.parse(raw));
              } else {
                reject(new Error('Save file not found: ' + saveName));
              }
            } catch (err) {
              reject(err);
            }
          });
        };
      }
      if (typeof window.StorageManager.saveObject !== 'function') {
        window.StorageManager.saveObject = function (saveName, object) {
          return new Promise(function (resolve) {
            try {
              var key = SAVE_PREFIX + 'mzobj_' + String(saveName || 'global');
              if (window.localStorage) {
                window.localStorage.setItem(key, JSON.stringify(object));
              }
            } catch (_) {}
            resolve(true);
          });
        };
      }
      if (typeof window.StorageManager.loadZip !== 'function') {
        window.StorageManager.loadZip = function (saveName) {
          return window.StorageManager.loadObject(saveName).then(function (obj) {
            return typeof obj === 'string' ? obj : JSON.stringify(obj);
          });
        };
      }
      if (typeof window.StorageManager.saveZip !== 'function') {
        window.StorageManager.saveZip = function (saveName, zip) {
          return window.StorageManager.saveObject(saveName, zip);
        };
      }
    }

    // 5A-2. AudioManager Android OGG Fix (PC MV games often ship only .ogg, while MV forces .m4a on mobile)
    if (!audioExtHooked && window.AudioManager && typeof window.AudioManager.audioFileExt === 'function') {
      audioExtHooked = true;
      var origAudioFileExt = window.AudioManager.audioFileExt.bind(window.AudioManager);
      window.AudioManager.audioFileExt = function () {
        try {
          if (window.WebAudio && typeof window.WebAudio.canPlayOgg === 'function' && window.WebAudio.canPlayOgg()) {
            return '.ogg';
          }
        } catch (_) {}
        return origAudioFileExt();
      };
    }

    // 5A-3. Surface RPG Maker internal Graphics.printError / printLoadingError to Kora UI banner
    if (!graphicsErrorHooked && window.Graphics) {
      graphicsErrorHooked = true;
      if (typeof window.Graphics.printError === 'function') {
        var origPrintError = window.Graphics.printError.bind(window.Graphics);
        window.Graphics.printError = function (name, message) {
          try {
            var combined = (name ? String(name) + ': ' : '') + String(message || '');
            if (combined.trim()) reportGameError(combined.trim(), '', 0);
          } catch (_) {}
          return origPrintError.apply(window.Graphics, arguments);
        };
      }
      if (typeof window.Graphics.printLoadingError === 'function') {
        var origPrintLoadErr = window.Graphics.printLoadingError.bind(window.Graphics);
        window.Graphics.printLoadingError = function (url) {
          try {
            if (url) reportGameError('에셋 로드 실패: ' + String(url), String(url), 0);
          } catch (_) {}
          return origPrintLoadErr.apply(window.Graphics, arguments);
        };
      }
    }

    // 5A-4. MV CSS GameFont Deadlock Rescue (document.fonts.check returns false forever when TTF is missing/corrupt)
    if (!fontHooked && window.Graphics && typeof window.Graphics.isFontLoaded === 'function') {
      fontHooked = true;
      var origIsFontLoaded = window.Graphics.isFontLoaded.bind(window.Graphics);
      window.Graphics.isFontLoaded = function (name) {
        if (fontForceUnlocked || fontAssetFailed) return true;
        return origIsFontLoaded(name);
      };
    }

    // 5A-5. MV Decrypter.decryptImg 404 Silent Hang Fix + Unencrypted PNG Fallback (fixes fan-translated patches!)
    if (!decrypterHooked && window.Decrypter && typeof window.Decrypter.decryptImg === 'function') {
      decrypterHooked = true;
      var origDecryptImg = window.Decrypter.decryptImg.bind(window.Decrypter);
      window.Decrypter.decryptImg = function (url, bitmap) {
        try {
          if (!bitmap || !bitmap._image || typeof window.Decrypter.extToEncryptExt !== 'function' || typeof window.Decrypter.decryptArrayBuffer !== 'function') {
            return origDecryptImg(url, bitmap);
          }
          var encUrl = window.Decrypter.extToEncryptExt(url);
          var req = new XMLHttpRequest();
          req.open('GET', encUrl);
          req.responseType = 'arraybuffer';
          var fallbackToPlain = function () {
            try {
              var plainUrl = String(url || '');
              bitmap._image.src = plainUrl;
              bitmap._image.addEventListener(
                'load',
                (bitmap._loadListener = window.Bitmap.prototype._onLoad.bind(bitmap))
              );
              bitmap._image.addEventListener(
                'error',
                (bitmap._errorListener = function () {
                  recordFailedAsset(encUrl, 404);
                  if (typeof bitmap._loader === 'function') {
                    bitmap._loader();
                  } else if (window.Bitmap && window.Bitmap.prototype._onError) {
                    window.Bitmap.prototype._onError.call(bitmap);
                  }
                })
              );
            } catch (_) {
              if (window.Bitmap && window.Bitmap.prototype._onError) {
                window.Bitmap.prototype._onError.call(bitmap);
              }
            }
          };
          req.onload = function () {
            var okLimit = window.Decrypter._xhrOk || 400;
            if (req.status < okLimit && req.response) {
              try {
                var arrBuf = window.Decrypter.decryptArrayBuffer(req.response);
                bitmap._image.src = window.Decrypter.createBlobUrl(arrBuf);
                bitmap._image.addEventListener(
                  'load',
                  (bitmap._loadListener = window.Bitmap.prototype._onLoad.bind(bitmap))
                );
                bitmap._image.addEventListener(
                  'error',
                  (bitmap._errorListener = bitmap._loader || window.Bitmap.prototype._onError.bind(bitmap))
                );
              } catch (_) {
                fallbackToPlain();
              }
            } else {
              fallbackToPlain();
            }
          };
          req.onerror = fallbackToPlain;
          req.send();
        } catch (_) {
          return origDecryptImg(url, bitmap);
        }
      };
    }

    // 5A-6. Pixel-Accurate Graphics.pageToCanvasX/Y (fixes touch/mouse offset under contain/fill scaling)
    if (!canvasCoordHooked && window.Graphics && typeof window.Graphics.pageToCanvasX === 'function' && typeof window.Graphics.pageToCanvasY === 'function') {
      canvasCoordHooked = true;
      var origPageToCanvasX = window.Graphics.pageToCanvasX.bind(window.Graphics);
      var origPageToCanvasY = window.Graphics.pageToCanvasY.bind(window.Graphics);
      window.Graphics.pageToCanvasX = function (x) {
        try {
          var canvas = this._canvas || document.getElementById('GameCanvas') || document.getElementById('gameCanvas');
          var box = getRenderedCanvasRect(canvas);
          if (box && canvas && canvas.width > 0) {
            var clientX = x - (window.scrollX || window.pageXOffset || 0);
            return Math.round(((clientX - box.left) * canvas.width) / box.width);
          }
        } catch (_) {}
        return origPageToCanvasX(x);
      };
      window.Graphics.pageToCanvasY = function (y) {
        try {
          var canvas = this._canvas || document.getElementById('GameCanvas') || document.getElementById('gameCanvas');
          var box = getRenderedCanvasRect(canvas);
          if (box && canvas && canvas.height > 0) {
            var clientY = y - (window.scrollY || window.pageYOffset || 0);
            return Math.round(((clientY - box.top) * canvas.height) / box.height);
          }
        } catch (_) {}
        return origPageToCanvasY(y);
      };
    }

    // 5A-7. TouchInput Unified PC Mouse Path (keeps hover coords synced and avoids raw touch vs mouse double-trigger)
    if (!touchInputHooked && window.TouchInput) {
      touchInputHooked = true;
      var ti = window.TouchInput;
      if (typeof ti._onMouseMove === 'function') {
        var origTiMouseMove = ti._onMouseMove.bind(ti);
        ti._onMouseMove = function (event) {
          try {
            if (event && window.Graphics && !ti._mousePressed && !ti._screenPressed) {
              var cx = window.Graphics.pageToCanvasX(event.pageX);
              var cy = window.Graphics.pageToCanvasY(event.pageY);
              if (window.Graphics.isInsideCanvas(cx, cy)) {
                ti._x = cx;
                ti._y = cy;
              }
            }
          } catch (_) {}
          return origTiMouseMove(event);
        };
      }
      if (typeof ti._onTouchStart === 'function') {
        ti._onTouchStart = function (event) {
          unlockWebAudio();
          if (event && event.cancelable) event.preventDefault();
        };
      }
      if (typeof ti._onTouchMove === 'function') {
        ti._onTouchMove = function (event) {
          if (event && event.cancelable) event.preventDefault();
        };
      }
      if (typeof ti._onTouchEnd === 'function') {
        ti._onTouchEnd = function (event) {
          if (event && event.cancelable) event.preventDefault();
        };
      }
      if (typeof ti._onTouchCancel === 'function') {
        ti._onTouchCancel = function (event) {
          if (event && event.cancelable) event.preventDefault();
        };
      }
    }

    // 5B. Speed Multiplier Hook (1x / 1.5x / 2x)
    if (!speedHooked && window.SceneManager) {
      var accum = 0;
      if (typeof window.SceneManager.updateScene === 'function') {
        speedHooked = true;
        var origUpdateScene = window.SceneManager.updateScene.bind(window.SceneManager);
        window.SceneManager.updateScene = function () {
          origUpdateScene();
          if (state.speed > 1 && !this._sceneChanging) {
            accum += state.speed - 1;
            var extraSteps = Math.floor(accum);
            if (extraSteps > 0) {
              accum -= extraSteps;
              var clamped = Math.min(extraSteps, 3);
              for (var i = 0; i < clamped; i++) {
                if (this._scene && typeof this._scene.update === 'function' && !this._sceneChanging) {
                  try {
                    origUpdateScene();
                  } catch (_) {
                    break;
                  }
                }
              }
            }
          } else {
            accum = 0;
          }
        };
      }
    }

    // 5C. WebAudio Mute Persistence Hook
    if (!audioHooked && window.WebAudio && typeof window.WebAudio.setMasterVolume === 'function') {
      audioHooked = true;
      var origSetMasterVol = window.WebAudio.setMasterVolume.bind(window.WebAudio);
      window.WebAudio.setMasterVolume = function (value) {
        state.prevVolume = value;
        if (state.muted) return origSetMasterVol(0);
        return origSetMasterVol(value);
      };
    }

    // 5D. Real-Time Non-Blocking AI Dialogue & Choices Translation Hook
    if (!messageHooked && window.Window_Message && window.Window_Message.prototype) {
      messageHooked = true;
      var origStartMessage = window.Window_Message.prototype.startMessage;
      if (typeof origStartMessage === 'function') {
        window.Window_Message.prototype.startMessage = function () {
          try {
            if (state.translateEnabled && window.$gameMessage) {
              var texts = Array.isArray(window.$gameMessage._texts)
                ? window.$gameMessage._texts.slice()
                : [];
              var choices = Array.isArray(window.$gameMessage._choices)
                ? window.$gameMessage._choices.slice()
                : [];
              requestDialogueTranslation(texts, choices);
            }
          } catch (_) {}
          return origStartMessage.apply(this, arguments);
        };
      }
    }

    // 5E. Persistent Built-in Cheat Hooks (No-Clip, No Encounter, God Mode)
    if (!cheatHooked && window.Game_Player && window.Game_Actor) {
      cheatHooked = true;
      var origIsThrough = window.Game_Player.prototype.isThrough;
      if (typeof origIsThrough === 'function') {
        window.Game_Player.prototype.isThrough = function () {
          if (state.cheats.through) return true;
          return origIsThrough.apply(this, arguments);
        };
      }
      var origCanEncounter = window.Game_Player.prototype.canEncounter;
      if (typeof origCanEncounter === 'function') {
        window.Game_Player.prototype.canEncounter = function () {
          if (state.cheats.noEncounter) return false;
          return origCanEncounter.apply(this, arguments);
        };
      }
      var origGainHp = window.Game_Actor.prototype.gainHp;
      if (typeof origGainHp === 'function') {
        window.Game_Actor.prototype.gainHp = function (value) {
          if (state.cheats.godMode && value < 0) {
            return; // Block all HP damage to party actors
          }
          return origGainHp.apply(this, arguments);
        };
      }
      var origPaySkillCost = window.Game_Actor.prototype.paySkillCost;
      if (typeof origPaySkillCost === 'function') {
        window.Game_Actor.prototype.paySkillCost = function (skill) {
          if (state.cheats.godMode) return; // Infinite MP/TP in God Mode
          return origPaySkillCost.apply(this, arguments);
        };
      }
      var origAddState = window.Game_Actor.prototype.addState;
      if (typeof origAddState === 'function') {
        window.Game_Actor.prototype.addState = function (stateId) {
          if (state.cheats.godMode && typeof this.deathStateId === 'function' && stateId === this.deathStateId()) {
            return; // Prevent instant death
          }
          return origAddState.apply(this, arguments);
        };
      }
    }

    // 5F. TyranoScript / Visual Novel Real-Time Dialogue & Choice Translation Observer
    if (!tyranoObserverHooked && (window.TYRANO || document.getElementById('tyrano_base'))) {
      tyranoObserverHooked = true;
      if (window.TYRANO && state.engine !== 'TYRANO') {
        state.engine = 'TYRANO';
        applyViewportStyle();
      }
      var tyranoTimer = null;
      var scanTyranoDialogue = function () {
        if (!state.translateEnabled) return;
        try {
          var base = document.getElementById('tyrano_base') || document.body;
          if (!base) return;
          var msgEls = base.querySelectorAll('.message_inner');
          var lines = [];
          for (var i = 0; i < msgEls.length; i++) {
            var el = msgEls[i];
            if (!el || el.offsetParent === null) continue;
            var txt = (el.innerText || el.textContent || '').trim();
            if (txt) lines.push(txt);
          }
          var choiceEls = base.querySelectorAll('.glink_button, .button_graphic');
          var choices = [];
          for (var j = 0; j < choiceEls.length; j++) {
            var cEl = choiceEls[j];
            if (!cEl || cEl.offsetParent === null) continue;
            var cTxt = (cEl.innerText || cEl.textContent || '').trim();
            if (cTxt) choices.push(cTxt);
          }
          if (lines.length > 0 || choices.length > 0) {
            requestDialogueTranslation(lines, choices);
          }
        } catch (_) {}
      };
      try {
        var obsTarget = document.getElementById('tyrano_base') || document.body;
        if (obsTarget && typeof MutationObserver !== 'undefined') {
          var mo = new MutationObserver(function () {
            if (!state.translateEnabled) return;
            if (tyranoTimer) window.clearTimeout(tyranoTimer);
            tyranoTimer = window.setTimeout(scanTyranoDialogue, 380);
          });
          mo.observe(obsTarget, { childList: true, subtree: true, characterData: true });
        }
      } catch (_) {}
    }

    var isReady =
      (window.SceneManager && window.Graphics) ||
      Boolean(window.TYRANO && window.TYRANO.kag) ||
      (IS_GENERIC_WEB_ENGINE && document.readyState === 'complete');

    if (!state.readyPosted && isReady) {
      state.readyPosted = true;
      postParent({
        type: 'kora-rpg-ready',
        engine: state.engine,
        title: document.title || '',
      });
      if (state.muted) applyMuteState();
    }
  }

  // Zero-delay early hook triggers: intercept dynamic <script> additions (MZ main.js) and
  // static <script> parsing (MV index.html) so PluginManager & StorageManager are hooked
  // synchronously BEFORE plugins.js or Scene_Boot ever runs!
  if (!SKIP_NODE_NWJS_SHIM) (function installZeroDelayScriptObserver() {
    try {
      function inspectAddedScript(node) {
        if (!node || node.nodeType !== 1 || String(node.tagName).toUpperCase() !== 'SCRIPT') return;
        if (node.__koraManagedPlugin) return;
        var src = node.getAttribute('src') || node.src || '';
        if (!src) return;
        if (/(?:^|\/)js\/(?:libs\/|plugins\/|rmmz_|rpg_|plugins\.js)/i.test(src)) {
          node.async = false;
        }
        node.addEventListener('load', tryInstallEngineHooks, { once: true });
      }

      var origAppendChild = Node.prototype.appendChild;
      Node.prototype.appendChild = function (child) {
        inspectAddedScript(child);
        return origAppendChild.call(this, child);
      };
      var origInsertBefore = Node.prototype.insertBefore;
      Node.prototype.insertBefore = function (child, ref) {
        inspectAddedScript(child);
        return origInsertBefore.call(this, child, ref);
      };

      if (typeof MutationObserver !== 'undefined' && document.documentElement) {
        var scriptObserver = new MutationObserver(function (mutations) {
          if (mutations) {
            for (var m = 0; m < mutations.length; m++) {
              var added = mutations[m].addedNodes;
              if (!added) continue;
              for (var n = 0; n < added.length; n++) {
                inspectAddedScript(added[n]);
              }
            }
          }
          tryInstallEngineHooks();
          if (pluginManagerHooked && storageHooked && sceneRunHooked && speedHooked && messageHooked && cheatHooked) {
            scriptObserver.disconnect();
          }
        });
        scriptObserver.observe(document.documentElement, { childList: true, subtree: true });
        window.setTimeout(function () {
          try { scriptObserver.disconnect(); } catch (_) {}
        }, 20000);
      }
    } catch (_) {}
  })();

  var hookInterval = window.setInterval(function () {
    tryInstallEngineHooks();
    if (
      state.readyPosted &&
      ((pluginManagerHooked && storageHooked && speedHooked && messageHooked && cheatHooked) ||
        tyranoObserverHooked ||
        IS_GENERIC_WEB_ENGINE)
    ) {
      window.clearInterval(hookInterval);
    }
  }, 50);

  document.addEventListener('readystatechange', tryInstallEngineHooks);
  document.addEventListener('DOMContentLoaded', tryInstallEngineHooks);
  window.addEventListener('load', tryInstallEngineHooks);

  window.setTimeout(function () {
    window.clearInterval(hookInterval);
  }, 30000);

  // Expose synchronous hook trigger for MainActivity's pre-main.js inline hook
  window.__koraTryHook = tryInstallEngineHooks;

  // 5G. Boot Watchdog & Safe Auto-Recovery for silent "Now Loading..." stalls (Scene_Boot AND initial Scene_Title)
  (function installBootWatchdog() {
    if (IS_GENERIC_WEB_ENGINE) return;
    var bootStartMs = Date.now();
    var effekseerFallbackTried = false;
    var stallReported = false;

    function collectStuckBitmaps() {
      var stuck = [];
      try {
        var im = window.ImageManager;
        if (!im) return stuck;
        var items = (im._imageCache && im._imageCache._items) || im._cache || null;
        if (items && typeof items === 'object') {
          var keys = Object.keys(items);
          for (var i = 0; i < keys.length && stuck.length < 4; i++) {
            var entry = items[keys[i]];
            var bmp = (entry && entry.bitmap) ? entry.bitmap : entry;
            if (bmp && typeof bmp.isReady === 'function' && !bmp.isReady()) {
              var u = bmp._url || keys[i];
              stuck.push(String(u) + '(' + (bmp._loadingState || 'loading') + ')');
            }
          }
        }
      } catch (_) {}
      return stuck;
    }

    function collectMissingDatabaseFiles() {
      var missing = [];
      try {
        var dm = window.DataManager;
        if (dm && Array.isArray(dm._databaseFiles)) {
          for (var i = 0; i < dm._databaseFiles.length && missing.length < 4; i++) {
            var f = dm._databaseFiles[i];
            if (f && f.name && !window[f.name]) {
              missing.push(f.src || f.name);
            }
          }
        }
      } catch (_) {}
      return missing;
    }

    var watchdog = window.setInterval(function () {
      var elapsed = Date.now() - bootStartMs;
      if (elapsed > 26000) {
        window.clearInterval(watchdog);
        return;
      }
      var sm = window.SceneManager;
      var sb = window.Scene_Boot;
      var bootedPastBoot = Boolean(
        sm && sb && sm._scene && !(sm._scene instanceof sb) && sm._sceneStarted === true
      );

      // Stop watching as soon as Scene_Boot finished and the next scene (Title/Map) has started
      if (bootedPastBoot) {
        window.clearInterval(watchdog);
        return;
      }

      // 1) Safe auto-unblock after 4.5s if Scene_Boot is stuck solely on GameFont / CSS fonts / localforage / config
      if (elapsed >= 4500 && sm && sb && sm._scene && sm._scene instanceof sb) {
        try {
          var dbLoaded = !window.DataManager || typeof window.DataManager.isDatabaseLoaded !== 'function'
            || window.DataManager.isDatabaseLoaded();
          if (dbLoaded) {
            fontForceUnlocked = true;
            if (window.Graphics && window.Graphics._fontLoaded && typeof window.Graphics._fontLoaded === 'object' && !(window.FontFaceSet && window.Graphics._fontLoaded instanceof window.FontFaceSet)) {
              window.Graphics._fontLoaded['GameFont'] = true;
            }
            if (window.StorageManager && window.StorageManager._forageKeysUpdated === false) {
              if (!Array.isArray(window.StorageManager._forageKeys)) {
                window.StorageManager._forageKeys = [];
              }
              window.StorageManager._forageKeysUpdated = true;
            }
            if (window.ConfigManager && window.ConfigManager._isLoaded === false) {
              window.ConfigManager._isLoaded = true;
            }
            if (window.DataManager && typeof window.DataManager.isGlobalInfoLoaded === 'function' && !window.DataManager.isGlobalInfoLoaded()) {
              window.DataManager._globalInfo = [];
            }
          }
        } catch (_) {}
      }

      // 2) Safe fallback after 7s if MZ effekseer.initRuntime or a non-critical plugin error stalled SceneManager.run(Scene_Boot)
      if (
        !effekseerFallbackTried &&
        elapsed >= 7000 &&
        document.readyState === 'complete' &&
        sm &&
        sb &&
        !sm._scene &&
        !pluginLoading &&
        pluginQueue.length === 0
      ) {
        effekseerFallbackTried = true;
        try {
          var spinner = document.getElementById('loadingSpinner');
          if (spinner && spinner.parentNode) spinner.parentNode.removeChild(spinner);
          sm.run(sb);
        } catch (_) {}
      }

      // 3) If still stuck after 9s with no error banner, report the exact bottleneck to user
      if (!stallReported && elapsed >= 9000 && reportedErrorCount === 0) {
        stallReported = true;
        var reasons = [];
        try {
          if (!sm || !sb) {
            reasons.push('코어 엔진 스크립트 로드 미완료');
          } else {
            var sceneName = sm._scene && sm._scene.constructor ? sm._scene.constructor.name : 'none';
            reasons.push('씬=' + sceneName + (sm._sceneStarted === false ? '(미시작)' : ''));
            if (pluginLoading || pluginQueue.length > 0) {
              reasons.push('플러그인 대기(' + pluginQueue.length + ')');
            }
            if (!sm._scene) {
              reasons.push('엔진 부트 시작 실패(Effekseer/main.js)');
            } else {
              if (window.DataManager && typeof window.DataManager.isDatabaseLoaded === 'function' && !window.DataManager.isDatabaseLoaded()) {
                var missDb = collectMissingDatabaseFiles();
                reasons.push('DB 미완료' + (missDb.length ? '(' + missDb.join(',') + ')' : ''));
              }
              if (window.ImageManager && typeof window.ImageManager.isReady === 'function' && !window.ImageManager.isReady()) {
                var stuckImg = collectStuckBitmaps();
                reasons.push('이미지 미완료' + (stuckImg.length ? '(' + stuckImg.join(',') + ')' : ''));
              }
              if (window.FontManager && typeof window.FontManager.isReady === 'function' && !window.FontManager.isReady()) {
                reasons.push('폰트 미완료');
              }
              if (window.ConfigManager && typeof window.ConfigManager.isLoaded === 'function' && !window.ConfigManager.isLoaded()) {
                reasons.push('설정(Config) 미완료');
              }
              if (window.Graphics && typeof window.Graphics._loadingCount === 'number' && window.Graphics._loadingCount > 0) {
                reasons.push('LoadingCount=' + window.Graphics._loadingCount);
              }
            }
          }
        } catch (_) {}

        var detail = reasons.length > 0 ? reasons.join(' · ') : 'Scene_Boot 대기 중';
        if (failedAssetUrls.length > 0) {
          detail += ' · 404: ' + failedAssetUrls.slice(0, 3).join(', ');
        }
        reportGameError('로딩 지연 [' + BRIDGE_BUILD_TAG + ']: ' + detail, '', 0);
      }
    }, 1000);
  })();

  // 6. Built-in RPG Maker MV / MZ & TyranoScript Cheat Engine
  var tyranoKeyMap = Object.create(null);

  function buildTyranoCheatSnapshot() {
    var kag = window.TYRANO && window.TYRANO.kag;
    if (!kag) return null;
    tyranoKeyMap = Object.create(null);
    var switches = [];
    var variables = [];
    var nextId = 1;

    function collectVars(obj, prefixLabel, scope) {
      if (!obj || typeof obj !== 'object') return;
      var keys = Object.keys(obj);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (!k || k.indexOf('_') === 0) continue;
        var val = obj[k];
        var t = typeof val;
        if (t !== 'boolean' && t !== 'number' && t !== 'string') continue;
        var id = nextId++;
        tyranoKeyMap[id] = { scope: scope, key: k };
        if (t === 'boolean') {
          switches.push({ id: id, name: prefixLabel + '.' + k, value: val });
        } else {
          variables.push({ id: id, name: prefixLabel + '.' + k, value: val });
        }
      }
    }

    collectVars(kag.stat && kag.stat.f, '게임변수 f', 'f');
    collectVars(kag.variable && kag.variable.sf, '시스템변수 sf', 'sf');

    return {
      inGame: true,
      inBattle: false,
      engine: 'TYRANO',
      mapId: 0,
      mapName: (kag.stat && kag.stat.current_scenario) ? String(kag.stat.current_scenario) : '',
      playerX: 0,
      playerY: 0,
      gold: 0,
      moveSpeed: 4,
      godMode: false,
      through: false,
      noEncounter: false,
      party: [],
      items: [],
      weapons: [],
      armors: [],
      switches: switches,
      variables: variables,
      maps: [],
    };
  }

  function buildCheatSnapshot() {
    if (window.TYRANO && window.TYRANO.kag && !window.$gameParty) {
      return buildTyranoCheatSnapshot();
    }
    var inGame = Boolean(window.$gameParty && window.$gamePlayer && window.$gameMap);
    var inBattle = Boolean(
      window.SceneManager &&
      window.SceneManager._scene &&
      window.Scene_Battle &&
      window.SceneManager._scene instanceof window.Scene_Battle
    );

    var party = [];
    if (inGame && typeof window.$gameParty.members === 'function') {
      var members = window.$gameParty.members() || [];
      for (var i = 0; i < members.length; i++) {
        var a = members[i];
        if (!a) continue;
        party.push({
          id: typeof a.actorId === 'function' ? a.actorId() : i + 1,
          name: typeof a.name === 'function' ? a.name() : 'Actor ' + (i + 1),
          level: a.level || 1,
          hp: a.hp || 0,
          mhp: a.mhp || 1,
          mp: a.mp || 0,
          mmp: a.mmp || 0,
          atk: typeof a.param === 'function' ? a.param(2) : 0,
          def: typeof a.param === 'function' ? a.param(3) : 0,
          mat: typeof a.param === 'function' ? a.param(4) : 0,
          mdf: typeof a.param === 'function' ? a.param(5) : 0,
          agi: typeof a.param === 'function' ? a.param(6) : 0,
          luk: typeof a.param === 'function' ? a.param(7) : 0,
        });
      }
    }

    function isMeaningfulName(raw) {
      var s = String(raw || '').trim();
      if (!s) return false;
      // Exclude RPG Maker editor divider rows like "----", "====", "━━━", "　　"
      if (/^[-=_*~#─━═■□◆◇★☆・·\s\u3000]+$/.test(s)) return false;
      return true;
    }

    function mapDatabaseList(arr, countFn) {
      var out = [];
      if (!Array.isArray(arr)) return out;
      for (var i = 1; i < arr.length; i++) {
        var obj = arr[i];
        if (!obj || !isMeaningfulName(obj.name)) continue;
        var desc = obj.description ? String(obj.description).replace(/\s+/g, ' ').trim() : '';
        out.push({
          id: obj.id || i,
          name: String(obj.name).trim(),
          description: desc.slice(0, 80),
          owned: inGame && countFn ? countFn(obj) : 0,
        });
      }
      return out;
    }

    var items = mapDatabaseList(window.$dataItems, function (o) {
      return typeof window.$gameParty.numItems === 'function' ? window.$gameParty.numItems(o) : 0;
    });
    var weapons = mapDatabaseList(window.$dataWeapons, function (o) {
      return typeof window.$gameParty.numItems === 'function' ? window.$gameParty.numItems(o) : 0;
    });
    var armors = mapDatabaseList(window.$dataArmors, function (o) {
      return typeof window.$gameParty.numItems === 'function' ? window.$gameParty.numItems(o) : 0;
    });

    var switches = [];
    if (window.$dataSystem && Array.isArray(window.$dataSystem.switches)) {
      var swNames = window.$dataSystem.switches;
      for (var s = 1; s < swNames.length; s++) {
        if (!isMeaningfulName(swNames[s])) continue;
        switches.push({
          id: s,
          name: String(swNames[s]).trim(),
          value: Boolean(window.$gameSwitches && window.$gameSwitches.value(s)),
        });
      }
    }

    var variables = [];
    if (window.$dataSystem && Array.isArray(window.$dataSystem.variables)) {
      var vNames = window.$dataSystem.variables;
      for (var v = 1; v < vNames.length; v++) {
        if (!isMeaningfulName(vNames[v])) continue;
        var rawVal = window.$gameVariables ? window.$gameVariables.value(v) : 0;
        variables.push({
          id: v,
          name: String(vNames[v]).trim(),
          value: rawVal == null ? 0 : rawVal,
        });
      }
    }

    var maps = [];
    if (Array.isArray(window.$dataMapInfos)) {
      for (var m = 1; m < window.$dataMapInfos.length; m++) {
        var mi = window.$dataMapInfos[m];
        if (!mi || !isMeaningfulName(mi.name)) continue;
        maps.push({
          id: mi.id || m,
          name: String(mi.name).trim(),
        });
      }
    }

    var curMapId = inGame && typeof window.$gameMap.mapId === 'function' ? window.$gameMap.mapId() : 0;
    var curMapName = '';
    if (curMapId && Array.isArray(window.$dataMapInfos) && window.$dataMapInfos[curMapId]) {
      curMapName = String(window.$dataMapInfos[curMapId].name || '');
    }

    return {
      inGame: inGame,
      inBattle: inBattle,
      engine: state.engine,
      mapId: curMapId,
      mapName: curMapName,
      playerX: inGame ? window.$gamePlayer.x || 0 : 0,
      playerY: inGame ? window.$gamePlayer.y || 0 : 0,
      gold: inGame && typeof window.$gameParty.gold === 'function' ? window.$gameParty.gold() : 0,
      moveSpeed: inGame && typeof window.$gamePlayer.moveSpeed === 'function' ? window.$gamePlayer.moveSpeed() : 4,
      godMode: state.cheats.godMode,
      through: state.cheats.through,
      noEncounter: state.cheats.noEncounter,
      party: party,
      items: items,
      weapons: weapons,
      armors: armors,
      switches: switches,
      variables: variables,
      maps: maps,
    };
  }

  function handleCheatAction(action, payload) {
    payload = payload || {};
    if (action === 'snapshot') {
      return { ok: true, snapshot: buildCheatSnapshot() };
    }

    // TyranoScript variable/flag editing (`f.*` and `sf.*`)
    if (window.TYRANO && window.TYRANO.kag && !window.$gameParty) {
      var kag = window.TYRANO.kag;
      if (action === 'setSwitch' || action === 'setVariable') {
        var entry = tyranoKeyMap[Number(payload.id)];
        if (entry) {
          var bag = entry.scope === 'sf' ? (kag.variable && kag.variable.sf) : (kag.stat && kag.stat.f);
          if (bag) {
            if (action === 'setSwitch') {
              bag[entry.key] = Boolean(payload.value);
            } else {
              var rv = payload.value;
              var nv = Number(rv);
              bag[entry.key] = rv !== '' && !isNaN(nv) ? nv : String(rv);
            }
            if (entry.scope === 'sf' && typeof kag.saveSystemVariable === 'function') {
              try { kag.saveSystemVariable(); } catch (_) {}
            }
          }
        }
      }
      return { ok: true, snapshot: buildCheatSnapshot() };
    }

    if (!window.$gameParty || !window.$gamePlayer) {
      return { ok: false, error: '게임에 진입(새 게임 또는 이어하기)한 뒤 치트를 사용할 수 있습니다.' };
    }

    if (action === 'setThrough') {
      state.cheats.through = Boolean(payload.enabled);
      if (typeof window.$gamePlayer.setThrough === 'function') {
        window.$gamePlayer.setThrough(state.cheats.through);
      }
    } else if (action === 'setNoEncounter') {
      state.cheats.noEncounter = Boolean(payload.enabled);
    } else if (action === 'setGodMode') {
      state.cheats.godMode = Boolean(payload.enabled);
      if (state.cheats.godMode && typeof window.$gameParty.members === 'function') {
        window.$gameParty.members().forEach(function (a) {
          if (a && typeof a.recoverAll === 'function') a.recoverAll();
        });
      }
    } else if (action === 'setMoveSpeed') {
      var spd = Math.max(1, Math.min(7, Number(payload.speed) || 4));
      if (typeof window.$gamePlayer.setMoveSpeed === 'function') {
        window.$gamePlayer.setMoveSpeed(spd);
      }
    } else if (action === 'fullRecover') {
      window.$gameParty.members().forEach(function (a) {
        if (a && typeof a.recoverAll === 'function') a.recoverAll();
      });
    } else if (action === 'forceSave') {
      if (window.SceneManager && window.Scene_Save) {
        window.SceneManager.push(window.Scene_Save);
      }
    } else if (action === 'battleWin') {
      if (window.$gameTroop && typeof window.$gameTroop.members === 'function') {
        window.$gameTroop.members().forEach(function (enemy) {
          if (enemy && typeof enemy.setHp === 'function') {
            enemy.setHp(0);
            if (typeof enemy.performCollapse === 'function') enemy.performCollapse();
          }
        });
        if (window.BattleManager && typeof window.BattleManager.checkBattleEnd === 'function') {
          window.BattleManager.checkBattleEnd();
        }
      }
    } else if (action === 'battleEscape') {
      if (window.BattleManager && typeof window.BattleManager.processAbort === 'function') {
        window.BattleManager.processAbort();
      }
    } else if (action === 'addGold') {
      var delta = Number(payload.amount) || 0;
      window.$gameParty.gainGold(delta);
    } else if (action === 'setGold') {
      var targetGold = Math.max(0, Math.floor(Number(payload.amount) || 0));
      var cur = window.$gameParty.gold();
      window.$gameParty.gainGold(targetGold - cur);
    } else if (action === 'setActorLevel') {
      var actor = window.$gameActors && window.$gameActors.actor(Number(payload.actorId));
      if (actor && typeof actor.changeLevel === 'function') {
        var lvl = Math.max(1, Math.min(999, Math.floor(Number(payload.level) || 1)));
        actor.changeLevel(lvl, false);
        if (typeof actor.recoverAll === 'function') actor.recoverAll();
      }
    } else if (action === 'addActorParam') {
      var actor2 = window.$gameActors && window.$gameActors.actor(Number(payload.actorId));
      var paramId = Number(payload.paramId);
      var addVal = Number(payload.delta) || 0;
      if (actor2 && typeof actor2.addParam === 'function' && paramId >= 0 && paramId <= 7) {
        actor2.addParam(paramId, addVal);
        if (paramId === 0 && typeof actor2.setHp === 'function') actor2.setHp(actor2.mhp);
        if (paramId === 1 && typeof actor2.setMp === 'function') actor2.setMp(actor2.mmp);
      }
    } else if (action === 'gainItem') {
      var cat = String(payload.category || 'item');
      var itemId = Number(payload.itemId);
      var amt = Number(payload.amount) || 1;
      var dbArr = cat === 'weapon' ? window.$dataWeapons : cat === 'armor' ? window.$dataArmors : window.$dataItems;
      var itemObj = Array.isArray(dbArr) ? dbArr[itemId] : null;
      if (itemObj) {
        window.$gameParty.gainItem(itemObj, amt);
      }
    } else if (action === 'setSwitch') {
      var swId = Number(payload.id);
      if (window.$gameSwitches && swId > 0) {
        window.$gameSwitches.setValue(swId, Boolean(payload.value));
      }
    } else if (action === 'setVariable') {
      var varId = Number(payload.id);
      if (window.$gameVariables && varId > 0) {
        var rawV = payload.value;
        var numV = Number(rawV);
        window.$gameVariables.setValue(varId, rawV !== '' && !isNaN(numV) ? numV : String(rawV));
      }
    } else if (action === 'teleport') {
      var mapId = Number(payload.mapId);
      var tx = Math.max(0, Math.floor(Number(payload.x) || 0));
      var ty = Math.max(0, Math.floor(Number(payload.y) || 0));
      if (mapId > 0 && typeof window.$gamePlayer.reserveTransfer === 'function') {
        window.$gamePlayer.reserveTransfer(mapId, tx, ty, 2, 0);
      }
    }

    return { ok: true, snapshot: buildCheatSnapshot() };
  }

  // 7. PixiJS WebGL-Safe Screen Snapshot for Vision Image Translation Overlay
  function captureGameCanvas() {
    var dataUrl = '';
    var width = 0;
    var height = 0;

    // Preferred: RPG Maker MV/MZ SceneManager.snap() captures PixiJS WebGL cleanly without black frames!
    try {
      if (window.SceneManager && typeof window.SceneManager.snap === 'function') {
        var snapBitmap = window.SceneManager.snap();
        var snapCanvas = snapBitmap && (snapBitmap._canvas || snapBitmap.canvas);
        if (snapCanvas && typeof snapCanvas.toDataURL === 'function') {
          width = snapCanvas.width || 0;
          height = snapCanvas.height || 0;
          dataUrl = snapCanvas.toDataURL('image/jpeg', 0.84);
        }
      }
    } catch (_) {}

    // Fallback: direct DOM canvas
    var domCanvas =
      document.getElementById('gameCanvas') ||
      document.getElementById('GameCanvas') ||
      document.querySelector('canvas');

    if (!dataUrl && domCanvas && typeof domCanvas.toDataURL === 'function') {
      try {
        width = domCanvas.width || 0;
        height = domCanvas.height || 0;
        dataUrl = domCanvas.toDataURL('image/jpeg', 0.84);
      } catch (_) {}
    }

    var rectObj = null;
    var stageEl = domCanvas || document.getElementById('tyrano_base') || document.body;

    // Fallback for DOM-based games (TyranoScript / Visual Novels): composite visible <img> + text onto offscreen 2D canvas
    if (!dataUrl && stageEl) {
      try {
        var sr = stageEl.getBoundingClientRect();
        var cw = Math.max(320, Math.min(1280, Math.round(sr.width || window.innerWidth || 960)));
        var ch = Math.max(240, Math.min(960, Math.round(sr.height || window.innerHeight || 540)));
        var off = document.createElement('canvas');
        off.width = cw;
        off.height = ch;
        var ctx = off.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, cw, ch);
          var sx = cw / Math.max(1, sr.width || cw);
          var sy = ch / Math.max(1, sr.height || ch);
          var imgs = stageEl.querySelectorAll('img');
          for (var i = 0; i < imgs.length; i++) {
            var im = imgs[i];
            if (!im.complete || im.naturalWidth === 0 || im.offsetParent === null) continue;
            var ir = im.getBoundingClientRect();
            if (ir.width < 2 || ir.height < 2) continue;
            try {
              ctx.drawImage(im, (ir.left - sr.left) * sx, (ir.top - sr.top) * sy, ir.width * sx, ir.height * sy);
            } catch (_) {}
          }
          var textEls = stageEl.querySelectorAll('.message_inner, .glink_button, button, a, p, span');
          ctx.font = 'bold 18px sans-serif';
          for (var j = 0; j < textEls.length; j++) {
            var te = textEls[j];
            if (!te || te.offsetParent === null || te.children.length > 0) continue;
            var tVal = (te.textContent || '').trim();
            if (!tVal) continue;
            var tr = te.getBoundingClientRect();
            if (tr.width < 4 || tr.height < 4) continue;
            var tx = (tr.left - sr.left) * sx;
            var ty = (tr.top - sr.top) * sy;
            ctx.fillStyle = 'rgba(0,0,0,0.65)';
            ctx.fillRect(tx - 2, ty - 2, tr.width * sx + 4, tr.height * sy + 4);
            ctx.fillStyle = '#fff';
            ctx.fillText(tVal.slice(0, 80), tx + 2, ty + Math.min(20, tr.height * sy));
          }
          width = cw;
          height = ch;
          dataUrl = off.toDataURL('image/jpeg', 0.84);
        }
      } catch (_) {}
    }

    if (stageEl && typeof stageEl.getBoundingClientRect === 'function') {
      var r = stageEl.getBoundingClientRect();
      var vw = window.innerWidth || 1;
      var vh = window.innerHeight || 1;
      rectObj = {
        leftPct: (r.left / vw) * 100,
        topPct: (r.top / vh) * 100,
        widthPct: (r.width / vw) * 100,
        heightPct: (r.height / vh) * 100,
      };
    }

    if (!dataUrl) {
      throw new Error('게임 화면을 캡처할 수 없습니다. 게임이 완전히 로드된 뒤 다시 시도해 주세요.');
    }
    return { dataUrl: dataUrl, width: width, height: height, canvasRect: rectObj };
  }

  // 8. Save Backup / Restore Helpers (localStorage + MZ localforage)
  async function exportGameSaves() {
    var vfsPrefix = 'kora_vfs_' + GAME_ID + ':';
    var lsEntries = {};
    try {
      var ls = window.localStorage;
      var totalLen = _rawLsLenGet ? _rawLsLenGet.call(ls) : ls.length;
      for (var i = 0; i < totalLen; i++) {
        var k = _rawLsKey ? _rawLsKey.call(ls, i) : ls.key(i);
        if (k && (k.indexOf(SAVE_PREFIX) === 0 || k.indexOf(vfsPrefix) === 0)) {
          lsEntries[k] = _rawLsGet ? _rawLsGet.call(ls, k) : ls.getItem(k);
        }
      }
    } catch (_) {}

    var lfEntries = {};
    try {
      if (window.localforage && typeof window.localforage.keys === 'function') {
        var keys = await window.localforage.keys();
        for (var j = 0; j < keys.length; j++) {
          var fk = keys[j];
          if (typeof fk === 'string' && (fk.indexOf(SAVE_PREFIX) === 0 || fk.indexOf(vfsPrefix) === 0)) {
            lfEntries[fk] = await window.localforage.getItem(fk);
          }
        }
      }
    } catch (_) {}

    return {
      gameId: GAME_ID,
      engine: state.engine,
      exportedAt: new Date().toISOString(),
      localStorage: lsEntries,
      localforage: lfEntries,
    };
  }

  async function importGameSaves(bundle) {
    var vfsPrefix = 'kora_vfs_' + GAME_ID + ':';
    var count = 0;
    if (bundle && bundle.localStorage && typeof bundle.localStorage === 'object') {
      var lsKeys = Object.keys(bundle.localStorage);
      for (var i = 0; i < lsKeys.length; i++) {
        var k = lsKeys[i];
        var val = bundle.localStorage[k];
        if (typeof val === 'string') {
          var normalizedKey = k.indexOf('kora_vfs_') === 0
            ? vfsPrefix + k.slice(k.indexOf(':') + 1)
            : k.indexOf('kora_rm_') === 0
              ? SAVE_PREFIX + k.slice(k.indexOf(':') + 1)
              : SAVE_PREFIX + k;
          if (_rawLsSet) {
            _rawLsSet.call(window.localStorage, normalizedKey, val);
          } else {
            window.localStorage.setItem(normalizedKey, val);
          }
          count++;
        }
      }
    }
    if (bundle && bundle.localforage && typeof bundle.localforage === 'object' && window.localforage) {
      var lfKeys = Object.keys(bundle.localforage);
      for (var j = 0; j < lfKeys.length; j++) {
        var fk = lfKeys[j];
        var fval = bundle.localforage[fk];
        var normFk = fk.indexOf('kora_vfs_') === 0
          ? vfsPrefix + fk.slice(fk.indexOf(':') + 1)
          : fk.indexOf('kora_rm_') === 0
            ? SAVE_PREFIX + fk.slice(fk.indexOf(':') + 1)
            : SAVE_PREFIX + fk;
        await window.localforage.setItem(normFk, fval);
        count++;
      }
    }
    return count;
  }

  // 9. Parent <-> Game Message Channel
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent) return;
    if (PARENT_ORIGIN && ev.origin !== PARENT_ORIGIN) return;
    var data = ev.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'kora-rpg-key') {
      triggerVirtualKey(
        data.inputName,
        data.key,
        data.code,
        data.keyCode,
        data.action === 'down'
      );
    } else if (data.type === 'kora-rpg-release-all') {
      releaseAllVirtualKeys();
    } else if (data.type === 'kora-rpg-mute') {
      state.muted = Boolean(data.muted);
      applyMuteState();
    } else if (data.type === 'kora-rpg-speed') {
      var s = Number(data.speed);
      state.speed = isFinite(s) && s >= 1 && s <= 3 ? s : 1;
    } else if (data.type === 'kora-rpg-fit') {
      state.fitMode = data.mode === 'fill' ? 'fill' : 'contain';
      applyViewportStyle();
      try { window.dispatchEvent(new Event('resize')); } catch (_) {}
    } else if (data.type === 'kora-rpg-translate-config') {
      state.translateEnabled = Boolean(data.enabled);
      if (data.targetLang) state.translateTargetLang = String(data.targetLang);
      state.lastTranslatedText = '';
    } else if (data.type === 'kora-rpg-translate-res') {
      if (data.cacheKey && data.translated) {
        state.translationCache[data.cacheKey] = {
          translated: String(data.translated),
          choices: Array.isArray(data.choices) ? data.choices : [],
        };
      }
    } else if (data.type === 'kora-rpg-cheat') {
      try {
        var cheatRes = handleCheatAction(data.action, data.payload);
        postParent(
          Object.assign(
            { type: 'kora-rpg-cheat-res', reqId: data.reqId, action: data.action },
            cheatRes
          )
        );
      } catch (err) {
        postParent({
          type: 'kora-rpg-cheat-res',
          reqId: data.reqId,
          action: data.action,
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    } else if (data.type === 'kora-rpg-capture-canvas') {
      try {
        var cap = captureGameCanvas();
        postParent(
          Object.assign({ type: 'kora-rpg-capture-canvas-res', reqId: data.reqId, ok: true }, cap)
        );
      } catch (err) {
        postParent({
          type: 'kora-rpg-capture-canvas-res',
          reqId: data.reqId,
          ok: false,
          error: String(err && err.message ? err.message : err),
        });
      }
    } else if (data.type === 'kora-rpg-export-saves') {
      exportGameSaves()
        .then(function (bundle) {
          postParent({ type: 'kora-rpg-export-saves-res', reqId: data.reqId, ok: true, bundle: bundle });
        })
        .catch(function (err) {
          postParent({ type: 'kora-rpg-export-saves-res', reqId: data.reqId, ok: false, error: String(err && err.message ? err.message : err) });
        });
    } else if (data.type === 'kora-rpg-import-saves') {
      importGameSaves(data.bundle)
        .then(function (count) {
          postParent({ type: 'kora-rpg-import-saves-res', reqId: data.reqId, ok: true, count: count });
        })
        .catch(function (err) {
          postParent({ type: 'kora-rpg-import-saves-res', reqId: data.reqId, ok: false, error: String(err && err.message ? err.message : err) });
        });
    }
  });

  // 10. Error reporting to parent Kora UI (captures script/resource load failures & runtime errors)
  var reportedErrorCount = 0;
  function reportGameError(message, filename, lineno) {
    if (!message) return;
    reportedErrorCount++;
    var msgText = String(message);
    if (msgText.indexOf('PluginManagerEx is not defined') !== -1) {
      msgText += ' (기반 플러그인 PluginCommonBase.js 누락/비활성 [' + BRIDGE_BUILD_TAG + '])';
    } else if (msgText.indexOf('CGMZ_Temp is not defined') !== -1 || msgText.indexOf('CGMZ_Core is not defined') !== -1) {
      msgText += ' (기반 플러그인 CGMZ_Core.js 누락/버전 불일치 [' + BRIDGE_BUILD_TAG + '])';
    }
    postParent({
      type: 'kora-rpg-error',
      message: msgText,
      filename: filename ? String(filename) : '',
      lineno: typeof lineno === 'number' ? lineno : 0,
      isFirst: reportedErrorCount === 1,
    });
  }

  window.addEventListener(
    'error',
    function (e) {
      if (!e) return;
      var target = e.target;
      if (target && target !== window && target.tagName) {
        var tag = String(target.tagName).toUpperCase();
        var src = target.getAttribute('src') || target.src || '';
        if (tag === 'SCRIPT') {
          recordFailedAsset(src, 404);
          reportGameError('스크립트 로드 실패: ' + (src || '(unknown script)'), src, 0);
        } else if (tag === 'IMG' || tag === 'AUDIO' || tag === 'VIDEO') {
          recordFailedAsset(src, 404);
        }
        return;
      }
      var msg = e.message || (e.error && e.error.message) || '';
      if (msg) {
        var shortFile = '';
        if (e.filename) {
          try {
            var parts = String(e.filename).split('/');
            shortFile = parts.slice(-2).join('/');
          } catch (_) {
            shortFile = String(e.filename);
          }
        }
        var loc = shortFile ? ' [' + shortFile + (e.lineno ? ':' + e.lineno : '') + ']' : '';
        reportGameError(String(msg) + loc, e.filename || '', e.lineno || 0);
      }
    },
    true
  );

  window.addEventListener('unhandledrejection', function (e) {
    if (!e || !e.reason) return;
    var msg = e.reason.message || String(e.reason);
    if (msg) {
      reportGameError(String(msg), '', 0);
    }
  });
})();
