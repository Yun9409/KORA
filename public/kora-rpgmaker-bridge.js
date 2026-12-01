/**
 * Kora Studio — RPG Maker MV / MZ Runtime Bridge
 * Automatically injected into MV/MZ index.html served via Kora Studio.
 *
 * Capabilities:
 * - Per-game save isolation on shared https://localhost origin (MV localStorage & MZ localforage)
 * - Virtual Gamepad input bridge (Input._currentState + synthetic KeyboardEvent)
 * - WebAudio auto-unlock on mobile touch + master mute control
 * - Speed multiplier (1x / 1.5x / 2x) without breaking timers or animations
 * - Responsive mobile/tablet viewport scaling with accurate touch coordinate mapping
 * - Optional non-blocking real-time AI dialogue & choice translator bridge
 * - Save export/import backup & crash/error reporting to parent Kora UI
 */
(function () {
  if (window.__KORA_RPGMAKER_BRIDGE_LOADED__) return;
  window.__KORA_RPGMAKER_BRIDGE_LOADED__ = true;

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

  var SAVE_PREFIX = 'kora_rm_' + GAME_ID + ':';
  var state = {
    muted: false,
    prevVolume: 1,
    speed: 1,
    fitMode: 'contain',
    translateEnabled: false,
    translateTargetLang: '한국어',
    engine: 'unknown',
    readyPosted: false,
    pressedInputs: Object.create(null),
    translationCache: Object.create(null),
    lastTranslatedText: '',
    reqSeq: 1,
  };

  function postParent(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(
          Object.assign({ __koraRpgBridge: true, gameId: GAME_ID }, payload),
          '*'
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
    var objectFit = state.fitMode === 'fill' ? 'fill' : 'contain';
    styleEl.textContent =
      'html, body {' +
      '  margin: 0 !important; padding: 0 !important;' +
      '  width: 100% !important; height: 100% !important;' +
      '  overflow: hidden !important; background: #000 !important;' +
      '  user-select: none !important; -webkit-user-select: none !important;' +
      '  -webkit-touch-callout: none !important;' +
      '  touch-action: manipulation !important;' +
      '}' +
      '#GameCanvas, #gameCanvas, canvas {' +
      '  object-fit: ' + objectFit + ' !important;' +
      '  touch-action: none !important;' +
      '}';
  }
  applyViewportStyle();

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
        } catch (_) {
          // ignore
        }
      }
    } catch (_) {
      // ignore
    }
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
          if (typeof gain.setValueAtTime === 'function') {
            gain.setValueAtTime(0, now);
          } else {
            gain.value = 0;
          }
        } else {
          var v = window.WebAudio._masterVolume != null ? window.WebAudio._masterVolume : 1;
          if (typeof gain.setValueAtTime === 'function') {
            gain.setValueAtTime(v, now);
          } else {
            gain.value = v;
          }
        }
      } else if (window.AudioManager && typeof window.AudioManager.masterVolume !== 'undefined') {
        if (state.muted) {
          if (window.AudioManager.masterVolume > 0) {
            state.prevVolume = window.AudioManager.masterVolume;
          }
          window.AudioManager.masterVolume = 0;
        } else {
          window.AudioManager.masterVolume = state.prevVolume || 1;
        }
      }
      var mediaEls = document.querySelectorAll('audio, video');
      for (var i = 0; i < mediaEls.length; i++) {
        mediaEls[i].muted = state.muted;
      }
    } catch (_) {
      // ignore
    }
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
      // Legacy MV rpg_core.js reads event.keyCode directly
      try {
        Object.defineProperty(ev, 'keyCode', { get: function () { return keyCode || 0; } });
        Object.defineProperty(ev, 'which', { get: function () { return keyCode || 0; } });
      } catch (_) {
        // ignore if non-configurable
      }
      document.dispatchEvent(ev);
      window.dispatchEvent(ev);
    } catch (_) {
      // ignore
    }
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

  // 5. RPG Maker MV / MZ Engine Hooks (installed as soon as StorageManager / SceneManager / Window_Message exist)
  var storageHooked = false;
  var speedHooked = false;
  var messageHooked = false;
  var audioHooked = false;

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
    // Detect MV vs MZ
    if (state.engine === 'unknown' && window.Utils) {
      if (window.Utils.RPGMAKER_NAME === 'MZ') {
        state.engine = 'MZ';
      } else if (window.Utils.RPGMAKER_NAME === 'MV') {
        state.engine = 'MV';
      }
    }

    // 5A. Per-game Save Isolation Hook (MV & MZ)
    if (!storageHooked && window.StorageManager) {
      storageHooked = true;
      // RPG Maker MV: StorageManager.webStorageKey(savefileId)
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
      // RPG Maker MZ: StorageManager.makeSaveKey(saveName) / foragedKey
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
      // Also guard StorageManager.isLocalMode -> always web mode inside WebView/Browser
      if (typeof window.StorageManager.isLocalMode === 'function') {
        window.StorageManager.isLocalMode = function () {
          return false;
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
        if (state.muted) {
          return origSetMasterVol(0);
        }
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
          } catch (_) {
            // never disrupt RPG Maker dialogue rendering
          }
          return origStartMessage.apply(this, arguments);
        };
      }
    }

    // Post ready event once Graphics & SceneManager are alive
    if (!state.readyPosted && window.SceneManager && window.Graphics) {
      state.readyPosted = true;
      postParent({
        type: 'kora-rpg-ready',
        engine: state.engine,
        title: document.title || '',
      });
      if (state.muted) applyMuteState();
    }
  }

  var hookInterval = window.setInterval(function () {
    tryInstallEngineHooks();
    if (storageHooked && speedHooked && messageHooked && state.readyPosted) {
      window.clearInterval(hookInterval);
    }
  }, 150);

  // Stop polling after 30s even if a custom/non-standard build doesn't expose all classes
  window.setTimeout(function () {
    window.clearInterval(hookInterval);
  }, 30000);

  // 6. Save Backup / Restore Helpers (localStorage + MZ localforage)
  async function exportGameSaves() {
    var lsEntries = {};
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf(SAVE_PREFIX) === 0) {
          lsEntries[k] = window.localStorage.getItem(k);
        }
      }
    } catch (_) {
      // ignore
    }

    var lfEntries = {};
    try {
      if (window.localforage && typeof window.localforage.keys === 'function') {
        var keys = await window.localforage.keys();
        for (var j = 0; j < keys.length; j++) {
          var fk = keys[j];
          if (typeof fk === 'string' && fk.indexOf(SAVE_PREFIX) === 0) {
            lfEntries[fk] = await window.localforage.getItem(fk);
          }
        }
      }
    } catch (_) {
      // ignore
    }

    return {
      gameId: GAME_ID,
      engine: state.engine,
      exportedAt: new Date().toISOString(),
      localStorage: lsEntries,
      localforage: lfEntries,
    };
  }

  async function importGameSaves(bundle) {
    var count = 0;
    if (bundle && bundle.localStorage && typeof bundle.localStorage === 'object') {
      var lsKeys = Object.keys(bundle.localStorage);
      for (var i = 0; i < lsKeys.length; i++) {
        var k = lsKeys[i];
        var val = bundle.localStorage[k];
        if (typeof val === 'string') {
          var normalizedKey = k.indexOf('kora_rm_') === 0
            ? SAVE_PREFIX + k.slice(k.indexOf(':') + 1)
            : SAVE_PREFIX + k;
          window.localStorage.setItem(normalizedKey, val);
          count++;
        }
      }
    }
    if (bundle && bundle.localforage && typeof bundle.localforage === 'object' && window.localforage) {
      var lfKeys = Object.keys(bundle.localforage);
      for (var j = 0; j < lfKeys.length; j++) {
        var fk = lfKeys[j];
        var fval = bundle.localforage[fk];
        var normFk = fk.indexOf('kora_rm_') === 0
          ? SAVE_PREFIX + fk.slice(fk.indexOf(':') + 1)
          : SAVE_PREFIX + fk;
        await window.localforage.setItem(normFk, fval);
        count++;
      }
    }
    return count;
  }

  // 7. Parent <-> Game Message Channel
  window.addEventListener('message', function (ev) {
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
      try {
        window.dispatchEvent(new Event('resize'));
      } catch (_) {
        // ignore
      }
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
    } else if (data.type === 'kora-rpg-export-saves') {
      exportGameSaves()
        .then(function (bundle) {
          postParent({
            type: 'kora-rpg-export-saves-res',
            reqId: data.reqId,
            ok: true,
            bundle: bundle,
          });
        })
        .catch(function (err) {
          postParent({
            type: 'kora-rpg-export-saves-res',
            reqId: data.reqId,
            ok: false,
            error: String(err && err.message ? err.message : err),
          });
        });
    } else if (data.type === 'kora-rpg-import-saves') {
      importGameSaves(data.bundle)
        .then(function (count) {
          postParent({
            type: 'kora-rpg-import-saves-res',
            reqId: data.reqId,
            ok: true,
            count: count,
          });
        })
        .catch(function (err) {
          postParent({
            type: 'kora-rpg-import-saves-res',
            reqId: data.reqId,
            ok: false,
            error: String(err && err.message ? err.message : err),
          });
        });
    }
  });

  // 8. Error reporting to parent Kora UI so issues never die silently
  window.addEventListener('error', function (e) {
    if (!e) return;
    var msg = e.message || (e.error && e.error.message) || '';
    if (msg) {
      postParent({
        type: 'kora-rpg-error',
        message: String(msg),
        filename: e.filename || '',
      });
    }
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (!e || !e.reason) return;
    var msg = e.reason.message || String(e.reason);
    if (msg) {
      postParent({
        type: 'kora-rpg-error',
        message: String(msg),
      });
    }
  });
})();
