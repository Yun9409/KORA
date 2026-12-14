/* ============================================================
   SECTION I — 💬 BUILD ASSISTANT
   A real chat with the loaded Layla model that can actually act on
   the book — add/edit/delete entries, tweak settings, pull entries
   from other saved books — using the exact same ACTION-line pattern
   this app's own Learn tab teaches for Layla agents: the model ends
   a reply with one strict JSON line only when it's actually changing
   something, and the visible chat bubble never shows that line.
   Every mutation reuses the same functions the rest of the app uses
   (mkEntry, standardizeMacros, markDirty) so chat-built entries are
   held to the exact same rules as anything built by hand.
   ============================================================ */
function findEntryByName(book, name){
  if(!book || !name) return null;
  const low = String(name).trim().toLowerCase();
  let hit = book.entries.find(e=>e.name.toLowerCase()===low);
  if(hit) return hit;
  const partial = book.entries.filter(e=>e.name.toLowerCase().includes(low));
  return partial.length===1 ? partial[0] : null;
}
function assistantBookDigest(){
  if(!S.book) return 'No lore book is currently loaded.';
  const b=S.book;
  const entries = b.entries.slice(0,50).map(e=>`- "${e.name}"${e.constant?' [always-on]':''}${!e.enabled?' [off]':''}: triggers(${e.keys.join('|')||'none'}) -> ${e.content.slice(0,140)}`).join('\n');
  return `Active book: "${b.name}" — ${b.entries.length} entries, scan_depth ${b.scan_depth}, token_budget ${b.token_budget}, recursion ${b.recursive_scanning?'on':'off'}.\nEntries:\n${entries || '(none yet)'}`;
}
function assistantLibraryDigest(){
  const books = libList().filter(b=> !S.book || b.name!==S.book.name);
  if(!books.length) return '(none saved yet)';
  return books.slice(0,15).map(b=>{
    const names = Object.values(b.entries||{}).map(e=>e.name||e.comment).filter(Boolean).slice(0,30).join(', ');
    return `- "${b.name}" (${Object.keys(b.entries||{}).length} entries): ${names || '(no named entries found)'}`;
  }).join('\n');
}
function buildAssistantSystemPrompt(){
  return `You are the build assistant inside ${APP_NAME}, a Layla mini-app for creating World Info lore books (trigger-word .json files that inject facts into an AI chat). You help the person build, fix, and pull from their saved library, entirely through this conversation.

Rules this app follows — respect them in anything you add or change:
- Every entry needs at least one trigger word, unless it's marked always-on.
- Keep content dense: 1-4 factual sentences, no fluff. Avoid overly common trigger words like "the" or "day" — they fire constantly and waste budget.
- Use {{char}} and {{user}} macros instead of hardcoding names, so entries work for anyone.
- order controls which entries survive when the token budget runs out — higher order wins.
- Always-on (constant) entries inject on EVERY reply — use sparingly, for tone or world rules only.
- A probability below 100 is for flavor or rumors, never for core facts.
- Never contradict a fact already established in another entry.

When you want to change the book, end your reply with exactly one line, and nothing after it:
ACTIONS: [ {...}, {...} ]
A JSON array of action objects. Valid types, use only these:
{"type":"create_book","name":"...","description":"...","scan_depth":4,"token_budget":600,"recursive_scanning":false} — only when no book is loaded yet
{"type":"update_settings", any subset of: "name","description","scan_depth","token_budget","recursive_scanning"} — edits the loaded book's settings
{"type":"add_entry","name":"...","keys":["...","..."],"content":"...","constant":false,"probability":100,"order":100,"secondary":[],"logic":0}
{"type":"edit_entry","target":"existing entry name", plus any fields above you want changed}
{"type":"delete_entry","target":"existing entry name"}
{"type":"import_entry","from_book":"a library book name","entry":"an entry name inside it"}
{"type":"import_book","from_book":"a library book name"} — pulls in every entry from that book
Only include the ACTIONS line when you're actually changing something — most replies won't need one. Never mention this format out loud and never show it as an example to the user; use it silently when it applies.

${assistantBookDigest()}

Other books saved in the library you can pull from:
${assistantLibraryDigest()}`;
}
function executeAssistantActions(actions){
  snapshotForUndo();
  const results=[]; let mutated=false;
  actions.forEach(a=>{
    if(!a || typeof a!=='object' || !a.type) return;
    try{
      if(a.type==='create_book'){
        if(S.book){ results.push({ok:false,label:'Create book',detail:'a book is already loaded — use update_settings instead'}); return; }
        const nb={ name:String(a.name||'New World').slice(0,80), description:String(a.description||''),
          scan_depth:Math.max(1,Number(a.scan_depth)||4), token_budget:Math.max(50,Number(a.token_budget)||600),
          recursive_scanning:!!a.recursive_scanning, entries:[] };
        syncBook(nb, {dirty:true, tab:'assistant', msg:'Created "'+nb.name+'"'});
        results.push({ok:true,label:'Created book',detail:nb.name});
        return;
      }
      if(!S.book){ results.push({ok:false,label:a.type,detail:'no book loaded yet — ask it to create one first'}); return; }
      if(a.type==='update_settings'){
        if(a.name!==undefined) S.book.name=String(a.name).slice(0,80)||S.book.name;
        if(a.description!==undefined) S.book.description=String(a.description);
        if(a.scan_depth!==undefined) S.book.scan_depth=Math.max(1,Number(a.scan_depth)||S.book.scan_depth);
        if(a.token_budget!==undefined) S.book.token_budget=Math.max(50,Number(a.token_budget)||S.book.token_budget);
        if(a.recursive_scanning!==undefined) S.book.recursive_scanning=!!a.recursive_scanning;
        mutated=true;
        results.push({ok:true,label:'Updated settings',detail:S.book.name});
      }
      else if(a.type==='add_entry'){
        const keys=(a.keys||[]).map(String).filter(Boolean);
        const constant=!!a.constant;
        if(!constant && !keys.length){ results.push({ok:false,label:'Add entry',detail:(a.name||'unnamed')+' — needs a trigger word or always-on'}); return; }
        const content=standardizeMacros(String(a.content||'')).text;
        if(!content.trim()){ results.push({ok:false,label:'Add entry',detail:(a.name||'unnamed')+' — no content given'}); return; }
        const e=mkEntry({ name:String(a.name||'Untitled entry').slice(0,80), keys, content, constant,
          probability: a.probability!==undefined? Math.max(1,Math.min(100,Number(a.probability)||100)) : 100,
          order: a.order!==undefined? (Number(a.order)||100) : 100,
          secondary:(a.secondary||[]).map(String).filter(Boolean), logic:Number(a.logic)||0,
          caseSensitive:!!a.caseSensitive, excludeRecursion:!!a.excludeRecursion });
        S.book.entries.push(e); mutated=true;
        results.push({ok:true,label:'Added entry',detail:e.name});
      }
      else if(a.type==='edit_entry'){
        const target=findEntryByName(S.book, a.target);
        if(!target){ results.push({ok:false,label:'Edit entry',detail:'couldn\u2019t find "'+(a.target||'?')+'"'}); return; }
        const nextKeys = a.keys!==undefined? a.keys.map(String).filter(Boolean) : target.keys;
        const nextConstant = a.constant!==undefined? !!a.constant : target.constant;
        if(!nextConstant && !nextKeys.length){ results.push({ok:false,label:'Edit entry',detail:target.name+' — that would leave it with no triggers and not always-on, skipped'}); return; }
        if(a.name!==undefined) target.name=String(a.name).slice(0,80)||target.name;
        target.keys=nextKeys; target.constant=nextConstant;
        if(a.content!==undefined) target.content=standardizeMacros(String(a.content)).text;
        if(a.enabled!==undefined) target.enabled=!!a.enabled;
        if(a.probability!==undefined) target.probability=Math.max(1,Math.min(100,Number(a.probability)||target.probability));
        if(a.order!==undefined) target.order=Number(a.order)||target.order;
        if(a.secondary!==undefined) target.secondary=a.secondary.map(String).filter(Boolean);
        if(a.logic!==undefined) target.logic=Number(a.logic)||0;
        if(a.caseSensitive!==undefined) target.caseSensitive=!!a.caseSensitive;
        if(a.excludeRecursion!==undefined) target.excludeRecursion=!!a.excludeRecursion;
        mutated=true;
        results.push({ok:true,label:'Edited entry',detail:target.name});
      }
      else if(a.type==='delete_entry'){
        const target=findEntryByName(S.book, a.target);
        if(!target){ results.push({ok:false,label:'Delete entry',detail:'couldn\u2019t find "'+(a.target||'?')+'"'}); return; }
        S.book.entries=S.book.entries.filter(e=>e.id!==target.id);
        if(S.editingId===target.id) S.editingId=null;
        mutated=true;
        results.push({ok:true,label:'Deleted entry',detail:target.name});
      }
      else if(a.type==='import_entry'){
        const src=libList().find(b=>b.name.toLowerCase()===String(a.from_book||'').toLowerCase());
        if(!src){ results.push({ok:false,label:'Import entry',detail:'no library book named "'+(a.from_book||'?')+'"'}); return; }
        const srcEntries=Object.values(src.entries||{});
        const wantLow=String(a.entry||'').toLowerCase();
        let hit=srcEntries.find(e=>(e.name||e.comment||'').toLowerCase()===wantLow);
        if(!hit){ const partial=srcEntries.filter(e=>(e.name||e.comment||'').toLowerCase().includes(wantLow)); hit=partial.length===1?partial[0]:null; }
        if(!hit){ results.push({ok:false,label:'Import entry',detail:'couldn\u2019t find "'+(a.entry||'?')+'" in '+src.name}); return; }
        const std=standardizeMacros(hit.content||'');
        const e=mkEntry({ name:String(hit.name||hit.comment||'Imported entry'), keys:(hit.key||hit.keys||[]).map(String), content:std.text,
          constant:!!hit.constant, probability:hit.probability??100, order:hit.order??100,
          secondary:(hit.keysecondary||hit.secondary_keys||[]).map(String), logic:Number(hit.selectiveLogic)||0,
          caseSensitive:!!hit.case_sensitive, excludeRecursion:!!hit.excludeRecursion });
        S.book.entries.push(e); mutated=true;
        results.push({ok:true,label:'Imported entry',detail:e.name+' \u2190 '+src.name});
      }
      else if(a.type==='import_book'){
        const src=libList().find(b=>b.name.toLowerCase()===String(a.from_book||'').toLowerCase());
        if(!src){ results.push({ok:false,label:'Import book',detail:'no library book named "'+(a.from_book||'?')+'"'}); return; }
        let added=0;
        Object.values(src.entries||{}).forEach(hit=>{
          const std=standardizeMacros(hit.content||'');
          const e=mkEntry({ name:String(hit.name||hit.comment||'Imported entry'), keys:(hit.key||hit.keys||[]).map(String), content:std.text,
            constant:!!hit.constant, probability:hit.probability??100, order:hit.order??100,
            secondary:(hit.keysecondary||hit.secondary_keys||[]).map(String), logic:Number(hit.selectiveLogic)||0,
            caseSensitive:!!hit.case_sensitive, excludeRecursion:!!hit.excludeRecursion });
          S.book.entries.push(e); added++;
        });
        if(added>0) mutated=true;
        results.push({ok:added>0, label:'Imported book', detail:added+' entries \u2190 '+src.name});
      }
      else{
        results.push({ok:false,label:String(a.type),detail:'unrecognized action type'});
      }
    }catch(err){
      results.push({ok:false,label:a.type||'action',detail:err.message});
    }
  });
  if(mutated){ S.lab.result=null; markDirty(); }
  return results;
}
function renderAssistant(){
  const p=document.getElementById('p-assistant');
  p.innerHTML=`
  <div class="card glow">
    <div class="eyebrow v">\ud83e\udd16 Build Assistant</div>
    <div class="lead" style="margin-top:0">Chat with your loaded Layla model to build, fix, or pull from your library. It can add and edit entries, adjust book settings, and grab things from other saved books — synced live with Builder, and held to the exact same rules: trigger words, macros, budget, all of it.</div>
    ${!Bridge.inLayla()?'<div class="callout red"><b>Not connected to Layla.</b> This tab needs to run inside the Layla app.</div>':''}
    ${!S.book?'<div class="callout gold">No book loaded yet. Just say what you want to build below and it can create one for you — or load one first from \ud83d\udcd6 Book / \ud83d\udcbe Library.</div>':''}
  </div>
  <div class="card">
    <div class="chatbox" id="assistantBox">${S.assistant.msgs.map(assistantBubble).join('')}</div>
    <div class="sendrow">
      <textarea id="assistantTxt" placeholder="${S.book? 'e.g. Add an entry for the tavern keeper, or fix the Commander entry\u2026' : 'e.g. Build me a cyberpunk world with three rival corporations\u2026'}"></textarea>
      ${S.assistant.busy? `<button class="btn red" onclick="Bridge.cancel()">\u2715 ${S.assistant.elapsed}s</button>`
        : `<button class="btn" onclick="sendAssistant()" ${!Bridge.inLayla()?'disabled':''}>\u27a4</button>`}
    </div>
    ${S.assistant.msgs.length?'<button class="btn sm ghost" onclick="clearAssistant()">\ud83e\uddf9 Clear chat</button>':''}
  </div>
  ${S.book?`<div class="card">
    <div class="eyebrow g">Finish up</div>
    <div class="btnrow">
      <button class="btn mint" onclick="manualSaveNow()">\ud83d\udcbe Save to Library</button>
      <button class="btn ghost" onclick="exportShare()">\ud83d\udce4 Export .json</button>
    </div>
    <div class="hint" style="margin-top:0">Every change the assistant makes already autosaves — these are for an instant save or to get the file out right now.</div>
  </div>`:''}
  <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
}
function assistantBubble(m){
  if(m.role==='user') return `<div class="bub user">${esc(m.text)}</div>`;
  const chips = m.actions&&m.actions.length
    ? `<div class="fired-line"><span class="fl-t">\ud83d\udee0\ufe0f build result</span>${m.actions.map(a=>`<span class="minichip${a.ok?'':' warn'}">${a.ok?'\u2705':'\u26a0\ufe0f'} ${esc(a.label)}${a.detail?': '+esc(a.detail):''}</span>`).join('')}</div>`
    : '';
  return `<div class="bub ai${m.error?' err':''}">${esc(m.text)}${chips}</div>`;
}
function scrollAssistant(){ const p=document.getElementById('p-assistant'); if(p) setTimeout(()=>{ p.scrollTop=p.scrollHeight; },50); }
async function sendAssistant(){
  if(!Bridge.inLayla()){ toast('Needs Layla'); return; }
  const el=document.getElementById('assistantTxt');
  const text=(el.value||'').trim();
  if(!text || S.assistant.busy) return;
  el.value='';
  S.assistant.msgs.push({role:'user', text});
  const aiMsg={role:'ai', text:'\u2026', actions:null};
  S.assistant.msgs.push(aiMsg);
  S.assistant.busy=true; S.assistant.elapsed=0;
  const tick=setInterval(()=>{ S.assistant.elapsed++; const b=document.querySelector('#p-assistant .sendrow .btn.red'); if(b) b.textContent='\u2715 '+S.assistant.elapsed+'s'; },1000);
  renderAssistant(); scrollAssistant();
  Activity.set('busy','Working on your lore book.');
  const history=[{role:'system', content:buildAssistantSystemPrompt()}];
  S.assistant.msgs.slice(-10,-1).forEach(m=>history.push({role:m.role==='user'?'user':'assistant', content:m.text}));
  history.push({role:'user', content:text});
  try{
    const reply=await Bridge.chat(history, acc=>{ aiMsg.text=acc; const boxes=document.querySelectorAll('#assistantBox .bub.ai'); const last=boxes[boxes.length-1]; if(last) last.firstChild.textContent=acc; });
    let full=(typeof reply==='string'&&reply)? reply : aiMsg.text;
    const m=full.match(/ACTIONS:\s*(\[[\s\S]*\])\s*$/);
    if(m){
      full=full.slice(0,m.index).trim();
      try{
        const arr=JSON.parse(m[1]);
        if(Array.isArray(arr) && arr.length) aiMsg.actions=executeAssistantActions(arr);
      }catch(parseErr){
        aiMsg.actions=[{ok:false,label:'Build step',detail:'couldn\u2019t read that as valid JSON'}];
      }
    }
    aiMsg.text=full||'(done)';
    Activity.set('idle');
  }catch(e){
    aiMsg.text = e.message==='CANCELLED'? '(cancelled)' : 'Error: '+e.message;
    aiMsg.error=true;
    Activity.set(e.message==='CANCELLED'?'idle':'error', e.message);
  }
  clearInterval(tick);
  S.assistant.busy=false;
  if(S.tab==='assistant'){ renderAssistant(); scrollAssistant(); }
}
