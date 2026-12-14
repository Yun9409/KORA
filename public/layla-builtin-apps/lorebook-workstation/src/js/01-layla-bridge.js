/* ============================================================
   SECTION A — LAYLA BRIDGE (self-contained, offline, queued)
   Same battle-tested pattern as Dude's other apps.
   ============================================================ */
const Bridge = (() => {
  const q = []; let active = null; let cooldownUntil = 0;
  const inLayla = () => !!window.ReactNativeWebView;
  function post(cmd, data){ window.ReactNativeWebView.postMessage(JSON.stringify({cmd, data})); }
  /* A host that never answers used to wedge this queue permanently: `active`
     stayed set, so every later request queued behind it forever and the app
     just sat there doing nothing. Short host operations (file read/write,
     voice list) now carry a deadline; if it passes, the job is failed and
     the queue moves on. Chat and TTS playback deliberately get NO timeout —
     a slow local model or a long passage is normal, not a failure. */
  let activeTimer = null;
  function clearActiveTimer(){ if(activeTimer){ clearTimeout(activeTimer); activeTimer=null; } }
  function failActive(err){
    clearActiveTimer();
    const a = active; active = null;
    if(a) a.reject(err);
    pump();
  }
  function pump(){
    if(active || !q.length) return;
    const wait = cooldownUntil - Date.now();
    if(wait > 0){ setTimeout(pump, wait); return; }
    active = q.shift();
    try{
      post(active.cmd, active.data);
      if(active.timeoutMs){
        const a = active;
        activeTimer = setTimeout(()=>{
          if(active === a) failActive(new Error('TIMEOUT: the Layla host never answered "'+a.cmd+'"'));
        }, active.timeoutMs);
      }
    }
    catch(e){ failActive(e); }
  }
  function handle(ev){
    let msg; try{ msg = JSON.parse(typeof ev.data==='string'? ev.data : JSON.stringify(ev.data)); }catch(e){ return; }
    if(!msg || !msg.event || !active) return;
    const a = active;
    if(msg.event==='on_message'){ a.onDelta && a.onDelta((msg.data&&(msg.data.delta??''))||'', msg.data&&msg.data.msg); return; }
    if(msg.event==='on_message_end'){ clearActiveTimer(); active=null; a.resolve(a._acc!==undefined? a._acc : (msg.data||null)); pump(); return; }
    if(msg.event==='on_error'){ clearActiveTimer(); active=null; a.reject(new Error((msg.data&&msg.data.message)||'Bridge error')); pump(); return; }
    if(a.expect && msg.event===a.expect){ clearActiveTimer(); active=null; a.resolve(msg.data); pump(); return; }
  }
  window.addEventListener('message', handle);
  document.addEventListener('message', handle);
  function enqueue(job){ return new Promise((res,rej)=>{ job.resolve=res; job.reject=rej; q.push(job); pump(); }); }
  function chat(messages, onDelta){
    if(!inLayla()) return Promise.reject(new Error('NOT_IN_LAYLA'));
    const job = { cmd:'send_message', data: messages, _acc:'', onDelta:(d,full)=>{ job._acc = full!==undefined&&full!==null? full : job._acc + d; onDelta&&onDelta(job._acc); } };
    return enqueue(job);
  }
  function saveFile(filename, text, share){
    if(!inLayla()) return Promise.reject(new Error('NOT_IN_LAYLA'));
    let b64; try{ b64 = btoa(unescape(encodeURIComponent(text))); }catch(e){ return Promise.reject(e); }
    return enqueue({ cmd:'save_file', data:{ filename, content_base64: b64, share: !!share }, expect:'on_save_file_response', timeoutMs: 10000 });
  }
  function readFile(filename){
    if(!inLayla()) return Promise.reject(new Error('NOT_IN_LAYLA'));
    return enqueue({ cmd:'read_file', data:{ filename }, expect:'on_read_file_response', timeoutMs: 8000 }).then(d=>{
      /* Per the SDK: content_base64 is explicitly null when the file could
         not be read (most often: it simply doesn't exist yet, which is the
         normal first-run case). Treat that as a real "no file" rejection
         rather than decoding it into an empty string. */
      let b64 = d && d.content_base64;
      if(b64 === null || b64 === undefined) b64 = (d && d.content);
      if(b64 === null || b64 === undefined || b64 === '') return Promise.reject(new Error('NO_FILE: '+filename));
      const i = b64.indexOf('base64,'); if(i>-1) b64 = b64.slice(i+7);
      return decodeURIComponent(escape(atob(b64)));
    });
  }
  function getVoices(){
    if(!inLayla()) return Promise.reject(new Error('NOT_IN_LAYLA'));
    return enqueue({ cmd:'get_tts_voices', data:null, expect:'on_get_tts_voices_response', timeoutMs: 10000 }).then(d => (d && d.voices) || []);
  }
  function generateVoice(voiceId, text){
    if(!inLayla()) return Promise.reject(new Error('NOT_IN_LAYLA'));
    /* No timeout on purpose — playback of a long passage legitimately runs
       for minutes, and on_finished_speaking only arrives when it's done. */
    return enqueue({ cmd:'generate_voice', data:{ ttsVoiceId: voiceId||null, text }, expect:'on_finished_speaking' });
  }
  function stopSpeaking(){ if(!inLayla()) return; try{ post('stop_speaking', null); }catch(e){} }
  return { inLayla, chat, saveFile, readFile, getVoices, generateVoice, stopSpeaking,
    cancel(){
      /* The host has to be TOLD to stop -- otherwise it keeps generating and
         only the local side forgets about the request. Per the SDK contract
         it will still emit a terminating on_message_end/on_error afterward,
         which lands harmlessly since `active` is already cleared. */
      if(active && inLayla()){ try{ post('cancel', null); }catch(e){} }
      clearActiveTimer();
      if(active){ const a=active; active=null; a.reject(new Error('CANCELLED')); }
      q.splice(0).forEach(j=>j.reject(new Error('CANCELLED')));
      cooldownUntil = Date.now() + 1500;
      setTimeout(pump, 1500);
    }
  };
})();

/* Safe store: memory first, Layla file mirror. Raw localStorage is blocked. */
const Store = (() => {
  const mem = {}; const FILE = 'loreforge_store.json'; let loaded=false;
  async function load(){
    if(loaded) return; loaded=true;
    try{ const t = await Bridge.readFile(FILE); Object.assign(mem, JSON.parse(t)); }catch(e){}
  }
  let saveTimer=null;
  function writeNow(){
    clearTimeout(saveTimer); saveTimer=null;
    Bridge.saveFile(FILE, JSON.stringify(mem)).catch(()=>{});
  }
  function persist(){
    clearTimeout(saveTimer);
    saveTimer=setTimeout(writeNow, 400);
  }
  function flush(){ if(saveTimer) writeNow(); }
  return { load, get:(k,d)=> (k in mem)? mem[k] : d, set:(k,v)=>{ mem[k]=v; persist(); }, flush };
})();
/* Force any pending write out the moment the app is backgrounded/closed —
   don't wait on the debounce timer if the WebView is about to go away. */
document.addEventListener('visibilitychange', ()=>{ if(document.hidden) Store.flush(); });
window.addEventListener('pagehide', ()=> Store.flush());

/* AI Activity light */
const Activity = (() => {
  let state='idle', note='', secs=0, timer=null;
  function paint(){
    const btn=document.getElementById('aiLight');
    if(btn) btn.className='ai-light'+(state==='busy'?' busy':state==='error'?' error':'');
    const label=document.getElementById('aiLightLabel');
    if(label){
      label.className='ai-light-label'+(state==='busy'?' busy':state==='error'?' error':'');
      label.textContent=state==='off'?'AI offline':state==='busy'?('AI thinking… '+secs+'s'):state==='error'?'AI error':'AI idle';
    }
    const pop=document.getElementById('aiLightPop');
    if(pop && pop.classList.contains('open')) pop.innerHTML=popContent();
  }
  function popContent(){
    const txt = state==='busy'? (note||'The AI is working on your request.')
      : state==='error'? ('Something went wrong: '+(note||'unknown error'))
      : state==='off'? 'Not connected to Layla — AI features are disabled. Everything else works.'
      : 'The AI is idle and ready.';
    return `<div class="apLabel">AI Activity</div><div class="apRow"><div class="apDot ${state==='busy'?'':state==='error'?'err':'idle'}"></div><div class="apText">${esc(txt)}</div></div>`;
  }
  function set(s, n){
    state=s; note=n||'';
    clearInterval(timer); secs=0;
    if(s==='busy'){ timer=setInterval(()=>{ secs++; paint(); },1000); }
    if(s==='error'){ setTimeout(()=>{ if(state==='error') set(Bridge.inLayla()?'idle':'off'); }, 4500); }
    paint();
  }
  function toggle(ev){
    ev.stopPropagation();
    const pop=document.getElementById('aiLightPop');
    if(pop.classList.contains('open')){ pop.classList.remove('open'); return; }
    pop.innerHTML=popContent();
    pop.classList.add('open');
    const r=ev.target.closest('.ai-light,.ai-light-label').getBoundingClientRect();
    pop.style.top=(r.bottom+8)+'px';
    pop.style.left=Math.max(8, Math.min(window.innerWidth-258, r.left-80))+'px';
    setTimeout(()=>{ document.addEventListener('click', function h(){ pop.classList.remove('open'); document.removeEventListener('click',h); }); },0);
  }
  return { set, toggle };
})();
