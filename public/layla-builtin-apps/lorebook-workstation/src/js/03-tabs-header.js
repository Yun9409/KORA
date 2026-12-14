/* ============================================================
   SECTION C — TAB SWITCHING + HEADER CHIP
   ============================================================ */
function setTab(t){
  S.tab=t;
  document.querySelectorAll('nav button').forEach(b=>b.classList.remove('on'));
  document.getElementById('tb-'+t).classList.add('on');
  document.querySelectorAll('.panel').forEach(p=>p.classList.remove('on'));
  document.getElementById('p-'+t).classList.add('on');
  render(t);
}
function paintChip(){
  const c=document.getElementById('bookChip');
  if(!S.book){ c.className='bookchip'; c.innerHTML='<span class="bc-dot"></span><span>No book loaded — pick one in 📖 Book or 💾 Library</span>'; return; }
  c.className='bookchip loaded';
  c.innerHTML=`<span class="bc-dot"></span><div class="bc-info"><span>Loaded:</span> <b>${esc(S.book.name)}</b> <span>· ${S.book.entries.length} entries</span>${S.dirty?'<span class="bc-dirty">· autosaving…</span>':''}</div>
    <div class="bc-actions"><button class="bc-ico" onclick="undoLast(event)" title="Undo last change" ${S.undoStack.length?'':'disabled'}>↩️</button><button class="bc-ico" onclick="manualSaveNow(event)" title="Save now">💾</button><button class="bc-ico" onclick="exportShare(event)" title="Export .json">📤</button></div>`;
}
/* ---------- undo ----------
   A full snapshot of the book is pushed BEFORE every mutating action —
   entry add/edit/delete/duplicate, AI generation, book-settings changes,
   and every batch of Chat-tab actions counts as one undo step. Capped at
   10 snapshots so a very large book (hundreds of entries) can't quietly
   balloon memory just from editing it — this is a safety net for "oops",
   not a full version history. In-memory only: switching books or closing
   the app clears it, which is fine since undo across a book switch isn't
   a meaningful thing to want anyway. */
const UNDO_CAP = 10;
function snapshotForUndo(){
  if(!S.book) return;
  S.undoStack.push(JSON.parse(JSON.stringify(S.book)));
  if(S.undoStack.length > UNDO_CAP) S.undoStack.shift();
}
function undoLast(ev){
  if(ev) ev.stopPropagation();
  if(!S.undoStack.length){ toast('Nothing to undo'); return; }
  S.book = S.undoStack.pop();
  S.editingId = null; S.lab.result = null;
  markDirty();
  toast('Undid the last change');
  render(S.tab);
}
/* ---------- autosave + session restore ----------
   markDirty() is the single choke point every edit funnels through (book
   settings, entry add/edit/duplicate/delete, AI generation). It writes into
   the Library AND remembers which book is "active" — Store.set() is cheap
   (in-memory instantly, disk write debounced+flushed by Store itself), so
   there's no need for a second debounce layer here. */
function persistBookToLibrary(){
  if(!S.book) return false;
  const books=libList();
  const json=exportBook(S.book);
  const i=books.findIndex(b=>b.name===S.book.name);
  if(i>-1) books[i]=json; else books.push(json);
  Store.set('books', books);
  Store.set('activeBookName', S.book.name);
  S.dirty=false; paintChip();
  return true;
}
function markDirty(){ S.dirty=true; paintChip(); persistBookToLibrary(); }
function manualSaveNow(ev){
  if(ev) ev.stopPropagation();
  if(!persistBookToLibrary()){ toast('Nothing loaded'); return; }
  Store.flush();
  toast('Saved "'+S.book.name+'" to library');
}
function render(t){
  paintChip();
  if(t==='book') renderBook();
  else if(t==='test') renderTest();
  else if(t==='build') renderBuild();
  else if(t==='lib') renderLib();
  else if(t==='learn') renderLearn();
  else if(t==='assistant') renderAssistant();
}
function toast(m){
  const t=document.getElementById('toast');
  t.textContent=m; t.classList.add('show');
  clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove('show'),2400);
}
