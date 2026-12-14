/* ============================================================
   SECTION J — BOOT
   ============================================================ */
(async function boot(){
  document.getElementById('verTag').textContent = 'v'+APP_VERSION;
  document.getElementById('bridgeDot').textContent = Bridge.inLayla()? '🟢 Layla' : '🟡 preview';
  Activity.set(Bridge.inLayla()? 'idle' : 'off');
  /* Loading saved state must never be able to stop the app from starting.
     Store.load() already swallows its own errors, but this boot function is
     the last line of defence: if ANYTHING here throws or the host stalls,
     the app still renders (empty, but fully usable) instead of leaving a
     blank screen with a working header and dead panels. */
  try{
    await Store.load();
    /* Whatever book was open last time is what should be open now. It's
       found by name in the Library (autosave already keeps it in there),
       so restoring it needs no separate copy of the data. */
    const lastName = Store.get('activeBookName', null);
    if(lastName){
      const match = libList().find(b=>b.name===lastName);
      if(match){
        try{ const nb=normalizeBook(match); delete nb.__macroFixes; S.book=nb; S.dirty=false; }catch(e){ S.book=null; }
      }
    }
  }catch(e){
    S.book = null;
    console.warn('Boot: could not restore saved state —', e && e.message);
  }
  render('book');
})();
