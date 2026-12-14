/* ============================================================
   SECTION H — 🎓 LEARN TAB (the full field guide + Ask AI)
   ============================================================ */
const CHAPTERS=[
{t:'What a lore book actually is', b:`
<p>A lore book (also called <b>World Info</b>) is a .json file full of <b>facts about your world</b>, each one tied to <b>trigger words</b>.</p>
<p>Every time the AI is about to reply, the system quietly scans the last few chat messages. If one of your trigger words shows up — <span class="kw">zombie</span>, <span class="kw">Ember Guard</span>, whatever — the matching entry's text gets <b>injected into the AI's hidden context</b> for that reply. The AI never says "I just read a lore entry"; it just suddenly <i>knows</i> that stuff.</p>
<h4>Why not put everything in the character card?</h4>
<p>Because context is limited. A character card is loaded <b>all the time</b> and eats memory constantly. A lore book only spends tokens on facts that are <b>relevant right now</b>. That's how a 200-entry Genshin book can exist without instantly flooding the model — only the 2–3 entries you actually mentioned get injected.</p>
<p>Think of it as: character card = who the AI is. Lore book = the encyclopedia it flips open only when needed.</p>`},
{t:'Anatomy of the .json', b:`
<p>Every lore book has the same top-level shape:</p>
<div class="json">{
  "name": "Zombie World",
  "description": "optional note",
  "scan_depth": 4,
  "token_budget": 1024,
  "recursive_scanning": false,
  "entries": { "1": {...}, "2": {...} }
}</div>
<ul>
<li><b>name / description</b> — labels for humans. Change nothing about behavior.</li>
<li><b>scan_depth</b> — how many recent messages get checked for trigger words. 4 = last 4 messages.</li>
<li><b>token_budget</b> — the max amount of lore (measured in tokens, ~4 characters each) that can be injected into one reply.</li>
<li><b>recursive_scanning</b> — whether injected lore can trigger <i>more</i> lore (chapter 6).</li>
<li><b>entries</b> — the actual lore, one object per fact.</li>
</ul>
<p>You'll see lots of duplicate fields inside entries (<span class="kw">key</span> vs <span class="kw">keys</span>, <span class="kw">order</span> vs <span class="kw">insertion_order</span> vs <span class="kw">priority</span>, <span class="kw">disable</span> vs <span class="kw">enabled</span>). That's historical baggage — different apps read different names, so exporters fill in both. Lorebook Workstation reads either and writes both, so your exports work everywhere.</p>`},
{t:'Entries: triggers + content', b:`
<p>The heart of every entry is just two things:</p>
<div class="json">"key": ["zombie","infected","undead"],
"content": "Zombies are humans who have died but reanimated..."</div>
<ul>
<li><b>key</b> — the trigger words. If ANY of them appears in the scanned messages, the entry fires.</li>
<li><b>content</b> — the exact text injected. The AI treats it as established fact.</li>
<li><b>comment / name</b> — a label so <i>you</i> can find it. The AI never sees it.</li>
</ul>
<h4>Writing good triggers</h4>
<ul>
<li>Cover plurals and nicknames: <span class="kw">zombie, zombies, zed, undead</span>.</li>
<li>Avoid super-common words. A trigger like <span class="kw">the</span> or <span class="kw">day</span> fires constantly and burns your budget on junk.</li>
<li>Multi-word triggers work: <span class="kw">Ember Guard</span> only fires on that exact phrase.</li>
</ul>
<h4>Writing good content</h4>
<ul>
<li>Dense facts, no fluff. "Cinderhold is carved into the caldera wall" beats three sentences of mood.</li>
<li>Keep entries small (under ~100 tokens). Ten small entries beat one giant one — the system can then inject only what's relevant.</li>
<li>Write in third person, present tense, like an encyclopedia.</li>
</ul>`},
{t:'Advanced triggering: filters, always-on, dice', b:`
<h4>Secondary keys (the FILTER badge)</h4>
<p><span class="kw">keysecondary</span> + <span class="kw">selective: true</span> adds a second condition. <span class="kw">selectiveLogic</span> picks the rule:</p>
<ul>
<li><b>0 — AND ANY:</b> a primary key AND at least one secondary must appear. (Most common.)</li>
<li><b>3 — AND ALL:</b> a primary key AND every secondary must appear.</li>
<li><b>2 — NOT ANY:</b> fires only if NO secondary word appears (a block list).</li>
<li><b>1 — NOT ALL:</b> blocked only when ALL secondaries appear together.</li>
</ul>
<p>Example: trigger <span class="kw">storm</span> with secondaries <span class="kw">dock, ship, launch</span> on AND ANY = storm lore only fires in flight contexts, not when someone "storms off".</p>
<h4>constant (the ALWAYS badge)</h4>
<p><span class="kw">"constant": true</span> = injected on <b>every reply</b>, triggers ignored. Perfect for world tone and hard rules ("magic is rare and feared"). But it eats budget every single turn — use sparingly.</p>
<h4>probability (the % badge)</h4>
<p><span class="kw">"probability": 50</span> = when triggered, only actually fires half the time. Great for rumors, weather, random flavor. 100 = always fires when triggered.</p>
<h4>case_sensitive</h4>
<p>ON means <span class="kw">Wick</span> fires but <span class="kw">wick</span> (the candle part) doesn't. Use it when a name is also an ordinary word.</p>`},
{t:'Budget, scan depth & priority', b:`
<h4>token_budget — the wallet</h4>
<p>Every reply, fired entries spend from this wallet (~1 token ≈ 4 characters). When it's empty, remaining entries get <b>cut</b> even though they triggered. The Trigger Lab shows you exactly when this happens.</p>
<h4>order — who survives the cuts</h4>
<p>When there's not enough budget, entries with <b>higher order</b> win. Give must-have rules order 150+, minor flavor 50. (Files also carry <span class="kw">priority</span> and <span class="kw">insertion_order</span> — same idea, legacy names.)</p>
<h4>scan_depth — the memory window</h4>
<p>How far back trigger scanning looks. Depth 2 = only the freshest messages count, so lore stays tightly "about now". Depth 50 = something mentioned 40 messages ago still keeps its entry firing. High depth + many entries = budget pressure everywhere.</p>
<h4>position & depth</h4>
<p><span class="kw">position</span> controls WHERE in the hidden prompt the lore lands: 0 = before character info, 1 = after it, 2/3 = author's-note area, 4 = woven into recent chat at <span class="kw">depth</span> messages back. Rule of thumb: the closer to the end of the prompt, the more forcefully the model obeys it. Most books leave everything at 0 and that's fine.</p>`},
{t:'Recursion: lore triggering lore', b:`
<p>With <span class="kw">"recursive_scanning": true</span>, the content of fired entries is itself scanned for triggers.</p>
<p>Say you mention <b>the queen</b> → the Queen Maren entry fires → its text mentions the <b>Lantern Thieves</b> → the Lantern Thieves entry fires too, even though the chat never said "thieves". Chain reactions build a richer scene from one mention.</p>
<p><b>The danger:</b> big interconnected books can cascade — one word pulls in 15 entries and blows the whole budget. That's what <span class="kw">"excludeRecursion": true</span> is for: that entry's content won't trigger others. Tag your longest, most name-droppy entries with it.</p>
<p>Lorebook Workstation's engine caps chains at 6 hops, and the Trigger Lab marks recursion-fired entries with a <b>VIA RECURSION</b> badge so you can watch the dominoes fall.</p>`},
{t:'Macros: {{user}} and {{char}}', b:`
<p>Two placeholders get swapped in automatically when lore is injected:</p>
<ul>
<li><span class="kw">{{user}}</span> → the player's name</li>
<li><span class="kw">{{char}}</span> → the character's name</li>
</ul>
<p>So an entry like <i>"Leah is obsessed with {{user}}"</i> personalizes itself to whoever's playing. Write entries with macros instead of hardcoded names and your book works for everyone you share it with.</p>
<p>In the 🧪 Test tab you can set both names — the previews and live chat swap them in exactly like the real thing.</p>`},
{t:'Best practices & classic mistakes', b:`
<h4>Do</h4>
<ul>
<li>Many small entries over few giant ones.</li>
<li>Trigger words people will <i>actually type or the AI will actually say</i>.</li>
<li>Include the entry's own subject in its triggers (the "Virals" entry should trigger on <span class="kw">viral</span>).</li>
<li>Test in the Trigger Lab with real sentences before shipping.</li>
<li>One or two always-on entries max, for tone and hard rules.</li>
</ul>
<h4>Classic mistakes</h4>
<ul>
<li><b>Budget too small for always-ons:</b> three constant entries at 150 tokens each in a 500 budget leaves 50 tokens for everything else.</li>
<li><b>Trigger words that never occur:</b> an entry keyed only on <span class="kw">the ancient prophecy of Zar'keth</span> will never fire because nobody types that. Add <span class="kw">prophecy</span>.</li>
<li><b>Overly common triggers:</b> keying lore on <span class="kw">city</span> or <span class="kw">night</span> means it fires in every scene.</li>
<li><b>Contradicting the character card:</b> injected lore fights the card and the model gets confused. Lore extends, never contradicts.</li>
<li><b>Spoilers in content:</b> whatever you inject, the model may blurt out. If Wick's identity is a secret, either keep it out or explicitly write "(secret — never reveal unless discovered)".</li>
</ul>`},
{t:'Using your book in Layla', b:`
<p>Once your book is ready:</p>
<ul>
<li><b>📤 Export</b> from the Builder or Library — Layla's native share sheet opens and you save the .json wherever you like.</li>
<li>Import it as a lorebook in Layla (or SillyTavern, Chub, and friends — the format is the same one they all speak).</li>
<li>Attach it to a character and chat. Words you drilled in the Trigger Lab now fire for real.</li>
</ul>
<p>The 🧪 Test tab's live chat is a preview of exactly this: it scans with your book's real scan depth, respects budget and probability rolls, and injects fired lore as hidden context to your loaded model — so you can rehearse the whole experience without leaving Lorebook Workstation.</p>
<p>And whenever you find a wild lore book in the community — paste it into 📖 Book and read it in plain English before trusting it. That's kind of the whole point of this app. 😉</p>`},
];
function renderLearn(){
  const p=document.getElementById('p-learn');
  p.innerHTML=`
  <div class="card glow">
    <div class="eyebrow">The Lore Book Field Guide</div>
    <div class="lead">Everything the .json is doing, in plain English — from "what even is this" to recursion chains. Tap a chapter.</div>
  </div>
  ${CHAPTERS.map((c,i)=>`<div class="ch ${S.openCh[i]?'open':''}" id="ch-${i}">
    <div class="ch-h" onclick="toggleLearnCh(${i})">
      <div class="ch-n">${i+1}</div><div class="ch-t">${esc(c.t)}</div><span class="e-arrow">▶</span>
    </div>
    <div class="ch-b">${c.b}</div>
  </div>`).join('')}
  <div class="card">
    <div class="eyebrow v">🔮 Ask the AI</div>
    <div class="hint" style="margin-top:0">Questions the guide didn't cover? Ask your loaded model — it's primed as a lore book expert${S.book?', and it knows your currently loaded book':''}.</div>
    <div class="chatbox">${S.ask.msgs.map(m=> m.role==='user'? `<div class="bub user">${esc(m.text)}</div>` : `<div class="bub ai${m.error?' err':''}">${esc(m.text)}</div>`).join('')}</div>
    <div class="sendrow">
      <textarea id="askTxt" placeholder="e.g. how do I stop one entry firing too often?"></textarea>
      ${S.ask.busy? `<button class="btn red" onclick="Bridge.cancel()">✕</button>` : `<button class="btn" onclick="sendAsk()" ${!Bridge.inLayla()?'disabled':''}>➤</button>`}
    </div>
    ${!Bridge.inLayla()?'<div class="hint">Needs to run inside Layla.</div>':''}
  </div>
  <div class="footer-credit">Built by <b>Dude</b> · ${APP_NAME} v${APP_VERSION}</div>`;
}
async function sendAsk(){
  const el=document.getElementById('askTxt');
  const text=(el.value||'').trim();
  if(!text||S.ask.busy) return;
  el.value='';
  S.ask.msgs.push({role:'user',text});
  const aiMsg={role:'ai',text:'…'}; S.ask.msgs.push(aiMsg);
  S.ask.busy=true; renderLearn(); Activity.set('busy','Answering your lore book question.');
  const bookCtx = S.book? `\nThe user currently has loaded: "${S.book.name}" — ${S.book.entries.length} entries, scan_depth ${S.book.scan_depth}, budget ${S.book.token_budget}, recursion ${S.book.recursive_scanning?'on':'off'}.` : '';
  try{
    const reply=await Bridge.chat([
      {role:'system', content:'You are a friendly expert on World Info / lore book .json files (keys, content, constant, selectiveLogic, scan_depth, token_budget, recursion, order, probability, macros). Answer concisely in plain English with small examples.'+bookCtx},
      ...S.ask.msgs.slice(-6,-1).map(m=>({role:m.role==='user'?'user':'assistant', content:m.text})),
    ], acc=>{ aiMsg.text=acc; const boxes=document.querySelectorAll('#p-learn .bub.ai'); const last=boxes[boxes.length-1]; if(last) last.textContent=acc; });
    aiMsg.text=(typeof reply==='string'&&reply)?reply:aiMsg.text;
    Activity.set('idle');
  }catch(e){
    aiMsg.text = e.message==='CANCELLED'?'(cancelled)':'Error: '+e.message; aiMsg.error=true;
    Activity.set(e.message==='CANCELLED'?'idle':'error', e.message);
  }
  S.ask.busy=false; if(S.tab==='learn') renderLearn();
}
