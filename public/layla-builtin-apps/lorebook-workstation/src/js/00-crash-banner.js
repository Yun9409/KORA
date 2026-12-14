/* ============================================================
   SECTION 0 — ON-SCREEN CRASH BANNER
   The static HTML/CSS above always paints fine even if the JS
   below throws early -- which is exactly what "it opens but
   won't do anything" looks like from outside. This has to be
   the very first thing that runs so it's listening before
   anything else gets a chance to throw. Self-contained: no
   dependency on anything defined later in the file.
   ============================================================ */
(function(){
  var errors = [];
  var banner = null, listEl = null, countEl = null;
  function ensureBanner(){
    if(banner) return;
    banner = document.createElement('div');
    banner.className = 'crashBanner';
    banner.innerHTML =
      '<div class="cb-head"><span class="cb-title">\u26a0\ufe0f Something went wrong <span id="cbCount"></span></span>'
      + '<button id="cbCopy" type="button">Copy</button>'
      + '<button id="cbClose" type="button">Dismiss</button></div>'
      + '<div id="cbList"></div>'
      + '<div class="cb-note">Screenshot or tap Copy and send this to Dude \u2014 it\u2019s what actually broke, not just \u201cwon\u2019t do anything.\u201d</div>';
    document.body.appendChild(banner);
    listEl = banner.querySelector('#cbList');
    countEl = banner.querySelector('#cbCount');
    banner.querySelector('#cbClose').addEventListener('click', function(){ banner.remove(); banner = null; });
    banner.querySelector('#cbCopy').addEventListener('click', function(){
      var text = errors.join('\n\n---\n\n');
      var btn = banner.querySelector('#cbCopy');
      var done = function(){ if(btn){ btn.textContent = 'Copied'; setTimeout(function(){ if(btn) btn.textContent = 'Copy'; }, 1500); } };
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(text).then(done).catch(function(){ fallbackCopy(text, done); });
      } else {
        fallbackCopy(text, done);
      }
    });
  }
  function fallbackCopy(text, done){
    try{
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      document.execCommand('copy'); document.body.removeChild(ta);
      done();
    }catch(e){ /* nothing more we can do -- the on-screen text is still there to screenshot */ }
  }
  const seen = Object.create(null);
  function addError(label, detail){
    /* The same violation or throw often repeats (once per render, once per
       tap). Stacking identical copies buries anything new, so repeats just
       bump a counter on the existing row. */
    const key = label + '\u0000' + detail;
    if(seen[key]){
      seen[key].count++;
      seen[key].row.textContent = seen[key].base + '\n(seen ' + seen[key].count + ' times)';
      return;
    }
    var line = '[' + new Date().toISOString() + '] ' + label + '\n' + detail;
    errors.push(line);
    ensureBanner();
    countEl.textContent = '(' + errors.length + ')';
    var row = document.createElement('pre');
    row.textContent = line;
    listEl.insertBefore(row, listEl.firstChild); // newest first
    seen[key] = { row: row, base: line, count: 1 };
  }
  window.addEventListener('error', function(e){
    if(!e || !e.message) return; // plain resource-load errors don't reach here (no capture), but guard anyway
    var detail = (e.error && e.error.stack) ? e.error.stack : e.message;
    if(e.filename) detail += '\n  at ' + e.filename + ':' + e.lineno + ':' + e.colno;
    addError(e.message, detail);
  });
  window.addEventListener('unhandledrejection', function(e){
    var r = e.reason;
    var detail = (r && r.stack) ? r.stack : (r && r.message) ? r.message : (typeof r === 'string' ? r : JSON.stringify(r));
    addError('Unhandled promise rejection', detail || 'Unknown rejection');
  });
})();
