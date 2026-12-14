/* ============================================================
   SECTION G — 💾 LIBRARY TAB
   ============================================================ */
function libList(){ return Store.get('books', []); }
function renderLib(){
  const p=document.getElementById('p-lib');
  const books=libList();
  p.innerHTML=`
  <div class="card glow">
    <div class="eyebrow">Import</div>
    <div class="lead" style="margin-top:0">Bring in a lore book .json from anywhere — the moment it loads, it becomes the <b style="color:var(--text)">one active book</b> everywhere in the app: 📖 Book's plain-English breakdown, 🧪 Test's Trigger Lab and live chat, and 🛠️ Builder all switch to it instantly.</div>
    <button class="btn" onclick="openImportSheet()">📥 Import a lore book (.json)</button>
    <div class="hint">Opens your device's file picker — grab a .json from Files, Downloads, Drive, wherever. Works with the standard World Info format — Chub, SillyTavern, and Layla all read/write the same shape.</div>
  </div>
  <div class="card glow">
    <div class="eyebrow v">✨ Turn any file into a lore book</div>
    <div class="lead" style="margin-top:0">Pick a file and the AI reads it and builds trigger-ready entries automatically — characters, places, factions, whatever's actually in there. Works well on a story draft, worldbuilding notes, a wiki dump, or a character sheet. Pick a file that's already a proper lore book .json and it skips the AI entirely and just loads it directly.</div>
    <input type="file" id="aiImportFile" accept=".txt,.md,.json,text/plain,text/markdown,application/json" style="display:none" onchange="handleAiImportFile(event)">
    <button class="btn violet" onclick="clickFileInput('aiImportFile')" ${(!Bridge.inLayla()||S.aiImportBusy)?'disabled':''}>${S.aiImportBusy?'🪄 Reading & building…':'📁 Choose a file'}</button>
    <div id="aiImportFileName" class="hint"></div>
    ${!Bridge.inLayla()?'<div class="hint">Needs to run inside Layla for the AI step — a plain lore book .json still loads fine without it.</div>':''}
    <div class="hint">PDFs and Word docs won't extract cleanly here — there's no document parser built in. Plain text (.txt) or Markdown (.md) works best.</div>
  </div>
  <div class="card">
    <div class="eyebrow m">Saved on this device</div>
    <div class="hint" style="margin-top:0">Tap a saved book to load & sync it everywhere.</div>
    ${books.length? books.map((b,i)=>`<div class="entry">
      <div class="e-head"><span class="e-name">${esc(b.name)}</span><span class="badge pct">${Object.keys(b.entries||{}).length} entries</span></div>
      ${b.description?`<div class="e-eng">${esc(b.description)}</div>`:''}
      <div class="e-actions">
        <button class="btn sm mint" onclick="libLoad(${i})">📖 Load &amp; Sync</button>
        <button class="btn sm ghost" onclick="libExport(${i})">📤 Export</button>
        <button class="btn sm red" onclick="libDel(${i})">🗑 Delete</button>
      </div></div>`).join('') : '<div class="hint" style="margin-top:9px">Nothing saved yet. Import a book or load a sample below, then hit 💾 Save to Library.</div>'}
  </div>
  <div class="card">
    <div class="eyebrow v">Current book</div>
    ${S.book?`<button class="btn mint" onclick="saveToLibrary()">💾 Save "${esc(S.book.name)}" to library</button>
    <button class="btn ghost" onclick="exportShare()">📤 Export current book (.json)</button>`:'<div class="hint" style="margin-top:0">Nothing loaded right now.</div>'}
    <div class="hint">Export uses Layla's native share sheet — send the .json anywhere, drop it into Layla's lorebook import, or share it with other people.</div>
  </div>
  <div class="card">
    <div class="eyebrow" style="color:var(--red)">Start over</div>
    <div class="hint" style="margin-top:0">Wipes the active book, live chat, Trigger Lab results, and AI review — everything currently loaded in the workspace. Your <b style="color:var(--text)">saved library is never touched</b>.</div>
    <button class="btn red" onclick="clearEverything()">🧹 Clear everything (keep library)</button>
  </div>
  <div class="card">
    <div class="eyebrow g">Samples</div>
    ${SAMPLES.map((s,i)=>`<div class="entry"><div class="e-head" onclick="loadSample(${i})"><span class="e-name">${esc(s.name)}</span><span class="badge pct">${s.entries.length} entries</span></div><div class="e-eng">${esc(s.description)} Tap to load &amp; sync.</div></div>`).join('')}
  </div>
  <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
}
function saveToLibrary(){
  if(!persistBookToLibrary()){ toast('Nothing loaded'); return; }
  Store.flush();
  toast('Saved "'+S.book.name+'" to library'+(Bridge.inLayla()?'':' (memory only — outside Layla)'));
  if(S.tab==='lib') renderLib();
}
function libLoad(i){
  const raw=libList()[i]; if(!raw) return;
  try{
    const b=normalizeBook(raw);
    syncBook(b, {dirty:false, msg:'Loaded "'+b.name+'"'});
  }catch(e){ toast('Couldn\'t load: '+e.message); }
}
function libDel(i){
  const books=libList();
  if(!confirm('Delete "'+(books[i]&&books[i].name)+'" from the library?')) return;
  books.splice(i,1); Store.set('books',books); renderLib(); toast('Deleted');
}
/* Wipes the active workspace back to a blank slate. Deliberately never
   touches Store('books') — the saved library survives untouched. */
function clearEverything(){
  if(!confirm('Clear everything currently loaded? Your saved library will NOT be touched.')) return;
  if(S.chat.busy) Bridge.cancel();
  if(S.ask.busy) Bridge.cancel();
  if(S.assistant.busy) Bridge.cancel();
  closeSheet();
  Store.set('activeBookName', null);
  S.book=null; S.dirty=false; S.editingId=null;
  S.aiSummary=null; S.aiSumBusy=false;
  S.chat={msgs:[],busy:false,elapsed:0};
  S.ask={msgs:[],busy:false};
  S.assistant={msgs:[],busy:false,elapsed:0};
  S.lab={text:'',wholeWord:true,result:null};
  S.openEntries={}; S.openCh={};
  S.charName='{{char}}'; S.userName='{{user}}';
  S.undoStack=[]; S.entryFilter=''; S.entryShowAll=false; S.aiImportBusy=false;
  paintChip();
  toast('Cleared — your library is untouched');
  setTab('book');
}
/* ---------- AI file-to-lorebook ----------
   Any file goes through FileReader as plain text (no PDF/DOCX parser is
   available offline in this WebView, so this is honestly scoped to
   text-ish files). First try reading it as a ready-made lore book —
   if that works, skip the AI entirely. Otherwise treat the whole file
   as raw source material and ask the model to mine trigger-ready
   entries out of it, validated through the exact same rules
   (standardizeMacros, mkEntry, keys-or-constant) as every other path
   that creates entries in this app. */
function handleAiImportFile(ev){
  const file = ev.target.files && ev.target.files[0];
  if(!file) return;
  const nameEl=document.getElementById('aiImportFileName');
  if(nameEl) nameEl.textContent='Reading '+file.name+'…';
  const reader=new FileReader();
  reader.onload=async ()=>{
    const raw=String(reader.result||'');
    try{
      const b=normalizeBook(JSON.parse(raw));
      if(nameEl) nameEl.textContent='';
      syncBook(b, {dirty:true, msg:'"'+file.name+'" was already a lore book — imported directly, no AI needed'});
      return;
    }catch(e){ /* not a ready-made lore book — fall through to AI extraction */ }
    await runAiBookExtraction(raw, file.name);
    if(nameEl) nameEl.textContent='';
  };
  reader.onerror=()=>{ toast('Couldn\'t read that file'); if(nameEl) nameEl.textContent=''; };
  reader.readAsText(file);
  ev.target.value='';
}
async function runAiBookExtraction(raw, filename){
  if(!Bridge.inLayla()){ toast('Needs Layla to run the AI extraction'); return; }
  const text=raw.trim();
  if(!text){ toast('That file looks empty'); return; }
  const CAP=9000;
  const src=text.slice(0,CAP);
  const truncated=text.length>CAP;
  S.aiImportBusy=true; if(S.tab==='lib') renderLib();
  Activity.set('busy','Reading "'+filename+'" and building a lore book from it.');
  try{
    let reply=await Bridge.chat([
      {role:'system', content:'You read source material (stories, notes, character sheets, wiki dumps, anything) and extract a World Info lore book from it \u2014 the same kind of trigger-word lore entries this app builds by hand. Respond with ONLY a JSON object, no prose, no markdown fences, in exactly this shape:\n{"name":"short book title","description":"one sentence description","entries":[{"name":"...","keys":["3-6 trigger words incl. plurals/nicknames"],"content":"2-4 dense factual sentences, no fluff"}]}\nExtract 5-15 entries depending on how much is actually there \u2014 named characters, places, factions, important objects, rules of the world, key events. Skip anything too minor to matter. Use {{user}} for the reader/protagonist only if the text is clearly written in second person or has an obvious "you" reader-insert; otherwise use real names. Use {{char}} only if there is one clear central character distinct from the reader. Never invent details that are not in the source text.'},
      {role:'user', content:'Source material from a file named "'+filename+'"'+(truncated?' (truncated to the first part)':'')+':\n\n'+src}
    ]);
    reply=String(reply||'').replace(/```json|```/g,'').trim();
    const m=reply.match(/\{[\s\S]*\}/);
    const obj=JSON.parse(m?m[0]:reply);
    if(!obj || !Array.isArray(obj.entries) || !obj.entries.length) throw new Error('AI found nothing usable in that file');
    const entries=[]; let skipped=0;
    obj.entries.forEach(o=>{
      if(!o){ skipped++; return; }
      const keys=(o.keys||[]).map(String).filter(Boolean);
      const content=standardizeMacros(String(o.content||'')).text.trim();
      if(!content || !keys.length){ skipped++; return; }
      entries.push(mkEntry({ name:String(o.name||'Entry').slice(0,80), keys:keys.slice(0,8), content }));
    });
    if(!entries.length) throw new Error('AI found nothing usable in that file');
    const bookName=String(obj.name||filename.replace(/\.[^.]+$/,'')||'Imported World').slice(0,80);
    const newBook={ name:bookName, description:String(obj.description||''), scan_depth:4, token_budget:600, recursive_scanning:false, entries };
    Activity.set('idle');
    let msg='Built "'+bookName+'" \u2014 '+entries.length+' entries from '+filename;
    if(skipped) msg += ' ('+skipped+' skipped \u2014 missing content or trigger words)';
    if(truncated) msg += ' \u2014 only read the first part of the file';
    syncBook(newBook, {dirty:true, msg});
  }catch(e){
    Activity.set('error', e.message);
    toast('Couldn\u2019t build a lore book from that: '+e.message);
  }
  S.aiImportBusy=false; if(S.tab==='lib') renderLib();
}
function libExport(i){
  const b=libList()[i]; if(!b) return;
  shareJson(b, b.name);
}
function exportShare(ev){
  if(ev) ev.stopPropagation();
  if(!S.book){ toast('Nothing loaded'); return; }
  shareJson(exportBook(S.book), S.book.name);
}
async function shareJson(obj, name){
  const fname=(String(name||'lorebook').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'lorebook')+'_world_info.json';
  const text=JSON.stringify(obj, null, 2);
  if(!Bridge.inLayla()){ toast('Export needs Layla\'s share sheet — copy from Builder instead'); return; }
  try{
    Activity.set('busy','Opening the share sheet for '+fname);
    await Bridge.saveFile(fname, text, true);
    Activity.set('idle'); toast('Shared '+fname);
  }catch(e){ Activity.set('error',e.message); toast('Export failed: '+e.message); }
}
