/* ============================================================
   SECTION K — NAMED HANDLERS + INLINE-ONCLICK FALLBACK

   Symptom this exists for: on some devices the app renders and
   scrolls perfectly but NO button does anything, with no error
   shown. That is what a Content-Security-Policy without
   'unsafe-inline' looks like -- every onclick="" attribute is
   silently refused, and a CSP refusal does NOT fire window.onerror,
   so the crash banner never sees it.

   Rather than guess at the platform, the app now proves at boot
   whether inline handlers actually run, and if they don't it
   dispatches clicks itself. The dispatcher does NOT use eval or
   new Function (both are blocked by Layla's CSP anyway) -- it
   parses the simple `name(args)` form and looks the target up in
   an explicit registry, so only these known functions can ever be
   invoked.
   ============================================================ */

/* --- named replacements for what used to be inline statements --- */
function toggleOn(ev){ const t = ev && (ev.currentTarget || ev.target); if(t) t.classList.toggle('on'); }
function toggleRecursive(){ snapshotForUndo(); S.book.recursive_scanning = !S.book.recursive_scanning; markDirty(); renderBuild(); }
function sheetBackdrop(ev){ if(ev && ev.target === ev.currentTarget) closeSheet(); }
function clickFileInput(id){ const el = document.getElementById(id); if(el) el.click(); }
function clearAssistant(){ S.assistant.msgs = []; renderAssistant(); }
function resetTestNames(){ S.charName = '{{char}}'; S.userName = '{{user}}'; renderTest(); }
function clearTestChat(){ S.chat.msgs = []; renderTest(); }
function showAllBook(){ S.entryShowAll = true; renderBook(); }
function showAllBuild(){ S.entryShowAll = true; renderBuild(); }
function toggleWholeWord(){ S.lab.wholeWord = !S.lab.wholeWord; labInput(true); }
function toggleLearnCh(i){
  S.openCh[i] = !S.openCh[i];
  const el = document.getElementById('ch-'+i);
  if(el) el.classList.toggle('open');
}
/* --- former inline onchange/oninput statements (they used `this.value`,
       which delegation can't supply, so each takes the event instead) --- */
function evVal(ev){ const t = ev && (ev.currentTarget || ev.target); return t ? t.value : ''; }
function setCharName(ev){ S.charName = evVal(ev) || '{{char}}'; renderTest(); }
function setUserName(ev){ S.userName = evVal(ev) || '{{user}}'; renderTest(); }
function setBookName(ev){ snapshotForUndo(); S.book.name = evVal(ev); markDirty(); }
function setBookDesc(ev){ snapshotForUndo(); S.book.description = evVal(ev); markDirty(); }
function setScanDepth(ev){ snapshotForUndo(); S.book.scan_depth = Math.max(1, +evVal(ev) || 4); markDirty(); }
function setTokenBudget(ev){ snapshotForUndo(); S.book.token_budget = Math.max(50, +evVal(ev) || 500); markDirty(); }
function setEntryFilter(ev, renderFn){
  S.entryFilter = evVal(ev);
  S.entryShowAll = false;
  if(renderFn === 'renderBuild') renderBuild(); else renderBook();
}
function syncProbLabel(ev){
  const el = document.getElementById('inProbV');
  if(el) el.textContent = evVal(ev);
}

(function(){
  /* Every function an onclick="" is allowed to name. Built lazily on
     first use so it doesn't touch consts (Bridge/Activity/Store) before
     they're initialised. */
  let REG = null;
  function registry(){
    if(REG) return REG;
    REG = {
      setTab, closeSheet, sheetBackdrop, toggleOn, clickFileInput,
      newBook, loadSample, saveToLibrary, manualSaveNow, clearEverything,
      exportShare, openImportSheet, doImport, undoLast,
      addEntryInline, delEntry, dupEntry, startEdit, finishEdit, editEntry, toggleEntry,
      toggleRecursive, showAllBook, showAllBuild,
      libLoad, libExport, libDel,
      sendChat, sendAsk, sendAssistant, clearAssistant, clearTestChat, resetTestNames,
      toggleWholeWord, toggleLearnCh, ceRemove,
      handleFilePick, handleAiImportFile, labInput,
      setCharName, setUserName, setBookName, setBookDesc,
      setScanDepth, setTokenBudget, setEntryFilter, syncProbLabel,
      'Bridge.cancel': () => Bridge.cancel(),
      'Activity.toggle': (ev) => Activity.toggle(ev),
    };
    return REG;
  }

  /* Parse `name(a, b)` without eval. Args may be quoted strings,
     numbers, true/false/null, or the bare word `event`. Anything
     else is refused rather than guessed at. */
  function parseCall(src){
    const m = /^\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)\s*\((.*)\)\s*;?\s*$/.exec(src || '');
    if(!m) return null;
    const name = m[1];
    const rawArgs = m[2].trim();
    if(!rawArgs) return { name, args: [] };
    const args = [];
    for(const piece of splitArgs(rawArgs)){
      const t = piece.trim();
      if(t === 'event') { args.push('__EVENT__'); continue; }
      if(t === 'true'){ args.push(true); continue; }
      if(t === 'false'){ args.push(false); continue; }
      if(t === 'null'){ args.push(null); continue; }
      if(/^-?\d+(\.\d+)?$/.test(t)){ args.push(Number(t)); continue; }
      const q = /^'([^']*)'$/.exec(t) || /^"([^"]*)"$/.exec(t);
      if(q){ args.push(q[1]); continue; }
      return null; // unrecognised argument shape -- refuse rather than guess
    }
    return { name, args };
  }

  function splitArgs(s){
    const out = []; let depth = 0, cur = '', quote = null;
    for(let i = 0; i < s.length; i++){
      const c = s[i];
      if(quote){ cur += c; if(c === quote) quote = null; continue; }
      if(c === "'" || c === '"'){ quote = c; cur += c; continue; }
      if(c === '(' || c === '[') depth++;
      if(c === ')' || c === ']') depth--;
      if(c === ',' && depth === 0){ out.push(cur); cur = ''; continue; }
      cur += c;
    }
    if(cur.trim()) out.push(cur);
    return out;
  }

  function dispatch(ev, attr, walkUp){
    let el = ev.target;
    while(el && el !== document.body){
      const src = el.getAttribute && el.getAttribute(attr);
      if(src){
        const call = parseCall(src);
        if(call){
          const fn = registry()[call.name];
          if(typeof fn === 'function'){
            const args = call.args.map(a => a === '__EVENT__' ? ev : a);
            /* currentTarget is null on a delegated listener, so hand the
               handler an event whose currentTarget is the element that
               actually carried the onclick -- toggleOn/sheetBackdrop rely on it. */
            const proxy = new Proxy(ev, {
              get(t, k){
                if(k === 'currentTarget') return el;
                const v = t[k];
                return typeof v === 'function' ? v.bind(t) : v;
              }
            });
            const finalArgs = call.args.map(a => a === '__EVENT__' ? proxy : a);
            try{ fn.apply(null, finalArgs.length ? finalArgs : args); }
            catch(e){ console.error('click dispatch failed for', src, e); }
            return;
          }
        }
        console.warn('no delegated handler for ' + attr + ':', src);
        return;
      }
      if(!walkUp) return;
      el = el.parentElement;
    }
  }

  /* Prove whether inline handlers run at all, then wire the fallback
     only if they don't. */
  function inlineHandlersWork(){
    try{
      const probe = document.createElement('button');
      probe.setAttribute('onclick', 'window.__inlineProbe = true;');
      probe.style.display = 'none';
      document.body.appendChild(probe);
      probe.click();
      const ok = window.__inlineProbe === true;
      probe.remove();
      delete window.__inlineProbe;
      return ok;
    }catch(e){ return false; }
  }

  let fallbackActive = false;
  if(!inlineHandlersWork()){
    fallbackActive = true;
    document.addEventListener('click', (e)=>dispatch(e, 'onclick', true), false);
    /* change/input fire on the field itself, so there's no ancestor to walk
       -- and walking would risk firing an unrelated parent's handler. */
    document.addEventListener('change', (e)=>dispatch(e, 'onchange', false), true);
    document.addEventListener('input', (e)=>dispatch(e, 'oninput', false), true);
    console.warn('Inline handler attributes are blocked on this device (likely CSP) — using delegated dispatch instead.');
  }

  /* Report CSP refusals into the crash banner so a silent policy block is
     never invisible again -- but NOT the script-src-attr ones we already
     know about and have already worked around. On a locked-down build
     (e.g. the Play Store release) those fire constantly: once from our own
     probe at boot, then again on every tap of any element that still
     carries an onclick attribute. They are expected and fully handled by
     the delegated dispatcher above, so surfacing them would just alarm the
     user about something that is working. Anything else -- a blocked
     connect-src, img-src, whatever -- still gets reported. */
  document.addEventListener('securitypolicyviolation', function(e){
    const directive = e.violatedDirective || '';
    if(fallbackActive && (directive === 'script-src-attr' || directive === 'script-src-elem' || directive === 'script-src')) return;
    window.dispatchEvent(new ErrorEvent('error', {
      message: 'CSP blocked ' + (directive || 'a directive') + ' — ' + (e.blockedURI || 'inline'),
      error: new Error('CSP: ' + directive + ' / ' + (e.blockedURI || 'inline'))
    }));
  });
})();
