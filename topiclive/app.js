"use strict";
/* TopicLive — guest-first live topic rooms.
   Production: Supabase Postgres + Realtime + Storage (see supabase-schema.sql).
   Demo mode (config not filled): clearly labelled, simulated data, local only. */

const CATEGORIES = ["Trending","Politics","Creators","Cricket","Movies","Tech","Business","Life","Study"];
const STARTER_TOPICS = [
  {title:"Should Donald Trump be America's president again?", category:"Politics"},
  {title:"Narendra Modi — best PM India has had, or not?", category:"Politics"},
  {title:"Should rich people pay much more tax?", category:"Politics"},
  {title:"Love marriage vs arranged marriage — which works better?", category:"Life"},
  {title:"Should creators get paid per view?", category:"Creators"},
  {title:"India vs Australia — who is the better cricket team right now?", category:"Cricket"}
];
const GIF_STICKERS = ["🔥","😂","❤️","👏","😮","🤔","💯","🙌","😡","🎉"];
const BASE_LIFE_MIN = 120; // new topic lives 2 hours; crowd extends it (server RPC)

const cfg = window.LIVE_TOPICS_CONFIG || {};
const DEMO = !cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("PASTE_");
const sb = DEMO ? null : window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

const $ = id => document.getElementById(id);
const state = {
  nickname: localStorage.getItem("lt_nickname") || "",
  guestId: localStorage.getItem("lt_guest_id") || (()=>{const v=crypto.randomUUID();localStorage.setItem("lt_guest_id",v);return v;})(),
  topics: [], messages: [], currentTopic: null, replyTo: null,
  category: "Trending", search: "", joined: new Set(),
  presenceCounts: {}, roomChannel: null, homeChannel: null, demoTimers: []
};

function toast(text){ const t=$("toast"); t.textContent=text; t.classList.remove("hidden"); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.add("hidden"),3200); }
function esc(s){ const d=document.createElement("div"); d.textContent=s??""; return d.innerHTML; }
function fmtLeft(ms){
  if(ms<=0) return "ended";
  const m=Math.floor(ms/60000), h=Math.floor(m/60);
  return h>0 ? `ends in ${h}h ${m%60}m` : `ends in ${m}m ${Math.floor(ms%60000/1000)}s`;
}
function lifePct(t){
  const total = new Date(t.expires_at)-new Date(t.created_at);
  const left = new Date(t.expires_at)-Date.now();
  return Math.max(0, Math.min(100, total>0 ? left/total*100 : 0));
}

/* ---------- nickname (guest, no signup) ---------- */
function requireNickname(cb){
  if(state.nickname){ cb && cb(); return; }
  const previousNickname = localStorage.getItem("lt_nickname") || "";
  $("nickModal").classList.remove("hidden");
  const closeWithoutJoining = () => {
    state.nickname = previousNickname;
    $("nickModal").classList.add("hidden"); renderNick();
  };
  $("nickBack").onclick = closeWithoutJoining;
  $("nickModal").onclick = e => { if(e.target === $("nickModal")) closeWithoutJoining(); };
  $("nickSave").onclick = () => {
    const v = $("nickInput").value.trim().slice(0,24);
    if(!v){ toast("Pick a nickname first"); return; }
    state.nickname = v; localStorage.setItem("lt_nickname", v);
    $("nickModal").classList.add("hidden"); renderNick(); cb && cb();
  };
}
function renderNick(){ $("nickBtn").textContent = state.nickname ? "@"+state.nickname : "Join"; }
$("nickBtn").onclick = () => { $("nickInput").value = state.nickname; state.nickname=""; requireNickname(); };

/* ---------- home ---------- */
function renderChips(){
  $("categoryChips").innerHTML = CATEGORIES.map(c =>
    `<button class="chip ${c===state.category?"active":""}" data-cat="${c}">${c}</button>`).join("");
  document.querySelectorAll(".chip").forEach(b => b.onclick = () => { state.category=b.dataset.cat; renderChips(); renderTopics(); });
}
function visibleTopics(){
  const now = Date.now();
  return state.topics
    .filter(t => new Date(t.expires_at) > now)
    .filter(t => state.category==="Trending" || t.category===state.category)
    .filter(t => !state.search || t.title.toLowerCase().includes(state.search))
    .sort((a,b) => (state.presenceCounts[b.id]||0)-(state.presenceCounts[a.id]||0) || new Date(b.last_activity_at)-new Date(a.last_activity_at));
}
function renderTopics(){
  const list = visibleTopics();
  $("emptyHome").classList.toggle("hidden", list.length>0);
  $("topicList").innerHTML = list.map((t,i) => `
    <article class="topic-card ${i===0 && state.category==="Trending" ? "hot":""}" data-id="${t.id}">
      <span class="topic-cat">${esc(t.category).toUpperCase()}</span>
      <div class="topic-title">${esc(t.title)}</div>
      ${t.last_message ? `<div class="topic-preview">${esc(t.last_message)}</div>` : ""}
      <div class="topic-meta">
        <span class="live-count"><span class="live-dot"></span> ${state.presenceCounts[t.id]||0} live</span>
        <span class="timer" data-expires="${t.expires_at}">${fmtLeft(new Date(t.expires_at)-Date.now())}</span>
        <span class="join-pill">Join live</span>
      </div>
      <div class="life-bar"><div style="width:${lifePct(t)}%"></div></div>
    </article>`).join("");
  document.querySelectorAll(".topic-card").forEach(c => c.onclick = () => openTopic(c.dataset.id));
}
$("searchInput").oninput = e => { state.search = e.target.value.trim().toLowerCase(); renderTopics(); };

/* ---------- create topic ---------- */
$("createBtn").onclick = () => requireNickname(() => {
  $("topicCategoryInput").innerHTML = CATEGORIES.filter(c=>c!=="Trending").map(c=>`<option>${c}</option>`).join("");
  $("createModal").classList.remove("hidden"); $("topicTitleInput").focus();
});
$("createCancel").onclick = () => $("createModal").classList.add("hidden");
$("topicCreateSave").onclick = async () => {
  const title = $("topicTitleInput").value.trim();
  if(title.length < 8){ toast("Write a clear topic (8+ characters)"); return; }
  const category = $("topicCategoryInput").value;
  $("createModal").classList.add("hidden"); $("topicTitleInput").value="";
  if(DEMO){
    const t = demoTopic(title, category, state.nickname, 1);
    state.topics.unshift(t); renderTopics(); openTopic(t.id); return;
  }
  const {data, error} = await sb.from("topics")
    .insert({title, category, creator_nickname: state.nickname, creator_guest_id: state.guestId})
    .select().single();
  if(error){ toast("Could not create topic. Try again."); return; }
  state.topics.unshift(data); renderTopics(); openTopic(data.id);
};

/* ---------- room ---------- */
async function openTopic(id){
  requireNickname(async () => {
    const t = state.topics.find(x => String(x.id)===String(id));
    if(!t) return;
    state.currentTopic = t; state.joined.add(t.id); state.replyTo = null;
    $("homeView").classList.add("hidden"); $("roomView").classList.remove("hidden");
    $("backBtn").classList.remove("hidden");
    $("roomTitle").textContent = t.title;
    $("roomCreator").textContent = "by @"+(t.creator_nickname||"guest");
    history.replaceState(null,"","#topic="+encodeURIComponent(t.id));
    await loadMessages(); updateRoomHead(); subscribeRoom(); trackPresence();
    $("msgInput").focus();
  });
}
function closeTopic(){
  state.currentTopic = null;
  if(state.roomChannel){ sb && sb.removeChannel(state.roomChannel); state.roomChannel=null; }
  state.demoTimers.forEach(clearInterval); state.demoTimers=[];
  $("roomView").classList.add("hidden"); $("homeView").classList.remove("hidden");
  $("backBtn").classList.add("hidden"); history.replaceState(null,"","#");
  renderTopics();
}
$("backBtn").onclick = closeTopic;
$("endedHome").onclick = closeTopic;
$("shareBtn").onclick = async () => {
  const url = location.href;
  if(navigator.share){ try{ await navigator.share({title: state.currentTopic.title, url}); }catch(e){} }
  else { await navigator.clipboard.writeText(url); toast("Topic link copied"); }
};
function updateRoomHead(){
  const t = state.currentTopic; if(!t) return;
  const left = new Date(t.expires_at)-Date.now();
  $("roomCount").textContent = (state.presenceCounts[t.id]||0)+" live";
  $("roomTimer").textContent = fmtLeft(left);
  $("lifeFill").style.width = lifePct(t)+"%";
  const ended = left<=0;
  $("endedBar").classList.toggle("hidden", !ended);
  $("composer").classList.toggle("hidden", ended);
  if(ended && state.joined.has(t.id)) toast("This topic has ended");
}
async function loadMessages(){
  const t = state.currentTopic;
  if(DEMO){ state.messages = t._messages || []; renderMessages(); return; }
  const {data} = await sb.from("messages").select("*").eq("topic_id", t.id)
    .order("created_at",{ascending:true}).limit(200);
  state.messages = data || []; renderMessages();
}
function renderMessages(){
  $("chatBox").innerHTML = state.messages.map(m => `
    <div class="msg ${m.guest_id===state.guestId?"me":""}">
      <span class="who">${esc(m.nickname)}</span>
      ${m.reply_quote ? `<div class="quote">${esc(m.reply_quote)}</div>` : ""}
      ${m.body ? esc(m.body) : ""}
      ${m.image_url ? `<img src="${esc(m.image_url)}" alt="picture" loading="lazy">` : ""}
      ${m.gif_url ? `<img src="${esc(m.gif_url)}" alt="GIF" loading="lazy">` : ""}
      <div class="actions"><button data-reply="${m.id}">Reply</button></div>
    </div>`).join("");
  document.querySelectorAll("[data-reply]").forEach(b => b.onclick = () => {
    const m = state.messages.find(x => String(x.id)===b.dataset.reply);
    state.replyTo = m;
    $("replyQuote").textContent = m.nickname+": "+(m.body||"📷 picture");
    $("replyBar").classList.remove("hidden"); $("msgInput").focus();
  });
  $("chatBox").scrollTop = $("chatBox").scrollHeight;
}
$("replyCancel").onclick = () => { state.replyTo=null; $("replyBar").classList.add("hidden"); };

async function sendMessage({body="", image_url=null, gif_url=null}={}){
  const t = state.currentTopic; if(!t) return;
  if(new Date(t.expires_at) <= Date.now()){ toast("This topic has ended"); return; }
  const msg = {
    topic_id: t.id, nickname: state.nickname, guest_id: state.guestId,
    body: body.slice(0,500), image_url, gif_url,
    reply_to: state.replyTo ? state.replyTo.id : null,
    reply_quote: state.replyTo ? (state.replyTo.nickname+": "+(state.replyTo.body||"📷 picture")).slice(0,160) : null
  };
  state.replyTo=null; $("replyBar").classList.add("hidden");
  if(DEMO){
    msg.id = "d"+Date.now(); msg.created_at = new Date().toISOString();
    t._messages.push(msg); state.messages=t._messages; renderMessages(); demoReply(t); return;
  }
  const {error} = await sb.from("messages").insert(msg);
  if(error){ toast("Message not sent. Slow down and try again."); return; }
  sb.rpc("touch_topic", {p_topic_id: t.id}).then(()=>{}); // crowd/activity extends life
}
$("sendBtn").onclick = () => { const v=$("msgInput").value.trim(); if(!v) return; $("msgInput").value=""; sendMessage({body:v}); };
$("msgInput").addEventListener("keydown", e => { if(e.key==="Enter") $("sendBtn").click(); });

/* picture + GIF */
$("picBtn").onclick = () => $("fileInput").click();
$("fileInput").onchange = async e => {
  const file = e.target.files[0]; e.target.value=""; if(!file) return;
  if(file.size > 5*1024*1024){ toast("Picture must be under 5 MB"); return; }
  if(DEMO){ sendMessage({image_url: URL.createObjectURL(file)}); return; }
  const path = state.currentTopic.id+"/"+Date.now()+"-"+Math.random().toString(36).slice(2)+"."+(file.name.split(".").pop()||"jpg");
  const {error} = await sb.storage.from("topic-images").upload(path, file, {contentType: file.type});
  if(error){ toast("Picture upload failed"); return; }
  const {data} = sb.storage.from("topic-images").getPublicUrl(path);
  sendMessage({image_url: data.publicUrl});
};
$("gifBtn").onclick = () => {
  const p = $("gifPicker"); p.classList.toggle("hidden");
  p.innerHTML = GIF_STICKERS.map(g=>`<button data-gif="${g}">${g}</button>`).join("") +
    `<button id="gifUrlBtn" style="font-size:13px;font-weight:800">Paste GIF link</button>`;
  p.querySelectorAll("[data-gif]").forEach(b => b.onclick = () => { p.classList.add("hidden"); sendMessage({body:b.dataset.gif}); });
  $("gifUrlBtn").onclick = () => {
    const url = prompt("Paste a GIF link (https://… .gif)");
    if(url && /^https:\/\//.test(url)){ p.classList.add("hidden"); sendMessage({gif_url:url}); }
  };
};

/* ---------- realtime + presence (production) ---------- */
function subscribeRoom(){
  if(DEMO){ demoActivity(state.currentTopic); return; }
  if(state.roomChannel) sb.removeChannel(state.roomChannel);
  const t = state.currentTopic;
  state.roomChannel = sb.channel("room:"+t.id, {config:{presence:{key:state.guestId}}})
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"messages",filter:"topic_id=eq."+t.id},
      payload => { if(!state.messages.some(m=>m.id===payload.new.id)){ state.messages.push(payload.new); renderMessages(); } })
    .on("postgres_changes",{event:"UPDATE",schema:"public",table:"topics",filter:"id=eq."+t.id},
      payload => { Object.assign(t, payload.new); updateRoomHead(); })
    .on("presence",{event:"sync"}, () => {
      state.presenceCounts[t.id] = Object.keys(state.roomChannel.presenceState()).length;
      updateRoomHead();
    })
    .subscribe(async status => { if(status==="SUBSCRIBED") await state.roomChannel.track({nickname:state.nickname}); });
}
function trackPresence(){
  if(DEMO || !state.currentTopic) return;
  // Home live counts come from each room's presence; approximate on home via topic activity.
}
async function loadTopics(){
  if(DEMO){ state.topics = demoTopics(); renderTopics(); return; }
  const {data, error} = await sb.from("topics").select("*")
    .gt("expires_at", new Date().toISOString())
    .order("last_activity_at",{ascending:false}).limit(100);
  if(error){ toast("Could not load topics"); return; }
  state.topics = data || [];
  if(state.topics.length===0) await seedStarterTopics();
  renderTopics();
}
async function seedStarterTopics(){
  // First run only: starter debate topics so the home page is never empty.
  await sb.from("topics").insert(STARTER_TOPICS.map(s => ({...s, creator_nickname:"TopicLive"})));
  const {data} = await sb.from("topics").select("*").gt("expires_at", new Date().toISOString());
  state.topics = data || [];
}
function subscribeHome(){
  if(DEMO) return;
  state.homeChannel = sb.channel("home")
    .on("postgres_changes",{event:"*",schema:"public",table:"topics"}, () => loadTopics())
    .subscribe();
}

/* ---------- demo mode (local test only, clearly labelled) ---------- */
function demoTopic(title, category, creator, live){
  const now = Date.now();
  return { id:"demo-"+Math.random().toString(36).slice(2), title, category,
    creator_nickname:creator, created_at:new Date(now-30*60000).toISOString(),
    expires_at:new Date(now+(20+Math.random()*80)*60000).toISOString(),
    last_activity_at:new Date(now).toISOString(), _live:live,
    last_message:"", _messages:[] };
}
function demoTopics(){
  const lines = {
    Politics:["Both sides need to hear this","Strong point, but what about jobs?","Agree 100%"],
    Creators:["Views = money, simple","Small creators first"],
    Cricket:["Bumrah will finish it","Wait for the last over"],
    Life:["Depends on the family","Trust matters most"]
  };
  return STARTER_TOPICS.map((s,i) => {
    const t = demoTopic(s.title, s.category, "guest", 40+i*37);
    state.presenceCounts[t.id] = t._live;
    const pool = lines[s.category]||["Interesting topic"];
    t._messages = pool.map((body,j)=>({id:t.id+"-"+j, nickname:["Rahul","Priya","Aman"][j%3],
      guest_id:"demo-user-"+j, body, created_at:new Date().toISOString()}));
    t.last_message = pool[pool.length-1];
    return t;
  });
}
function demoActivity(t){
  const replies = ["Good point","I disagree, here's why","Exactly this","What do others think?"];
  state.demoTimers.push(setInterval(() => {
    if(state.currentTopic!==t) return;
    $("typingLine").textContent = "Someone is typing…"; $("typingLine").classList.remove("hidden");
    setTimeout(() => {
      $("typingLine").classList.add("hidden");
      t._messages.push({id:"d"+Date.now(), nickname:["Rahul","Priya","Aman","Sneha"][Math.floor(Math.random()*4)],
        guest_id:"demo-x", body:replies[Math.floor(Math.random()*replies.length)], created_at:new Date().toISOString()});
      state.messages=t._messages; renderMessages();
    }, 1400);
  }, 9000));
}
function demoReply(){ /* demoActivity already simulates replies */ }

/* ---------- boot + timers ---------- */
setInterval(() => {
  document.querySelectorAll("[data-expires]").forEach(el =>
    el.textContent = fmtLeft(new Date(el.dataset.expires)-Date.now()));
  if(state.currentTopic) updateRoomHead();
  // silently drop expired topics from home; notify only for joined topics (room toast above)
  const before = state.topics.length;
  state.topics = state.topics.filter(t => new Date(t.expires_at) > Date.now() || state.currentTopic===t);
  if(state.topics.length!==before && !state.currentTopic) renderTopics();
}, 1000);

(async function boot(){
  renderNick(); renderChips();
  if(DEMO) $("demoBadge").classList.remove("hidden");
  await loadTopics(); subscribeHome();
  const m = location.hash.match(/topic=([^&]+)/);
  if(m) openTopic(decodeURIComponent(m[1]));
})();
