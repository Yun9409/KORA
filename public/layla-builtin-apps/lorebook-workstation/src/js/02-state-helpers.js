/* ============================================================
   SECTION B — STATE + HELPERS
   ============================================================ */
const APP_NAME = 'Lorebook Workstation';
const APP_VERSION = '1.9.5';
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const estTok = s => Math.ceil(String(s||'').length/4);
const rxEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const uidGen = () => 'e'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);

const S = {
  tab:'book',
  book:null, dirty:false,
  charName: '{{char}}', userName: '{{user}}',
  lab:{ text:'', wholeWord:true, result:null },
  chat:{ msgs:[], busy:false, elapsed:0 },
  openEntries:{}, openCh:{}, editingId:null,
  aiSummary:null, aiSumBusy:false,
  ask:{ msgs:[], busy:false },
  assistant:{ msgs:[], busy:false, elapsed:0 },
  aiImportBusy:false,
  undoStack:[],
  entryFilter:'', entryShowAll:false,
};

/* ---------- lore book normalization ----------
   Accepts the standard World Info / Chub / SillyTavern format
   (entries as an object keyed by id) and normalizes to a clean
   internal shape. Export rebuilds the full compatible JSON. */
/* ---------- macro standardization ----------
   Different lore book sources spell the same two placeholders differently:
   {{User}}, {{USER}}, <user>, [user]  →  always becomes {{user}}
   {{Char}}, {{Bot}}, {{Character}}, <bot>, <char>  →  always becomes {{char}}
   Runs on every import so the whole library ends up speaking one format,
   no matter where a book came from. Returns {text, fixes}. */
function standardizeMacros(text){
  if(!text) return {text:text||'', fixes:0};
  let fixes=0;
  const bump=(m)=>{ fixes++; return m; };
  let out=String(text)
    .replace(/\{\{\s*user\s*\}\}/gi, ()=>bump('{{user}}'))
    .replace(/<\s*user\s*>/gi, ()=>bump('{{user}}'))
    .replace(/\[\s*user\s*\]/gi, ()=>bump('{{user}}'))
    .replace(/\{\{\s*(char|bot|character)\s*\}\}/gi, ()=>bump('{{char}}'))
    .replace(/<\s*(char|bot|character)\s*>/gi, ()=>bump('{{char}}'))
    .replace(/\[\s*(char|bot|character)\s*\]/gi, ()=>bump('{{char}}'));
  return {text:out, fixes};
}
function normalizeBook(raw){
  if(!raw || typeof raw!=='object') throw new Error('Not a JSON object');
  let entriesRaw = raw.entries;
  if(Array.isArray(entriesRaw)){ const o={}; entriesRaw.forEach((e,i)=>o[i]=e); entriesRaw=o; }
  if(!entriesRaw || typeof entriesRaw!=='object') throw new Error('No "entries" found — this doesn\'t look like a lore book');
  let macroFixes=0;
  const entries = Object.keys(entriesRaw).map((k,i)=>{
    const e = entriesRaw[k]||{};
    const keys = (e.key && e.key.length? e.key : (e.keys||[])).map(String).filter(Boolean);
    const sec = (e.keysecondary && e.keysecondary.length? e.keysecondary : (e.secondary_keys||[])).map(String).filter(Boolean);
    const std = standardizeMacros(e.content||''); macroFixes += std.fixes;
    return {
      id: uidGen(),
      name: String(e.name || e.comment || ('Entry '+(i+1))),
      keys, secondary: sec,
      logic: Number(e.selectiveLogic ?? (e.extensions&&e.extensions.selectiveLogic) ?? 0)||0,
      content: std.text,
      constant: !!e.constant,
      selective: e.selective!==false,
      probability: (e.useProbability===false)? 100 : Math.max(0,Math.min(100, Number(e.probability ?? 100))),
      order: Number(e.order ?? e.insertion_order ?? e.priority ?? 100)||0,
      position: Number(e.position ?? 0)||0,
      enabled: (e.enabled!==undefined)? !!e.enabled : !e.disable,
      caseSensitive: !!e.case_sensitive,
      excludeRecursion: !!e.excludeRecursion || !!(e.extensions&&e.extensions.excludeRecursion),
      depth: Number(e.depth ?? (e.extensions&&e.extensions.depth) ?? 4)||4,
    };
  });
  const descStd = standardizeMacros(raw.description||''); macroFixes += descStd.fixes;
  return {
    name: String(raw.name||'Untitled Lore Book'),
    description: descStd.text,
    scan_depth: Math.max(1, Number(raw.scan_depth||4)||4),
    token_budget: Math.max(50, Number(raw.token_budget||500)||500),
    recursive_scanning: !!raw.recursive_scanning,
    __macroFixes: macroFixes,
    entries,
  };
}

function exportBook(b){
  const entries={};
  b.entries.forEach((e,i)=>{
    const uid=i+1;
    entries[String(uid)] = {
      uid, key:[...e.keys], keysecondary:[...e.secondary], comment:e.name, content:e.content,
      constant:e.constant, selective:e.selective, selectiveLogic:e.logic, order:e.order,
      position:e.position, disable:!e.enabled, addMemo:true, excludeRecursion:e.excludeRecursion,
      probability:e.probability, displayIndex:i, useProbability:true,
      secondary_keys:[...e.secondary], keys:[...e.keys], id:uid, priority:e.order,
      insertion_order:e.order, enabled:e.enabled, name:e.name,
      extensions:{ depth:e.depth, weight:10, addMemo:true, displayIndex:i, useProbability:true,
        characterFilter:null, excludeRecursion:e.excludeRecursion, probability:e.probability, selectiveLogic:e.logic },
      case_sensitive:e.caseSensitive, depth:e.depth, characterFilter:null,
    };
  });
  return { name:b.name, description:b.description, is_creation:false, scan_depth:b.scan_depth,
    token_budget:b.token_budget, recursive_scanning:b.recursive_scanning, extensions:{}, entries };
}

/* ---------- trigger engine ----------
   Faithful simplified World Info matching:
   - constant entries always activate
   - primary keys: whole-word (toggleable), case per entry
   - secondary keys via selectiveLogic: 0 AND ANY · 1 NOT ALL · 2 NOT ANY · 3 AND ALL
   - probability roll (optional; the Lab shows odds instead of rolling)
   - token budget cap in activation order (higher order first)
   - recursive scanning with excludeRecursion respected           */
function matchKeys(keys, text, cs, wholeWord){
  const hay = cs? text : text.toLowerCase();
  const hits=[];
  for(const k of keys){
    if(!k) continue;
    const needle = cs? k : k.toLowerCase();
    let hit=false;
    if(wholeWord && /^[\w' -]+$/.test(k)){
      hit = new RegExp('(^|[^\\w])'+rxEsc(needle)+'([^\\w]|$)','u').test(hay);
    } else {
      hit = hay.includes(needle);
    }
    if(hit) hits.push(k);
  }
  return hits;
}
function secondaryVerdict(e, text, wholeWord){
  if(!e.selective || !e.secondary.length) return {ok:true, why:null};
  const hits = matchKeys(e.secondary, text, e.caseSensitive, wholeWord);
  const L=e.logic;
  if(L===0) return {ok:hits.length>0, why: hits.length? ('secondary word present: '+hits.join(', ')) : 'needs one of its secondary words too — none found'};
  if(L===3) return {ok:hits.length===e.secondary.length, why: hits.length===e.secondary.length? 'all secondary words present' : 'needs ALL secondary words — missing some'};
  if(L===2) return {ok:hits.length===0, why: hits.length? ('blocked — secondary word present: '+hits.join(', ')) : 'no blocking words present'};
  if(L===1) return {ok:hits.length<e.secondary.length, why: hits.length===e.secondary.length? 'blocked — ALL blocking words present' : 'not all blocking words present'};
  return {ok:true, why:null};
}
function evaluate(book, scanText, opts){
  opts=opts||{};
  const wholeWord = opts.wholeWord!==false;
  const roll = !!opts.roll;
  const fired=[], skipped=[];
  const text=String(scanText||'');
  for(const e of book.entries){
    if(!e.enabled){ skipped.push({e, reason:'entry is switched off'}); continue; }
    if(e.constant){
      fired.push({e, matched:['(always on)'], recursion:false});
      continue;
    }
    if(!e.keys.length){ skipped.push({e, reason:'no trigger words set'}); continue; }
    const hits = matchKeys(e.keys, text, e.caseSensitive, wholeWord);
    if(!hits.length){ skipped.push({e, reason:'none of its trigger words appear'}); continue; }
    const sv = secondaryVerdict(e, text, wholeWord);
    if(!sv.ok){ skipped.push({e, reason:sv.why}); continue; }
    if(e.probability<100 && roll && Math.random()*100>=e.probability){
      skipped.push({e, reason:'lost its '+e.probability+'% chance roll this time'}); continue;
    }
    fired.push({e, matched:hits, recursion:false, secWhy:sv.why});
  }
  /* recursion: content of fired entries can trigger more entries */
  if(book.recursive_scanning){
    let added=true; let guard=0;
    while(added && guard++<6){
      added=false;
      const recText = fired.filter(f=>!f.e.excludeRecursion).map(f=>f.e.content).join('\n');
      if(!recText) break;
      for(const e of book.entries){
        if(!e.enabled || e.constant || !e.keys.length) continue;
        if(fired.some(f=>f.e.id===e.id)) continue;
        const hits = matchKeys(e.keys, recText, e.caseSensitive, wholeWord);
        if(!hits.length) continue;
        const sv = secondaryVerdict(e, recText+'\n'+text, wholeWord);
        if(!sv.ok) continue;
        if(e.probability<100 && roll && Math.random()*100>=e.probability) continue;
        const idx = skipped.findIndex(s=>s.e.id===e.id); if(idx>-1) skipped.splice(idx,1);
        fired.push({e, matched:hits, recursion:true});
        added=true;
      }
    }
  }
  /* budget: higher order = more important = kept first */
  fired.sort((a,b)=> b.e.order - a.e.order);
  let used=0; const kept=[], cut=[];
  for(const f of fired){
    const t=estTok(f.e.content);
    if(used+t<=book.token_budget){ used+=t; kept.push(f); }
    else cut.push(f);
  }
  cut.forEach(f=>skipped.push({e:f.e, reason:'triggered, but the token budget was already full (raise the budget or shorten entries)'}));
  const injection = kept.map(f=>f.e.content).join('\n\n');
  return { fired:kept, cut, skipped, used, budget:book.token_budget, injection };
}
function applyMacros(text){
  return String(text||'').replace(/\{\{user\}\}/gi, S.userName).replace(/\{\{char\}\}/gi, S.charName);
}

/* ---------- built-in sample books (original content by Dude) ---------- */
function mkEntry(o){ return Object.assign({ id:uidGen(), name:'', keys:[], secondary:[], logic:0, content:'',
  constant:false, selective:true, probability:100, order:100, position:0, enabled:true,
  caseSensitive:false, excludeRecursion:false, depth:4 }, o); }
const SAMPLES = [
  { name:'Emberfall Kingdom', description:'A small original fantasy world — great first book to poke at.',
    scan_depth:4, token_budget:600, recursive_scanning:true,
    entries:[
      mkEntry({name:'Emberfall', keys:['Emberfall','the kingdom','capital city'], content:'Emberfall is a mountain kingdom built around a dormant volcano. Its capital, Cinderhold, is carved directly into the caldera wall. Known for glasswork, hot springs, and the Ember Guard.'}),
      mkEntry({name:'The Ember Guard', keys:['Ember Guard','guards','soldiers'], content:'The Ember Guard are Emberfall\'s elite soldiers. They wear obsidian-scale armor and carry glass-bladed spears. Fiercely loyal to Queen Maren. Commoners salute them by touching two fingers to the brow.'}),
      mkEntry({name:'Queen Maren', keys:['Maren','the queen','her majesty'], content:'Queen Maren rules Emberfall. Age 41, silver-streaked black hair, a burn scar on her left hand from the Night of Cinders. Pragmatic, dry-humored, secretly funds the Lantern Thieves to keep tabs on the nobility.'}),
      mkEntry({name:'Lantern Thieves', keys:['Lantern Thieves','thieves guild','lantern'], content:'The Lantern Thieves are Emberfall\'s thieves guild. They mark safe houses with a single blue lantern. Their code: never steal from anyone poorer than yourself. Led by a masked figure called Wick.'}),
      mkEntry({name:'Wick', keys:['Wick'], secondary:['thief','thieves','lantern','guild','mask'], logic:0, content:'Wick is the masked leader of the Lantern Thieves. Nobody knows Wick\'s face or true name. Speaks in a low whisper, always seems to know more than they should. (Secretly reports to Queen Maren.)', probability:100}),
      mkEntry({name:'Night of Cinders', keys:['Night of Cinders','the eruption','cinders'], content:'The Night of Cinders was a partial volcanic eruption 20 years ago that destroyed the old palace. Queen Maren, then a princess, pulled dozens from the ash. The volcano has been silent since — most believe too silent.'}),
      mkEntry({name:'World tone (always on)', keys:[], constant:true, order:200, content:'Setting tone: warm-lit fantasy with political intrigue. Fire and glass imagery is common. Magic is rare, distrusted, and tied to volcanic heat.'}),
    ]},
  { name:'Rust Harbor (Sci-Fi)', description:'A gritty little spaceport — shows off secondary keys and probability.',
    scan_depth:4, token_budget:500, recursive_scanning:false,
    entries:[
      mkEntry({name:'Rust Harbor', keys:['Rust Harbor','the station','spaceport'], content:'Rust Harbor is a decaying orbital spaceport above the gas giant Veles. Half the docking arms are condemned. Population 12,000 — smugglers, refinery crews, and people avoiding questions.'}),
      mkEntry({name:'Dockmaster Iva', keys:['Iva','dockmaster'], content:'Dockmaster Iva runs Rust Harbor\'s traffic from a chair welded to the control tower floor. Cybernetic left eye, endless supply of terrible coffee. Nothing docks without her knowing.'}),
      mkEntry({name:'The Undertow', keys:['Undertow','lower decks','down below'], content:'The Undertow is Rust Harbor\'s lawless lower deck ring. No cameras, no patrols. Barter economy. The unofficial rule: whatever happens in the Undertow stays there.'}),
      mkEntry({name:'Veles storms', keys:['storm','storms','Veles'], secondary:['dock','ship','flight','launch','landing'], logic:0, content:'Veles\' magnetic storms ground all traffic for hours at a time. Storm warnings are broadcast as three long klaxon blasts. Old-timers can feel them coming in their implants.'}),
      mkEntry({name:'Rumor mill', keys:['rumor','gossip','heard'], probability:50, content:'Current dockside rumor (may or may not be true): a derelict colony ship was spotted drifting into Veles\' shadow with its beacon still pinging in an extinct naval code.'}),
    ]},
];
