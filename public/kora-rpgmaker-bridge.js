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
  var DECLARED_ENGINE = window.__KORA_GAME_ENGINE__ ? String(window.__KORA_GAME_ENGINE__) : 'unknown';

  // 0B. Per-game localStorage isolation for TyranoScript / HTML5 games (before game scripts run)
  (function installGenericStorageIsolation() {
    if (DECLARED_ENGINE !== 'TYRANO' && DECLARED_ENGINE !== 'HTML5') return;
    try {
      var ls = window.localStorage;
      if (!ls) return;
      var origGet = Storage.prototype.getItem;
      var origSet = Storage.prototype.setItem;
      var origRemove = Storage.prototype.removeItem;
      var origKey = Storage.prototype.key;

      Storage.prototype.getItem = function (k) {
        if (this === ls && typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0) {
          return origGet.call(this, SAVE_PREFIX + k);
        }
        return origGet.call(this, k);
      };
      Storage.prototype.setItem = function (k, v) {
        if (this === ls && typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0) {
          return origSet.call(this, SAVE_PREFIX + k, v);
        }
        return origSet.call(this, k, v);
      };
      Storage.prototype.removeItem = function (k) {
        if (this === ls && typeof k === 'string' && k.indexOf(SAVE_PREFIX) !== 0 && k.indexOf('kora_rm_') !== 0) {
          return origRemove.call(this, SAVE_PREFIX + k);
        }
        return origRemove.call(this, k);
      };
      Storage.prototype.key = function (idx) {
        return origKey.call(this, idx);
      };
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
          '}'
        : '');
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
      window.dispatchEvent(ev);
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

  // 5. RPG Maker MV / MZ Engine Hooks (Save Isolation, Speed, Audio, Live AI Translation, Cheats)
  var storageHooked = false;
  var speedHooked = false;
  var messageHooked = false;
  var audioHooked = false;
  var cheatHooked = false;
  var tyranoObserverHooked = false;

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

    // 5A. Per-game Save Isolation Hook (MV & MZ)
    if (!storageHooked && window.StorageManager) {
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
      (DECLARED_ENGINE === 'HTML5' && document.readyState === 'complete');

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

  var hookInterval = window.setInterval(function () {
    tryInstallEngineHooks();
    if (
      state.readyPosted &&
      ((storageHooked && speedHooked && messageHooked && cheatHooked) ||
        tyranoObserverHooked ||
        DECLARED_ENGINE === 'HTML5')
    ) {
      window.clearInterval(hookInterval);
    }
  }, 50);

  document.addEventListener('DOMContentLoaded', tryInstallEngineHooks);
  window.addEventListener('load', tryInstallEngineHooks);

  window.setTimeout(function () {
    window.clearInterval(hookInterval);
  }, 30000);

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
    var lsEntries = {};
    try {
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf(SAVE_PREFIX) === 0) {
          lsEntries[k] = window.localStorage.getItem(k);
        }
      }
    } catch (_) {}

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

  // 9. Parent <-> Game Message Channel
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

  // 10. Error reporting to parent Kora UI (captures BOTH script load failures & runtime errors)
  var reportedErrorCount = 0;
  function reportGameError(message, filename, lineno) {
    if (!message) return;
    reportedErrorCount++;
    postParent({
      type: 'kora-rpg-error',
      message: String(message),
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
        if (tag === 'SCRIPT') {
          var src = target.getAttribute('src') || target.src || '(unknown script)';
          reportGameError('스크립트 로드 실패: ' + src, src, 0);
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
