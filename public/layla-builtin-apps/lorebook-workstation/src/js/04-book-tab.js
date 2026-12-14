/* ============================================================
   SECTION D — 📖 BOOK TAB (overview + plain-English analyzer)
   ============================================================ */
function posLabel(p){
  return ({0:'top of the prompt (before character info)',1:'after character info',
    2:"author's-note area (top)",3:"author's-note area (bottom)",4:'at a set depth in recent chat'})[p] || ('custom slot '+p);
}
function logicLabel(l){
  return ({0:'AND ANY — at least ONE of these must also appear',
    3:'AND ALL — EVERY one of these must also appear',
    2:'NOT ANY — fires only if NONE of these appear',
    1:'NOT ALL — blocked only if ALL of these appear'})[l]||'custom logic '+l;
}
function englishFor(e){
  if(!e.enabled) return 'Switched <b>off</b> — never fires, just stored.';
  if(e.constant) return 'Always on — injected into <b>every</b> reply, no trigger words needed.';
  if(!e.keys.length) return 'Has no trigger words yet, so it can never fire.';
  let s=`Fires when recent chat mentions <b>${esc(e.keys.slice(0,4).join('</b>, <b>'))}</b>${e.keys.length>4? ' (+'+(e.keys.length-4)+' more)':''}`;
  if(e.selective && e.secondary.length) s+= `, <i>filtered</i>: ${logicLabel(e.logic).split(' — ')[1]} (${esc(e.secondary.slice(0,3).join(', '))}${e.secondary.length>3?'…':''})`;
  if(e.probability<100) s+=` — and even then only a <b>${e.probability}%</b> chance`;
  s+=`. Injects ~<b>${estTok(e.content)}</b> tokens.`;
  return s;
}
function entryCard(e, i, fireInfo){
  const fired = fireInfo && fireInfo.fired.some(f=>f.e.id===e.id);
  const open = !!S.openEntries[e.id];
  return `<div class="entry${fired?' fired':''}${!e.enabled?' disabled':''}${open?' open':''}" id="en-${e.id}">
    <div class="e-head" onclick="toggleEntry('${e.id}')">
      <span class="e-arrow">▶</span>
      <span class="e-name">${esc(e.name)||'(unnamed)'}</span>
      ${e.constant?'<span class="badge always">ALWAYS</span>':''}
      ${!e.enabled?'<span class="badge off">OFF</span>':''}
      ${e.selective&&e.secondary.length?'<span class="badge filter">FILTER</span>':''}
      ${e.probability<100?`<span class="badge pct">${e.probability}%</span>`:''}
      ${e.caseSensitive?'<span class="badge case">Aa</span>':''}
      ${fired?'<span class="badge fire">FIRED</span>':''}
    </div>
    <div class="e-eng">${englishFor(e)}</div>
    ${e.keys.length?`<div class="chips">${e.keys.map(k=>`<span class="chip">${esc(k)}</span>`).join('')}</div>`:''}
    ${e.selective&&e.secondary.length?`<div class="chips">${e.secondary.map(k=>`<span class="chip sec">${esc(k)}</span>`).join('')}</div>`:''}
    <div class="e-body">
      <div class="eyebrow m">What gets injected</div>
      <div class="e-content">${esc(applyMacros(e.content))||'<i>(empty)</i>'}</div>
      <div class="e-meta">order ${e.order} (higher = survives budget cuts first) · position: ${posLabel(e.position)} · ${e.caseSensitive?'case-sensitive':'case doesn\'t matter'} · ${e.excludeRecursion?'won\'t trigger other entries':'can trigger other entries (if recursion on)'}</div>
      <div class="e-actions">
        <button class="btn sm ghost" onclick="editEntry('${e.id}')">✏️ Edit</button>
        <button class="btn sm ghost" onclick="dupEntry('${e.id}')">⧉ Duplicate</button>
        <button class="btn sm red" onclick="delEntry('${e.id}')">🗑 Delete</button>
      </div>
    </div>
  </div>`;
}
function toggleEntry(id){ S.openEntries[id]=!S.openEntries[id]; const el=document.getElementById('en-'+id); if(el) el.classList.toggle('open'); }

function bookStats(b){
  const on=b.entries.filter(e=>e.enabled);
  const always=on.filter(e=>e.constant).length;
  const filt=on.filter(e=>e.selective&&e.secondary.length).length;
  const totTok=on.reduce((a,e)=>a+estTok(e.content),0);
  const alwaysTok=on.filter(e=>e.constant).reduce((a,e)=>a+estTok(e.content),0);
  return {on:on.length, always, filt, totTok, alwaysTok};
}
/* ---------- search + render cap for big books ----------
   Shared by Book and Builder — some real lore books run into the
   hundreds of entries (SCP, Genshin, Elder Scrolls all do), and
   rendering every single one as a full DOM card at once is the kind
   of thing that's fine at 30 entries and genuinely sluggish at 400.
   Searching narrows what's rendered instead of just hiding it with
   CSS, and an unfiltered huge book renders a capped first batch with
   a "show all" escape hatch. The entry currently open for editing is
   always kept visible even if search would otherwise exclude it. */
const ENTRY_RENDER_CAP = 60;
function visibleEntries(all){
  const q=(S.entryFilter||'').trim().toLowerCase();
  const filtered = q ? all.filter(e =>
    e.name.toLowerCase().includes(q) ||
    e.keys.some(k=>k.toLowerCase().includes(q)) ||
    e.content.toLowerCase().includes(q)
  ) : all;
  const wasCapped = !q && !S.entryShowAll && filtered.length > ENTRY_RENDER_CAP;
  let visible = wasCapped ? filtered.slice(0, ENTRY_RENDER_CAP) : filtered;
  if(S.editingId){
    const editing = all.find(e=>e.id===S.editingId);
    if(editing && !visible.some(e=>e.id===editing.id)) visible = [editing, ...visible];
  }
  return { list:visible, total:all.length, matched:filtered.length, wasCapped };
}
function entryFilterBar(renderFn){
  return `<div class="fld" style="margin-top:0"><input type="text" placeholder="Search entries by name, trigger word, or content…" value="${esc(S.entryFilter)}" oninput="setEntryFilter(event,'${renderFn}')"></div>`;
}
function renderBook(){
  const p=document.getElementById('p-book');
  if(!S.book){
    p.innerHTML=`
    <div class="card glow">
      <div class="eyebrow">Welcome to Lorebook Workstation</div>
      <div class="lead">A lore book is a <b style="color:var(--text)">.json of trigger words + facts</b>. When a trigger word shows up in recent chat, its fact gets quietly injected so the AI knows your world. This app lets you <b style="color:var(--text)">read them in plain English, test what fires, build your own, and export</b>.</div>
      <button class="btn" onclick="openImportSheet()">📥 Import a lore book</button>
      <div class="btnrow">
        <button class="btn ghost" onclick="newBook()">✨ Start a new book</button>
        <button class="btn ghost" onclick="setTab('lib')">💾 Library</button>
      </div>
      <div class="hint">First time with lore books? The 🎓 Learn tab explains everything, field by field. Or load a sample below and just poke it.</div>
    </div>
    <div class="card">
      <div class="eyebrow v">Sample books to explore</div>
      ${SAMPLES.map((s,i)=>`<div class="entry"><div class="e-head" onclick="loadSample(${i})"><span class="e-name">${esc(s.name)}</span><span class="badge pct">${s.entries.length} entries</span></div><div class="e-eng">${esc(s.description)}</div></div>`).join('')}
    </div>
    <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
    return;
  }
  const b=S.book, st=bookStats(b);
  p.innerHTML=`
  <div class="card glow">
    <div class="eyebrow">Active lore book</div>
    <div style="font-size:18px;font-weight:900">${esc(b.name)}</div>
    ${b.description?`<div class="lead" style="margin-top:3px">${esc(b.description)}</div>`:''}
    <div class="tiles">
      <div class="tile"><div class="t-n">${st.on}<span style="font-size:12px;color:var(--faint)">/${b.entries.length}</span></div><div class="t-l">entries active</div></div>
      <div class="tile"><div class="t-n">${b.scan_depth}</div><div class="t-l">scan depth</div><div class="t-e">looks at the last ${b.scan_depth} message${b.scan_depth>1?'s':''} for trigger words</div></div>
      <div class="tile"><div class="t-n">${b.token_budget}</div><div class="t-l">token budget</div><div class="t-e">max ~${b.token_budget} tokens of lore injected per reply${st.alwaysTok?` (${st.alwaysTok} already eaten by always-on entries)`:''}</div></div>
      <div class="tile"><div class="t-n">${b.recursive_scanning?'ON':'OFF'}</div><div class="t-l">recursion</div><div class="t-e">${b.recursive_scanning?'injected lore can trigger MORE entries (chain reactions)':'only the chat itself triggers entries'}</div></div>
    </div>
    ${st.always?`<div class="callout gold"><b>${st.always} always-on</b> ${st.always>1?'entries':'entry'} inject on every single reply — they eat budget before anything else.</div>`:''}
    <div class="btnrow">
      <button class="btn sm mint" onclick="setTab('test')">🧪 Test it</button>
      <button class="btn sm violet" onclick="setTab('build')">🛠️ Edit it</button>
      <button class="btn sm ghost" onclick="exportShare()">📤 Export</button>
    </div>
    <button class="btn sm ghost" onclick="saveToLibrary()">💾 Save to Library${S.dirty?' (unsaved changes)':''}</button>
  </div>
  <div class="card">
    <div class="eyebrow v">AI plain-English review</div>
    <div class="hint" style="margin-top:0">Ask your loaded Layla model to read the whole book and explain what world it builds, what it does well, and what's missing.</div>
    ${S.aiSummary?`<div class="e-content" style="max-height:none;margin-top:9px">${esc(S.aiSummary)}</div>`:''}
    <button class="btn sm violet" onclick="aiSummarize()" ${(!Bridge.inLayla()||S.aiSumBusy)?'disabled':''}>${S.aiSumBusy?'🔮 Reading… ':'🔮 '+(S.aiSummary?'Re-analyze':'Analyze with AI')}</button>
    ${!Bridge.inLayla()?'<div class="hint">Needs to run inside Layla.</div>':''}
  </div>
  <div class="card">
    <div class="eyebrow m">Every entry, in English</div>
    <div class="hint" style="margin-top:0">Tap an entry to see exactly what text it injects + its fine print.</div>
    ${b.entries.length > 8 ? entryFilterBar('renderBook') : ''}
    ${(()=>{ const vis=visibleEntries(b.entries);
      let out = S.entryFilter? `<div class="hint" style="margin-top:0">${vis.matched} of ${vis.total} match "${esc(S.entryFilter)}"</div>` : '';
      out += vis.list.map((e,i)=>entryCard(e,i,null)).join('');
      if(vis.wasCapped) out += `<div class="hint">Showing the first ${ENTRY_RENDER_CAP} of ${vis.total} entries.</div><button class="btn sm ghost" onclick="showAllBook()">Show all ${vis.total} entries</button>`;
      return out;
    })()}
    <button class="btn ghost" onclick="addEntryInline()">＋ Add entry</button>
  </div>
  <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
}
/* ---------- central sync point ----------
   Every place a book gets loaded (Library, Import, Samples, New) routes
   through here so Book/Test/Builder/Learn are ALWAYS showing the same
   book — no stale chat, no stale trigger-lab results, no stale AI review
   left over from whatever was loaded before. */
function syncBook(book, opts){
  opts=opts||{};
  if(S.chat.busy) Bridge.cancel();
  if(S.ask.busy) Bridge.cancel();
  if(S.assistant.busy) Bridge.cancel();
  closeSheet();
  const macroFixes = book.__macroFixes||0;
  if('__macroFixes' in book) delete book.__macroFixes;
  S.book=book;
  S.dirty=!!opts.dirty;
  S.editingId=null;
  S.aiSummary=null; S.aiSumBusy=false;
  S.chat={msgs:[],busy:false,elapsed:0};
  S.lab={text:'',wholeWord:S.lab.wholeWord,result:null};
  S.openEntries={};
  S.charName='{{char}}'; S.userName='{{user}}';
  S.undoStack=[]; S.entryFilter=''; S.entryShowAll=false;
  if(S.dirty) persistBookToLibrary(); else Store.set('activeBookName', book.name);
  paintChip();
  let msg=(opts.msg||('Loaded "'+book.name+'"'))+' — synced across Book, Test, Builder & Chat';
  if(macroFixes) msg += ` (standardized ${macroFixes} macro${macroFixes>1?'s':''} to {{char}}/{{user}})`;
  toast(msg);
  setTab(opts.tab||'book');
}
function loadSample(i){
  const s=SAMPLES[i];
  const b=normalizeBook(exportBook(JSON.parse(JSON.stringify(s))));
  b.entries=JSON.parse(JSON.stringify(s.entries)).map(e=>Object.assign(mkEntry({}),e));
  b.name=s.name; b.description=s.description;
  syncBook(b, {dirty:false, msg:'Loaded "'+s.name+'"'});
}
function newBook(){
  syncBook({ name:'My New World', description:'', scan_depth:4, token_budget:600, recursive_scanning:false, entries:[] },
    {dirty:true, msg:'Fresh book created', tab:'build'});
}

/* ---------- import sheet ---------- */
function openImportSheet(){
  openSheet(`
    <h3>📥 Import a lore book</h3>
    <div class="hint" style="margin-top:2px">Pick a .json (or .txt) lore book file from your device — Files, Downloads, Drive, wherever it's saved. Works with the standard World Info format (Chub / SillyTavern / Layla).</div>
    <input type="file" id="impFile" accept=".json,application/json,.txt,text/plain" style="display:none" onchange="handleFilePick(event)">
    <button class="btn" onclick="clickFileInput('impFile')">📁 Choose a file</button>
    <div id="impFileName" class="hint"></div>
    <div class="hint" style="margin-top:16px;padding-top:12px;border-top:1px dashed var(--line)">Can't get a file picker to open? Paste the JSON text instead:</div>
    <div class="fld"><textarea id="impTxt" class="mono" style="min-height:110px" placeholder='{"name":"...","entries":{...}}'></textarea></div>
    <button class="btn ghost" onclick="doImport()">Load pasted text</button>
    <button class="btn ghost" onclick="closeSheet()">Cancel</button>`);
}
function handleFilePick(ev){
  const file = ev.target.files && ev.target.files[0];
  if(!file) return;
  const nameEl=document.getElementById('impFileName');
  if(nameEl) nameEl.textContent='Reading '+file.name+'…';
  const reader = new FileReader();
  reader.onload = function(){
    try{
      const b=normalizeBook(JSON.parse(reader.result));
      syncBook(b, {dirty:true, msg:'Imported "'+b.name+'" — '+b.entries.length+' entries'});
    }catch(e){ toast('Couldn\'t read '+file.name+': '+e.message); if(nameEl) nameEl.textContent=''; }
  };
  reader.onerror = function(){ toast('Couldn\'t read that file'); if(nameEl) nameEl.textContent=''; };
  reader.readAsText(file);
  ev.target.value=''; // allow picking the same file again later
}
function doImport(){
  const t=document.getElementById('impTxt').value.trim();
  if(!t){ toast('Choose a file above, or paste JSON text'); return; }
  try{
    const b=normalizeBook(JSON.parse(t));
    syncBook(b, {dirty:true, msg:'Imported "'+b.name+'" — '+b.entries.length+' entries'});
  }catch(e){ toast('Couldn\'t read that: '+e.message); }
}
function openSheet(html){ document.getElementById('sheet').innerHTML='<div class="sh-bar"></div>'+html; document.getElementById('sheetWrap').classList.add('open'); }
function closeSheet(){ document.getElementById('sheetWrap').classList.remove('open'); }

/* AI summarize the whole book */
async function aiSummarize(){
  if(!S.book || !Bridge.inLayla()) return;
  S.aiSumBusy=true; renderBook(); Activity.set('busy','Reading your lore book and writing a plain-English review.');
  const b=S.book;
  const digest = b.entries.slice(0,60).map(e=>`- ${e.name}${e.constant?' [always on]':''}: triggers(${e.keys.join('|')||'none'}) -> ${e.content.slice(0,180)}`).join('\n');
  try{
    const reply=await Bridge.chat([
      {role:'system', content:'You review lore books (World Info files) for AI roleplay. Be concise, warm, plain-English. No markdown headers.'},
      {role:'user', content:`Review this lore book in under 180 words: 1) what world/vibe it builds, 2) two things it does well, 3) two concrete improvements.\n\nName: ${b.name}\nSettings: scan_depth ${b.scan_depth}, budget ${b.token_budget}, recursion ${b.recursive_scanning?'on':'off'}\nEntries:\n${digest}`}
    ], acc=>{ S.aiSummary=acc; if(S.tab==='book'){ const el=document.querySelector('#p-book .e-content'); if(el) el.textContent=acc; } });
    S.aiSummary=reply||S.aiSummary;
    Activity.set('idle');
  }catch(e){ Activity.set('error', e.message); toast('AI error: '+e.message); }
  S.aiSumBusy=false; if(S.tab==='book') renderBook();
}
