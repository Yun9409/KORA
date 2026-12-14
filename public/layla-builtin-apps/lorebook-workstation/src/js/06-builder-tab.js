/* ============================================================
   SECTION F — 🛠️ BUILDER TAB
   ============================================================ */
function renderBuild(){
  const p=document.getElementById('p-build');
  if(!S.book){
    p.innerHTML=`<div class="card glow"><div class="eyebrow">Builder</div><div class="lead">Start a fresh book, or load one to edit.</div>
      <button class="btn" onclick="newBook()">✨ New lore book</button>
      <button class="btn ghost" onclick="openImportSheet()">📥 Import a lore book</button></div>`;
    return;
  }
  const b=S.book;
  p.innerHTML=`
  <div class="card glow">
    <div class="eyebrow">Book settings</div>
    <div class="fld"><label>Name</label><input type="text" value="${esc(b.name)}" onchange="setBookName(event)"></div>
    <div class="fld"><label>Description (optional)</label><input type="text" value="${esc(b.description)}" onchange="setBookDesc(event)"></div>
    <div class="fld"><label>Scan depth — how many recent messages get checked for triggers</label><input type="number" min="1" max="100" value="${b.scan_depth}" onchange="setScanDepth(event)">
      <div class="hint">2–5 keeps lore tied to what's happening right now. 50 = triggers linger from way back.</div></div>
    <div class="fld"><label>Token budget — max lore injected per reply</label><input type="number" min="50" max="8000" value="${b.token_budget}" onchange="setTokenBudget(event)">
      <div class="hint">500–1000 is typical. Too high steals memory from the actual conversation on small models.</div></div>
    <div class="switchrow"><div><div class="sw-t">Recursive scanning</div><div class="sw-h">Injected lore can trigger MORE entries. Mention "the queen" → Queen entry fires → its text mentions "Lantern Thieves" → that fires too.</div></div><div class="toggle ${b.recursive_scanning?'on':''}" onclick="toggleRecursive()"></div></div>
  </div>
  <div class="card">
    <div class="eyebrow v">✨ AI entry generator</div>
    <div class="hint" style="margin-top:0">Describe your world in plain English — the AI drafts trigger-ready entries straight into this book. You can edit everything after.</div>
    <div class="fld"><textarea id="genTxt" placeholder="e.g. A neon cyberpunk city called Neo Vega run by three rival corporations, with a hacker underground in the old metro tunnels…"></textarea></div>
    <button class="btn violet" onclick="aiGenerate()" ${!Bridge.inLayla()?'disabled':''} id="genBtn">✨ Generate entries</button>
    ${!Bridge.inLayla()?'<div class="hint">Needs to run inside Layla.</div>':''}
  </div>
  <div class="card">
    <div class="eyebrow m">Entries (${b.entries.length})</div>
    <div class="hint" style="margin-top:0">Tap any card to open it right there — flip switches, edit the text, tap Finished.</div>
    ${b.entries.length>8? entryFilterBar('renderBuild') : ''}
    ${b.entries.length? (()=>{ const vis=visibleEntries(b.entries);
      let out = S.entryFilter? `<div class="hint" style="margin-top:0">${vis.matched} of ${vis.total} match "${esc(S.entryFilter)}"</div>` : '';
      out += vis.list.map(e=>buildEntryCard(e)).join('');
      if(vis.wasCapped) out += `<div class="hint">Showing the first ${ENTRY_RENDER_CAP} of ${vis.total} entries.</div><button class="btn sm ghost" onclick="showAllBuild()">Show all ${vis.total} entries</button>`;
      return out;
    })() : '<div class="hint">No entries yet — add one below or use the AI generator above.</div>'}
    <button class="btn" onclick="addEntryInline()">＋ Add entry</button>
  </div>
  <div class="card">
    <div class="eyebrow g">Finish up</div>
    <div class="btnrow">
      <button class="btn mint" onclick="saveToLibrary()">💾 Save to Library</button>
      <button class="btn ghost" onclick="exportShare()">📤 Export .json</button>
    </div>
    <div class="hint" style="margin-top:0">Every edit autosaves to the library a moment after you make it — these buttons are for exporting or saving instantly.</div>
    <button class="btn sm ghost" onclick="setTab('test')">🧪 Test this book</button>
  </div>
  <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
  wireEditorTokCounter();
}
function findEntry(id){ return S.book? S.book.entries.find(e=>e.id===id) : null; }
function editEntry(id){ setTab('build'); startEdit(id); }
function dupEntry(id){
  const e=findEntry(id); if(!e) return;
  snapshotForUndo();
  const c=JSON.parse(JSON.stringify(e)); c.id=uidGen(); c.name=e.name+' (copy)';
  S.book.entries.splice(S.book.entries.indexOf(e)+1,0,c);
  markDirty(); render(S.tab); toast('Duplicated');
}
function delEntry(id){
  const e=findEntry(id); if(!e) return;
  if(!confirm('Delete "'+e.name+'"?')) return;
  snapshotForUndo();
  S.book.entries=S.book.entries.filter(x=>x.id!==id);
  if(S.editingId===id) S.editingId=null;
  markDirty(); render(S.tab); toast('Deleted');
}
/* chip editor helpers — shared by the inline entry editor. Only one entry
   is ever being edited at a time, so reusing fixed 'keys'/'sec' ids is safe. */
let sheetKeys=[], sheetSec=[];
function chipEditor(listName, arr, cls){
  return `<div class="chips" id="ce-${listName}">${arr.map((k,i)=>`<span class="chip ${cls}">${esc(k)}<span class="x" onclick="ceRemove('${listName}',${i})">×</span></span>`).join('')}</div>
  <div class="sendrow" style="margin-top:7px"><textarea id="cein-${listName}" style="min-height:40px" placeholder="type a word, tap +"></textarea><button class="btn sm ghost" style="margin-top:0" onclick="ceAdd('${listName}')">＋</button></div>`;
}
function ceAdd(l){
  const el=document.getElementById('cein-'+l);
  const arr = l==='keys'? sheetKeys : sheetSec;
  el.value.split(',').map(s=>s.trim()).filter(Boolean).forEach(v=>{ if(!arr.includes(v)) arr.push(v); });
  el.value='';
  refreshSheetChips(l);
}
function ceRemove(l,i){
  const arr = l==='keys'? sheetKeys : sheetSec;
  arr.splice(i,1); refreshSheetChips(l);
}
function refreshSheetChips(l){
  const arr = l==='keys'? sheetKeys : sheetSec;
  const cls = l==='keys'? '' : 'sec';
  const el=document.getElementById('ce-'+l); if(!el) return;
  el.innerHTML = arr.map((k,i)=>`<span class="chip ${cls}">${esc(k)}<span class="x" onclick="ceRemove('${l}',${i})">×</span></span>`).join('');
}
/* ---------- inline card editing ----------
   Tap a card in the Builder → it opens right there, in place, with every
   switch and field live. Tap Finished → it commits, closes, and the change
   is immediately visible in Book/Test/Builder (all read the same S.book)
   and picked up by the autosave. Only one card is ever open at a time —
   opening a new one silently commits whatever was open before it. */
function buildEntryCard(e){
  if(S.editingId===e.id) return buildEntryEditor(e);
  return `<div class="entry${!e.enabled?' disabled':''}" id="en-${e.id}">
    <div class="e-head" onclick="startEdit('${e.id}')">
      <span class="e-arrow">✎</span>
      <span class="e-name">${esc(e.name)||'(unnamed)'}</span>
      ${e.constant?'<span class="badge always">ALWAYS</span>':''}
      ${!e.enabled?'<span class="badge off">OFF</span>':''}
      ${e.selective&&e.secondary.length?'<span class="badge filter">FILTER</span>':''}
      ${e.probability<100?`<span class="badge pct">${e.probability}%</span>`:''}
      ${e.caseSensitive?'<span class="badge case">Aa</span>':''}
    </div>
    <div class="e-eng">${englishFor(e)}</div>
    ${e.keys.length?`<div class="chips">${e.keys.map(k=>`<span class="chip">${esc(k)}</span>`).join('')}</div>`:''}
    <div class="e-actions">
      <button class="btn sm ghost" onclick="startEdit('${e.id}')">✏️ Edit</button>
      <button class="btn sm ghost" onclick="dupEntry('${e.id}')">⧉ Duplicate</button>
      <button class="btn sm red" onclick="delEntry('${e.id}')">🗑 Delete</button>
    </div>
  </div>`;
}
function buildEntryEditor(e){
  return `<div class="entry editing" id="en-${e.id}">
    <div class="eyebrow v">Editing — tap Finished when done</div>
    <div class="fld"><label>Name (just a label for you)</label><input type="text" id="inName" value="${esc(e.name)}" placeholder="e.g. The Ember Guard"></div>
    <div class="fld"><label>Trigger words — any of these fires the entry</label>${chipEditor('keys', sheetKeys, '')}
      <div class="hint">Include plurals + nicknames. Comma-separate to add several at once.</div></div>
    <div class="fld"><label>Content — the fact that gets injected</label><textarea id="inContent" placeholder="Keep it tight. {{user}} and {{char}} work here.">${esc(e.content)}</textarea>
      <div class="hint" id="inTok"></div></div>
    <div class="switchrow"><div><div class="sw-t">Always on</div><div class="sw-h">Injects every reply, no triggers needed. Eats budget constantly.</div></div><div class="toggle ${e.constant?'on':''}" id="inConst" onclick="toggleOn(event)"></div></div>
    <div class="switchrow"><div><div class="sw-t">Enabled</div><div class="sw-h">Off = stored but never fires.</div></div><div class="toggle ${e.enabled?'on':''}" id="inEnabled" onclick="toggleOn(event)"></div></div>
    <div class="switchrow"><div><div class="sw-t">Case sensitive</div><div class="sw-h">ON: "Wick" fires but "wick" doesn't.</div></div><div class="toggle ${e.caseSensitive?'on':''}" id="inCase" onclick="toggleOn(event)"></div></div>
    <div class="fld"><label>Chance to fire: <span id="inProbV">${e.probability}</span>%</label><input type="range" min="1" max="100" value="${e.probability}" id="inProb" oninput="syncProbLabel(event)" style="width:100%"></div>
    <div class="fld"><label>Order / priority (higher survives budget cuts)</label><input type="number" id="inOrder" value="${e.order}"></div>
    <div class="fld"><label>Secondary filter words (optional)</label>${chipEditor('sec', sheetSec, 'sec')}
      <select id="inLogic" style="margin-top:7px;width:100%;background:var(--ink2);border:1px solid var(--line);border-radius:10px;color:var(--text);padding:9px">
        <option value="0" ${e.logic===0?'selected':''}>AND ANY — one of these must ALSO appear</option>
        <option value="3" ${e.logic===3?'selected':''}>AND ALL — every one must also appear</option>
        <option value="2" ${e.logic===2?'selected':''}>NOT ANY — blocked if any of these appear</option>
        <option value="1" ${e.logic===1?'selected':''}>NOT ALL — blocked if all of these appear</option>
      </select></div>
    <div class="switchrow"><div><div class="sw-t">Exclude from recursion</div><div class="sw-h">This entry's content won't trigger other entries.</div></div><div class="toggle ${e.excludeRecursion?'on':''}" id="inExcl" onclick="toggleOn(event)"></div></div>
    <div class="btnrow" style="margin-top:12px">
      <button class="btn mint" onclick="finishEdit()">✅ Finished</button>
      <button class="btn ghost" onclick="cancelEdit()">Cancel</button>
    </div>
    <button class="btn sm red" onclick="delEntry('${e.id}')">🗑 Delete this entry</button>
  </div>`;
}
function wireEditorTokCounter(){
  const ct=document.getElementById('inContent'), tk=document.getElementById('inTok');
  if(!ct||!tk) return;
  const upd=()=>{ tk.textContent='~'+estTok(ct.value)+' tokens'+(estTok(ct.value)>200?' — pretty chunky, consider splitting':''); };
  ct.addEventListener('input',upd); upd();
}
function startEdit(id){
  if(S.editingId && S.editingId!==id) finishEdit(true);
  const e=findEntry(id); if(!e) return;
  S.editingId=id;
  sheetKeys=[...e.keys]; sheetSec=[...e.secondary];
  renderBuild();
}
function finishEdit(silent){
  const id=S.editingId; if(!id) return;
  const e=findEntry(id); if(!e){ S.editingId=null; return; }
  const nameEl=document.getElementById('inName');
  if(!nameEl){ S.editingId=null; return; } // editor isn't actually mounted — nothing to save
  const isConst=document.getElementById('inConst').classList.contains('on');
  if(!isConst && !sheetKeys.length){
    if(silent){ S.editingId=null; return; } // switching away from an invalid draft — discard rather than trap the user
    toast('Add at least one trigger word (or set Always on)'); return;
  }
  snapshotForUndo();
  Object.assign(e, {
    name: nameEl.value.trim()||'Untitled entry',
    content: document.getElementById('inContent').value,
    keys:[...sheetKeys], secondary:[...sheetSec],
    logic:+document.getElementById('inLogic').value||0,
    constant:isConst,
    enabled:document.getElementById('inEnabled').classList.contains('on'),
    caseSensitive:document.getElementById('inCase').classList.contains('on'),
    probability:+document.getElementById('inProb').value||100,
    order:+document.getElementById('inOrder').value||100,
    excludeRecursion:document.getElementById('inExcl').classList.contains('on'),
    selective:true,
  });
  S.editingId=null; S.lab.result=null;
  markDirty();
  if(!silent) toast('Updated — synced across Book, Test & Builder');
  render(S.tab);
}
function cancelEdit(){
  const id=S.editingId; S.editingId=null;
  const e=findEntry(id);
  if(e && !e.name && !e.keys.length && !e.content.trim() && !e.constant){
    S.book.entries=S.book.entries.filter(x=>x.id!==id); // discard a still-blank new entry
  }
  render(S.tab);
}
function addEntryInline(){
  if(!S.book){ toast('Load or create a book first'); return; }
  if(S.editingId) finishEdit(true);
  const e=mkEntry({});
  S.book.entries.unshift(e);
  S.editingId=e.id; sheetKeys=[]; sheetSec=[];
  setTab('build');
}
/* AI generate entries from a plain-English world description */
async function aiGenerate(){
  const el=document.getElementById('genTxt');
  const desc=(el.value||'').trim();
  if(!desc){ toast('Describe your world first'); return; }
  if(!Bridge.inLayla()){ toast('Needs Layla'); return; }
  const btn=document.getElementById('genBtn'); btn.disabled=true; btn.textContent='✨ Writing lore…';
  Activity.set('busy','Drafting lore entries from your description.');
  try{
    let reply=await Bridge.chat([
      {role:'system', content:'You write World Info lore book entries. Respond with ONLY a JSON array, no prose, no markdown fences. Each item: {"name":string,"keys":[3-6 trigger words incl. plurals/nicknames],"content":string (2-4 factual sentences, no fluff)}. 5-8 entries.'},
      {role:'user', content:'World description: '+desc}
    ]);
    reply=String(reply||'').replace(/```json|```/g,'').trim();
    const m=reply.match(/\[[\s\S]*\]/);
    const arr=JSON.parse(m?m[0]:reply);
    if(!Array.isArray(arr)||!arr.length) throw new Error('AI returned no entries');
    snapshotForUndo();
    let added=0;
    arr.forEach(o=>{
      if(!o||!o.content) return;
      S.book.entries.push(mkEntry({ name:String(o.name||'Entry'), keys:(o.keys||[]).map(String).slice(0,8), content:String(o.content) }));
      added++;
    });
    markDirty(); Activity.set('idle');
    toast('Added '+added+' entries — review them below');
    renderBuild();
  }catch(e){
    Activity.set('error', e.message);
    toast('Generation failed: '+e.message);
    btn.disabled=false; btn.textContent='✨ Generate entries';
  }
}
