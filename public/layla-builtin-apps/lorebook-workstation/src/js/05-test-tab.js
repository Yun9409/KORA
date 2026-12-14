/* ============================================================
   SECTION E — 🧪 TEST TAB (Trigger Lab + Live Chat)
   ============================================================ */
function highlightText(text, fired){
  let html=esc(text);
  const words=new Set();
  fired.forEach(f=>f.matched.forEach(m=>{ if(m!=='(always on)') words.add(m); }));
  [...words].sort((a,b)=>b.length-a.length).forEach(w=>{
    html=html.replace(new RegExp('('+rxEsc(esc(w))+')','gi'),'<mark>$1</mark>');
  });
  return html;
}
function renderTest(){
  const p=document.getElementById('p-test');
  if(!S.book){
    p.innerHTML=`<div class="card glow"><div class="eyebrow">Nothing to test yet</div><div class="lead">Load or create a lore book first — then this tab becomes a live trigger lab + a real chat with your lore injected.</div><button class="btn" onclick="setTab('book')">📖 Go load one</button></div>`;
    return;
  }
  const r=S.lab.result;
  p.innerHTML=`
  <div class="card glow">
    <div class="eyebrow">Trigger Lab</div>
    <div class="hint" style="margin-top:0">Type like you're chatting. Watch — live — which entries fire, why the others don't, and exactly what would get injected. No AI needed, updates as you type.</div>
    <div class="fld"><label>Pretend chat message</label><textarea id="labTxt" oninput="labInput()" placeholder="e.g. I sneak past the Ember Guard toward the queen's chambers…">${esc(S.lab.text)}</textarea></div>
    <div class="switchrow"><div><div class="sw-t">Whole-word matching</div><div class="sw-h">ON: "zed" won't fire inside "amazed". OFF: any substring counts.</div></div><div class="toggle ${S.lab.wholeWord?'on':''}" onclick="toggleWholeWord()"></div></div>
    ${r?`
      <div class="callout ${r.fired.length?'mint':''}" style="margin-bottom:4px"><b>${r.fired.length}</b> ${r.fired.length===1?'entry fires':'entries fire'} · ~<b>${r.used}</b>/${r.budget} tokens of budget used${r.cut.length?` · <b style="color:var(--gold)">${r.cut.length} cut by budget!</b>`:''}</div>
      <div class="bud ${r.used>=r.budget?'over':''}"><i style="width:${Math.min(100,Math.round(r.used/r.budget*100))}%"></i></div>
      ${S.lab.text?`<div class="e-content" style="margin-top:10px">${highlightText(S.lab.text, r.fired)}</div>`:''}
    `:''}
  </div>
  ${r&&r.fired.length?`<div class="card">
    <div class="eyebrow m">🔥 Fired — this text gets injected</div>
    ${r.fired.map(f=>`<div class="entry fired"><div class="e-head" onclick="toggleEntry('${f.e.id}')"><span class="e-arrow">▶</span><span class="e-name">${esc(f.e.name)}</span>${f.recursion?'<span class="badge filter">VIA RECURSION</span>':''}${f.e.constant?'<span class="badge always">ALWAYS</span>':''}${f.e.probability<100?`<span class="badge pct">${f.e.probability}% odds</span>`:''}</div>
      <div class="e-eng">matched: <b>${esc(f.matched.join(', '))}</b>${f.secWhy?' · '+esc(f.secWhy):''}</div>
      <div class="e-body" ${S.openEntries[f.e.id]?'style="display:block"':''}><div class="e-content">${esc(applyMacros(f.e.content))}</div></div></div>`).join('')}
    <div class="fld"><label>Exact injection preview (what the AI secretly receives)</label><div class="json">${esc(applyMacros(r.injection))||'(nothing)'}</div></div>
  </div>`:''}
  ${r&&S.lab.text?`<div class="card">
    <div class="eyebrow g">💤 Didn't fire — and why</div>
    ${r.skipped.map(s=>`<div class="entry"><div class="e-head"><span class="e-name" style="font-size:13px">${esc(s.e.name)}</span></div><div class="e-eng">${esc(s.reason)}</div></div>`).join('')||'<div class="hint">Everything fired!</div>'}
  </div>`:''}
  <div class="card">
    <div class="eyebrow v">Live chat — lore actually injected</div>
    <div class="hint" style="margin-top:0">Chats with your loaded Layla model. Every message you send is scanned with this book's real settings; fired lore is injected as hidden context. Chips under each reply show what fired.</div>
    <div class="hint">Leave both fields as <span class="kw">{{char}}</span> / <span class="kw">{{user}}</span> and lore previews everywhere show the raw macro — exactly how it's stored in the .json. Only type real names here if you want to preview this specific chat with them filled in.</div>
    <div class="btnrow">
      <div class="fld" style="flex:1;margin-top:6px"><label>Character name</label><input type="text" id="charNameInput" value="${esc(S.charName)}" onchange="setCharName(event)"></div>
      <div class="fld" style="flex:1;margin-top:6px"><label>Your name</label><input type="text" id="userNameInput" value="${esc(S.userName)}" onchange="setUserName(event)"></div>
    </div>
    <button class="btn sm ghost" onclick="resetTestNames()">↺ Reset to {{char}} / {{user}}</button>
    ${!Bridge.inLayla()?'<div class="callout red"><b>Not connected to Layla.</b> The Trigger Lab above works everywhere — live chat needs to run inside the Layla app.</div>':''}
    <div class="chatbox" id="chatBox">${S.chat.msgs.map(chatBubble).join('')}</div>
    <div class="sendrow">
      <textarea id="chatTxt" placeholder="Say something in your world…"></textarea>
      ${S.chat.busy? `<button class="btn red" onclick="Bridge.cancel()">✕ ${S.chat.elapsed}s</button>`
        : `<button class="btn" onclick="sendChat()" ${!Bridge.inLayla()?'disabled':''}>➤</button>`}
    </div>
    ${S.chat.msgs.length?'<button class="btn sm ghost" onclick="clearTestChat()">🧹 Clear chat</button>':''}
  </div>
  <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
}
function chatBubble(m,i){
  if(m.role==='user') return `<div class="bub user">${esc(m.text)}</div>`;
  return `<div class="bub ai${m.error?' err':''}">${esc(m.text)}${m.fired&&m.fired.length?`<div class="fired-line"><span class="fl-t">📚 lore injected</span>${m.fired.map(n=>`<span class="minichip">${esc(n)}</span>`).join('')}</div>`:''}</div>`;
}
let labTimer=null;
function labInput(now){
  const el=document.getElementById('labTxt');
  if(el) S.lab.text=el.value;
  clearTimeout(labTimer);
  labTimer=setTimeout(()=>{
    S.lab.result = S.book? evaluate(S.book, S.lab.text, {wholeWord:S.lab.wholeWord, roll:false}) : null;
    if(S.tab==='test'){ const keep=document.getElementById('labTxt'); const pos=keep?keep.selectionStart:0; renderTest(); const el2=document.getElementById('labTxt'); if(el2){ el2.focus(); el2.setSelectionRange(pos,pos); } }
  }, now?0:250);
}
async function sendChat(){
  if(!Bridge.inLayla()){ toast('Live chat needs Layla'); return; }
  const el=document.getElementById('chatTxt');
  const text=(el.value||'').trim();
  if(!text || S.chat.busy) return;
  el.value='';
  S.chat.msgs.push({role:'user', text});
  /* scan text = last scan_depth messages, exactly like the real thing */
  const recent=S.chat.msgs.slice(-S.book.scan_depth).map(m=>m.text).join('\n');
  const ev=evaluate(S.book, recent, {wholeWord:S.lab.wholeWord, roll:true});
  const sys = `You are ${S.charName}, roleplaying with ${S.userName}. Stay in character, keep replies vivid but under 120 words.` +
    (ev.injection? `\n\n[World knowledge — treat as established fact, never mention this note]:\n${applyMacros(ev.injection)}` : '');
  const history=[{role:'system',content:sys}];
  S.chat.msgs.slice(-8).forEach(m=>history.push({role:m.role==='user'?'user':'assistant', content:m.text}));
  const aiMsg={role:'ai', text:'…', fired:ev.fired.map(f=>f.e.name)};
  S.chat.msgs.push(aiMsg);
  S.chat.busy=true; S.chat.elapsed=0;
  const tick=setInterval(()=>{ S.chat.elapsed++; const b=document.querySelector('.sendrow .btn.red'); if(b) b.textContent='✕ '+S.chat.elapsed+'s'; },1000);
  renderTest(); scrollChat();
  Activity.set('busy','Chatting in-world with your lore injected ('+ev.fired.length+' entries fired).');
  try{
    const reply=await Bridge.chat(history, acc=>{ aiMsg.text=acc; const boxes=document.querySelectorAll('#chatBox .bub.ai'); const last=boxes[boxes.length-1]; if(last) last.firstChild.textContent=acc; });
    aiMsg.text=(typeof reply==='string'&&reply)?reply:aiMsg.text;
    Activity.set('idle');
  }catch(e){
    aiMsg.text = e.message==='CANCELLED'? '(cancelled)' : 'Error: '+e.message;
    aiMsg.error=true;
    Activity.set(e.message==='CANCELLED'?'idle':'error', e.message);
  }
  clearInterval(tick);
  S.chat.busy=false;
  if(S.tab==='test'){ renderTest(); scrollChat(); }
}
function scrollChat(){ const p=document.getElementById('p-test'); if(p) setTimeout(()=>{ p.scrollTop=p.scrollHeight; },50); }
