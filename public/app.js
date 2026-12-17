/* ROYALCODE — pure terminal frontend. Original code. */
const $=(s)=>document.querySelector(s), $$=(s)=>document.querySelectorAll(s);
let mode="high-coding", agent="build", files=[], serverModel="openrouter/free", serverHasKey=false;
let currentRunId=null, agentAbort=null, agentRunning=false;
const alwaysAllow=new Set(JSON.parse(sessionStorage.getItem("royal-always-allow")||"[]"));
let sessions=[]; try{sessions=JSON.parse(localStorage.getItem("royal-sessions")||"[]")}catch{}
let currentId=localStorage.getItem("royal-current")||null;
const PROVIDER_PRESETS={
  openrouter:{baseUrl:"https://openrouter.ai/api/v1",model:"openrouter/free"},
  groq:{baseUrl:"https://api.groq.com/openai/v1",model:"openai/gpt-oss-120b"},
  gemini:{baseUrl:"https://generativelanguage.googleapis.com/v1beta/openai",model:"gemini-flash-latest"},
  custom:{baseUrl:"",model:""}};
const getSettings=()=>{try{const s=JSON.parse(localStorage.getItem("royal-settings")||"{}");
  if(s.provider==="gemini"&&s.model==="gemini-2.5-flash")s.model="gemini-flash-latest";
  return s}catch{return{}}};
const APP_PW_MSG="App password wrong/missing — ⚙ Settings-e App Password bosao";
const appHeaders=(extra={})=>{const pw=(getSettings().appPassword||"").trim();
  return {...extra,...(pw?{"x-app-password":pw}:{})};};
function appPasswordError(){addMessage("error",APP_PW_MSG);openSettings();}
const saveSettings=s=>localStorage.setItem("royal-settings",JSON.stringify(s));
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const MASCOT_SVG=`<svg class="mascot" width="80" height="80" viewBox="0 0 17 17" shape-rendering="crispEdges" role="img" aria-label="ROYALCODE terminal robot mascot"><rect x="8" y="0" width="1" height="1" fill="#6fd3e7"/><rect x="7" y="1" width="3" height="1" fill="#6fd3e7"/><rect x="8" y="2" width="1" height="1" fill="#d97757"/><rect x="2" y="3" width="13" height="1" fill="#3a2418"/><rect x="2" y="4" width="1" height="1" fill="#3a2418"/><rect x="3" y="4" width="11" height="1" fill="#140d09"/><rect x="14" y="4" width="1" height="1" fill="#3a2418"/><rect x="2" y="5" width="1" height="1" fill="#3a2418"/><rect x="3" y="5" width="2" height="1" fill="#140d09"/><rect x="5" y="5" width="2" height="1" fill="#6fd3e7"/><rect x="7" y="5" width="7" height="1" fill="#140d09"/><rect x="14" y="5" width="1" height="1" fill="#3a2418"/><rect x="2" y="6" width="1" height="1" fill="#3a2418"/><rect x="3" y="6" width="3" height="1" fill="#140d09"/><rect x="6" y="6" width="2" height="1" fill="#6fd3e7"/><rect x="8" y="6" width="6" height="1" fill="#140d09"/><rect x="14" y="6" width="1" height="1" fill="#3a2418"/><rect x="2" y="7" width="1" height="1" fill="#3a2418"/><rect x="3" y="7" width="2" height="1" fill="#140d09"/><rect x="5" y="7" width="2" height="1" fill="#6fd3e7"/><rect x="7" y="7" width="2" height="1" fill="#140d09"/><rect x="9" y="7" width="4" height="1" fill="#6fd3e7"/><rect x="13" y="7" width="1" height="1" fill="#140d09"/><rect x="14" y="7" width="1" height="1" fill="#3a2418"/><rect x="2" y="8" width="1" height="1" fill="#3a2418"/><rect x="3" y="8" width="11" height="1" fill="#140d09"/><rect x="14" y="8" width="1" height="1" fill="#3a2418"/><rect x="2" y="9" width="13" height="1" fill="#3a2418"/><rect x="5" y="10" width="7" height="1" fill="#d97757"/><rect x="1" y="11" width="3" height="1" fill="#9c4526"/><rect x="4" y="11" width="8" height="1" fill="#d97757"/><rect x="12" y="11" width="3" height="1" fill="#9c4526"/><rect x="1" y="12" width="1" height="1" fill="#9c4526"/><rect x="5" y="12" width="2" height="1" fill="#d97757"/><rect x="7" y="12" width="1" height="1" fill="#f0a878"/><rect x="8" y="12" width="1" height="1" fill="#f5c542"/><rect x="9" y="12" width="3" height="1" fill="#d97757"/><rect x="15" y="12" width="1" height="1" fill="#9c4526"/><rect x="1" y="13" width="1" height="1" fill="#9c4526"/><rect x="5" y="13" width="7" height="1" fill="#d97757"/><rect x="15" y="13" width="1" height="1" fill="#9c4526"/><rect x="5" y="14" width="7" height="1" fill="#d97757"/><rect x="5" y="15" width="2" height="1" fill="#d97757"/><rect x="10" y="15" width="2" height="1" fill="#d97757"/><rect x="4" y="16" width="3" height="1" fill="#9c4526"/><rect x="10" y="16" width="3" height="1" fill="#9c4526"/></svg>`;
function saveSessions(){localStorage.setItem("royal-sessions",JSON.stringify(sessions));localStorage.setItem("royal-current",currentId||"")}
const currentSession=()=>sessions.find(s=>s.id===currentId);
function newSession(){const s={id:"s"+Date.now(),title:"New session",messages:[],files:[]};sessions.unshift(s);currentId=s.id;files=[];saveSessions();renderChat();return s}
if(!sessions.length)newSession();
if(!currentSession())currentId=sessions[0].id;
files=currentSession().files||[];
const persistFiles=()=>{const c=currentSession();if(c){c.files=files;saveSessions()}};

function welcomeHTML(){
  const s=getSettings();
  return `<div class="welcome-box">
    <div class="welcome-legend"><b>ROYALCODE</b> v1.0.0</div>
    <div class="welcome-cols">
      <div class="welcome-left">
        <div class="welcome-back">Welcome back!</div>
        ${MASCOT_SVG}
        <div class="welcome-model-line"><span class="welcome-model">${esc(s.model||serverModel)}</span> · Free API</div>
        <div class="welcome-cwd">~/royalcode</div>
        <div class="welcome-api-status ${s.apiKey?"ok":"warn"}">${s.apiKey?"API key saved ✓":"No API key — ⚙ Settings"}</div>
      </div>
      <div class="welcome-right">
        <h3>Tips for getting started</h3>
        <p>Run /init to create a ROYAL.md file with instructions for ROYALCODE</p>
        <p>Ask ROYALCODE to create a new app or clone a repository</p>
        <h3>Recent activity</h3>
        <p>No recent activity</p>
      </div>
    </div>
  </div>
  <div class="suggestion">/model to try a stronger model</div>`;
}
function demoHTML(){return `<div id="demo-block" style="display:contents">
  <div class="demo-tag">— demo session —</div>
  <div class="msg user">fix the login bug in @app.js, the session keeps expiring</div>
  <div class="agent-text">I'll look at the session handling in app.js and find why it expires early.</div>
  <div class="todo-block"><div class="todo-head">Update Todos</div><ul class="todo-list">
    <li class="done">Read app.js and find the session code</li>
    <li class="doing">Fix the token expiry check</li>
    <li class="todo">Run the tests and verify the fix</li></ul></div>
  <div class="tool-block"><div class="tool-head">Read<span class="tool-arg">(app.js)</span></div><div class="tool-result">Read 128 lines</div></div>
  <div class="tool-block"><div class="tool-head">Grep<span class="tool-arg">(pattern: "expiresAt", path: "src")</span></div><div class="tool-result">Found 3 matches in 2 files</div></div>
  <div class="agent-text">Found it — the expiry is compared in seconds but stored in milliseconds, so every session looks expired. Fixing that line:</div>
  <div class="tool-block"><div class="tool-head">Update<span class="tool-arg">(app.js)</span></div><div class="tool-result">Edited app.js with 1 addition and 1 removal</div></div>
  <div class="diff-block"><div class="diff-file">app.js</div>
    <div class="diff-line ctx">  41    const session = getSession(token);</div>
    <div class="diff-line del">- 42    if (session.expiresAt &lt; Date.now() / 1000) return logout();</div>
    <div class="diff-line add">+ 42    if (session.expiresAt &lt; Date.now()) return logout();</div>
    <div class="diff-line ctx">  43    return session.user;</div></div>
  <div class="tool-block"><div class="tool-head">Bash<span class="tool-arg">(npm test)</span></div><div class="tool-result"><span class="ok">✓ 24 tests passed</span> in 1.8s</div></div>
  <div class="permission-box"><div class="perm-q">Do you want to make this edit to app.js?</div>
    <button type="button" class="perm-option selected" data-perm="yes">1. Yes</button>
    <button type="button" class="perm-option" data-perm="always">2. Yes, and don't ask again this session</button>
    <button type="button" class="perm-option" data-perm="no">3. No, and tell ROYALCODE what to do differently</button>
    <div class="perm-hint">Esc to cancel · Tab to amend</div></div>
  <div class="agent-text">Done — sessions now last the full 7 days. Anything else?</div></div>`}
function renderChat(){
  const t=$("#transcript"); t.innerHTML=welcomeHTML();
  const cur=currentSession();
  if(!cur||!cur.messages.length){$("#chat").scrollTop=0;}
  else{cur.messages.forEach(m=>addMessage(m.role==="assistant"?"ai":m.role,m.content,false));$("#chat").scrollTop=$("#chat").scrollHeight;}
  updateStatusLine();
}
function addMessage(role,content,scroll=true){
  const div=document.createElement("div");
  if(role==="user"){div.className="msg user";div.textContent=content;}
  else{div.className="msg "+(role==="error"?"error":"ai");div.appendChild(renderRich(content));}
  $("#transcript").appendChild(div);
  if(scroll)$("#chat").scrollTop=$("#chat").scrollHeight;
  updateStatusLine(); return div;
}
function renderRich(text){
  const frag=document.createDocumentFragment();
  const parts=String(text).split(/```(\w*)\n?([\s\S]*?)```/g);
  for(let i=0;i<parts.length;i++){
    if(i%3===0){if(parts[i]){const p=document.createElement("div");p.textContent=parts[i];frag.appendChild(p);}}
    else if(i%3===2){
      const lang=parts[i-1]||"code";
      const head=document.createElement("div");head.className="code-head";head.style.marginLeft="0";
      head.textContent="Update("+lang+")";frag.appendChild(head);
      const pre=document.createElement("pre");pre.className="code";pre.style.marginLeft="0";
      pre.textContent=parts[i];frag.appendChild(pre);
    }
  }
  return frag;
}

/* slash commands */
const SLASH_COMMANDS=[
 {cmd:"/help",desc:"Show help and shortcuts"},{cmd:"/model",desc:"Switch model"},
 {cmd:"/settings",desc:"Add API key / provider / model"},{cmd:"/clear",desc:"Clear conversation"},
 {cmd:"/compact",desc:"Compact history"},{cmd:"/init",desc:"Create AGENTS.md memory"},
 {cmd:"/agents",desc:"List agents (Build / Plan)"},{cmd:"/mcp",desc:"List MCP servers"},
 {cmd:"/upload",desc:"Upload code files"},{cmd:"/mode",desc:"fix-bug | build-game | high-coding | explain"},
 {cmd:"/login",desc:"Login"},{cmd:"/signup",desc:"Sign up"},{cmd:"/new",desc:"New session"},
 {cmd:"/plan",desc:"Plan mode (read-only)"},{cmd:"/build",desc:"Build mode (full power)"},
 {cmd:"/files",desc:"List workspace files"},{cmd:"/demo",desc:"Show demo tool session"}];
function runSlash(text){
  const [raw,...rest]=text.split(/\s+/); const cmd=raw.toLowerCase(); const arg=rest.join(" ");
  const cur=currentSession(); addMessage("user",text);
  const say=t=>addMessage("ai",t);
  switch(cmd){
    case "/help": say("Commands:\n"+SLASH_COMMANDS.map(c=>"  "+c.cmd+" — "+c.desc).join("\n")+"\nShortcuts: shift+tab Build/Plan · Enter send · Shift+Enter new line"); break;
    case "/model": case "/settings": openSettings(); say("Settings opened — provider, free API key, model select kore Save koro."); break;
    case "/clear": if(cur){cur.messages=[];saveSessions();renderChat();} break;
    case "/compact": say("Conversation compacted. "+((cur&&cur.messages.length)||0)+" messages in this session."); break;
    case "/init":
      fetch("/api/agent/init",{method:"POST",headers:appHeaders({"Content-Type":"application/json"}),body:"{}"})
        .then(r=>{if(r.status===401){appPasswordError();return null;}return r.json();})
        .then(d=>{if(d)say(d.message||"ROYAL.md ready.");})
        .catch(e=>say("Init failed: "+e.message));
      break;
    case "/plan": setAgent("plan"); say("⏸ Plan mode — read-only. File porbe, plan dibe, change korbe na. shift+tab diye Build."); break;
    case "/build": setAgent("build"); say("⏵⏵ Build mode — full power. Write/bash-er age permission chaibe."); break;
    case "/files":
      fetch("/api/agent/files",{headers:appHeaders()})
        .then(r=>{if(r.status===401){appPasswordError();return null;}return r.json();})
        .then(d=>{if(d)say("Workspace files:\n"+(d.files.length?d.files.map(f=>"  "+f).join("\n"):"  (empty)"));})
        .catch(e=>say("Files failed: "+e.message));
      break;
    case "/agents": say("Agents:\n  ⏵⏵ Build — code lekhe/fix kore"+(agent==="build"?" (current)":"")+"\n  ⏸ Plan — read-only, explain/plan"+(agent==="plan"?" (current)":"")+"\nshift+tab diye switch koro."); break;
    case "/mcp": say("No MCP servers connected yet — porer phase."); break;
    case "/upload": $("#file-input").click(); say("File select koro — session e add hoye jabe."); break;
    case "/mode": {
      const m=arg.trim().toLowerCase();
      if(["fix-bug","build-game","high-coding","explain"].includes(m)){mode=m;say("Mode: "+m);}
      else say("Mode bolo: /mode fix-bug | build-game | high-coding | explain\nCurrent: "+mode);
      break;}
    case "/login": showAuth("login"); break;
    case "/signup": showAuth("signup"); break;
    case "/logout": localStorage.removeItem("royal-user"); say("Logged out."); break;
    case "/new": newSession(); break;
    case "/demo": $("#transcript").insertAdjacentHTML("beforeend",demoHTML());
      $("#chat").scrollTop=$("#chat").scrollHeight; break;
    default: say("Unknown command: "+cmd+" — /help dekho.");
  }
}
const THINK_WORDS=["Thinking","Pondering","Crafting","Reasoning","Working","Cooking"];
function makeTyping(){
  const el=document.createElement("div");el.className="typing";const t0=Date.now();
  const render=()=>{const s=Math.floor((Date.now()-t0)/1000);
    el.innerHTML=`<span class="spin">✻</span> ${THINK_WORDS[Math.floor(s/3)%THINK_WORDS.length]}… <span class="think-meta">(esc to interrupt · ${s}s)</span>`;};
  render();el._timer=setInterval(render,1000);
  $("#transcript").appendChild(el);$("#chat").scrollTop=$("#chat").scrollHeight;return el;
}
function scrollChat(){$("#chat").scrollTop=$("#chat").scrollHeight;}
function toolLabel(name){return {list_files:"List",read_file:"Read",write_file:"Write",edit_file:"Update",search:"Search",bash:"Bash",todo_write:"Update Todos"}[name]||name;}
function addToolBlock(name,detail){
  const div=document.createElement("div");div.className="tool-block running";
  div.innerHTML=`<div class="tool-head">${esc(toolLabel(name))}<span class="tool-arg">(${esc(detail||"")})</span></div><div class="tool-result">running…</div>`;
  $("#transcript").appendChild(div);scrollChat();return div;
}
function addDiff(diff){
  if(!diff||!diff.lines||!diff.lines.length)return;
  const div=document.createElement("div");div.className="diff-block";
  div.innerHTML=`<div class="diff-file">${esc(diff.file)}</div>`+diff.lines.map(l=>{
    const sign=l.type==="add"?"+ ":l.type==="del"?"- ":"  ";
    return `<div class="diff-line ${l.type}">${esc(sign+l.text)}</div>`;}).join("");
  $("#transcript").appendChild(div);scrollChat();
}
let todoEl=null;
function renderTodos(todos){
  if(!todoEl){todoEl=document.createElement("div");todoEl.className="todo-block";$("#transcript").appendChild(todoEl);}
  todoEl.innerHTML=`<div class="todo-head">Update Todos</div><ul class="todo-list">`+
    todos.map(t=>`<li class="${t.status}">${esc(t.text)}</li>`).join("")+"</ul>";
  scrollChat();
}
function addPermission(ev){
  const div=document.createElement("div");div.className="permission-box";
  const q=ev.tool==="bash"?"Do you want to run this command?":"Do you want to make this change?";
  div.innerHTML=`<div class="perm-q">${q}</div><div class="perm-detail">${esc(toolLabel(ev.tool))}(${esc(ev.detail||"")})</div>
    <button type="button" class="perm-option selected" data-decision="allow">1. Yes, allow once</button>
    <button type="button" class="perm-option" data-decision="always">2. Yes, always allow ${esc(toolLabel(ev.tool))} this session</button>
    <button type="button" class="perm-option" data-decision="deny">3. No, deny</button>
    <div class="perm-hint">Esc to stop the agent</div>`;
  div.querySelectorAll(".perm-option").forEach(btn=>btn.onclick=async()=>{
    div.querySelectorAll(".perm-option").forEach(b=>b.disabled=true);
    btn.classList.add("selected");
    if(btn.dataset.decision==="always"){alwaysAllow.add(ev.tool);
      sessionStorage.setItem("royal-always-allow",JSON.stringify([...alwaysAllow]));}
    div.querySelector(".perm-hint").textContent=
      btn.dataset.decision==="deny"?"✗ Denied":"✓ Allowed";
    try{const r=await fetch("/api/agent/permission",{method:"POST",headers:appHeaders({"Content-Type":"application/json"}),
      body:JSON.stringify({runId:ev.runId,permissionId:ev.permissionId,decision:btn.dataset.decision})});
      if(r.status===401)appPasswordError();}catch{}
  });
  $("#transcript").appendChild(div);scrollChat();
  if(ev.diff)addDiff(ev.diff);
}
async function stopAgent(){
  if(currentRunId){try{const r=await fetch("/api/agent/stop",{method:"POST",
    headers:appHeaders({"Content-Type":"application/json"}),body:JSON.stringify({runId:currentRunId})});
    if(r.status===401)appPasswordError();}catch{}}
  if(agentAbort)agentAbort.abort();
}
async function send(){
  const p=$("#prompt"), text=p.value.trim(); if(!text||agentRunning)return;
  hideSlashMenu(); p.value=""; autoGrow();
  document.querySelector(".prompt-box").classList.remove("typing-now");
  if(text.startsWith("/")){runSlash(text);return;}
  const cur=currentSession(); if(!cur)return;
  const s=getSettings();
  cur.messages.push({role:"user",content:text}); addMessage("user",text); saveSessions();
  if(!s.apiKey&&!serverHasKey){
    addMessage("error","No API key yet. Tap ⚙ Settings (top right), add a free OpenRouter/Groq/Gemini key, Save — then ask again.");
    openSettings(); return;
  }
  agentRunning=true; todoEl=null;
  $("#stop-btn").classList.remove("hidden");
  const typing=makeTyping();
  const toolBlocks={}, diffShown=new Set(); let finalText="", step=0;
  agentAbort=new AbortController();
  try{
    const res=await fetch("/api/agent",{method:"POST",headers:appHeaders({"Content-Type":"application/json"}),
      signal:agentAbort.signal,
      body:JSON.stringify({messages:cur.messages,mode:agent,alwaysAllow:[...alwaysAllow],
        model:s.model||undefined,apiKey:s.apiKey||undefined,baseUrl:s.baseUrl||undefined})});
    if(res.status===401){appPasswordError();return;}
    if(!res.ok||!res.body)throw new Error("HTTP "+res.status);
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let buf="";
    const handle=(event,data)=>{
      $("#transcript").appendChild(typing);
      if(event==="start"){currentRunId=data.runId;}
      else if(event==="step"){step=data.step;}
      else if(event==="text"){finalText+=data.content;addMessage("ai",data.content);}
      else if(event==="tool_start"){if(data.tool!=="todo_write")toolBlocks[data.id]=addToolBlock(data.tool,data.detail);}
      else if(event==="tool_result"){
        if(data.tool==="todo_write")return;
        const el=toolBlocks[data.id]||addToolBlock(data.tool,"");
        el.classList.remove("running"); if(!data.ok)el.classList.add("failed");
        let html=`<span class="${data.ok?"ok":""}">${data.ok?"✓":"✗"} ${esc(data.summary||"")}</span>`;
        el.querySelector(".tool-result").innerHTML=html;
        if(data.tool==="bash"&&data.output){
          const out=document.createElement("div");out.className="tool-output";out.textContent=data.output;el.appendChild(out);}
        if(data.diff&&!diffShown.has(data.id))addDiff(data.diff);
        scrollChat();
      }
      else if(event==="todo"){renderTodos(data.todos);}
      else if(event==="permission_request"){if(data.diff)diffShown.add(data.id);addPermission(data);}
      else if(event==="done"){
        const secs=Math.round(data.elapsedMs/1000);
        const tok=(data.usage.prompt_tokens||0)+(data.usage.completion_tokens||0);
        const div=document.createElement("div");div.className="done-line";
        div.textContent=`✻ Done in ${secs}s · ${data.steps} steps`+(tok?` · ${tok} tokens`:"");
        $("#transcript").appendChild(div);scrollChat();
      }
      else if(event==="error"){addMessage("error",data.message);}
    };
    for(;;){
      const {done,value}=await reader.read(); if(done)break;
      buf+=decoder.decode(value,{stream:true});
      let idx;
      while((idx=buf.indexOf("\n\n"))>=0){
        const chunk=buf.slice(0,idx); buf=buf.slice(idx+2);
        let event="message",data="";
        chunk.split("\n").forEach(line=>{
          if(line.startsWith("event:"))event=line.slice(6).trim();
          if(line.startsWith("data:"))data+=line.slice(5).trim();
        });
        if(data){try{handle(event,JSON.parse(data));}catch{}}
      }
    }
  }catch(e){
    if(e.name!=="AbortError")addMessage("error","Network error: "+e.message);
    else addMessage("error","Stopped.");
  }finally{
    clearInterval(typing._timer); typing.remove();
    agentRunning=false; currentRunId=null; agentAbort=null;
    $("#stop-btn").classList.add("hidden");
    if(finalText){cur.messages.push({role:"assistant",content:finalText});saveSessions();}
    $("#prompt").focus();
  }
}
function updateStatusLine(){
  const st=getSettings(), model=st.model||serverModel, hasKey=Boolean(st.apiKey);
  const wm=document.querySelector(".welcome-model"); if(wm)wm.textContent=model;
  const label=hasKey?"API key saved ✓":"No API key — ⚙ Settings";
  const cls=hasKey?"ok":"warn";
  const ks=$("#api-key-status"); if(ks){ks.textContent=label;ks.className="api-key-status "+cls;}
  const ws=document.querySelector(".welcome-api-status");
  if(ws){ws.textContent=label;ws.className="welcome-api-status "+cls;}
}
let thinking=true;
function toggleThinking(){
  thinking=!thinking;
  const h=$("#thinking-hint");
  h.textContent=(thinking?"Thinking on":"Thinking off")+" (tab to toggle)";
  h.classList.toggle("thinking-on",thinking);
}
function setAgent(next){
  agent=next;
  mode=agent==="plan"?"explain":"high-coding";
  const h=$("#mode-hint");
  if(h){h.textContent=agent==="plan"?"⏸ Plan mode":"⏵⏵ Build mode";
    h.classList.toggle("plan",agent==="plan");}
}
$("#mode-hint").onclick=()=>setAgent(agent==="build"?"plan":"build");
$("#stop-btn").onclick=stopAgent;
/* settings */
function openSettings(){
  const s=getSettings(), prov=s.provider||"openrouter";
  $("#settings-provider").value=prov;
  $("#settings-key").value=s.apiKey||"";
  $("#settings-base-url").value=s.baseUrl||PROVIDER_PRESETS[prov].baseUrl;
  $("#settings-model").value=s.model||PROVIDER_PRESETS[prov].model;
  $("#settings-app-password").value=s.appPassword||"";
  const stEl=$("#settings-status");
  stEl.textContent=s.apiKey?"API key saved ✓":"No API key yet — paste your key and Save.";
  stEl.className="settings-status "+(s.apiKey?"ok":"warn");
  $("#settings-modal").classList.remove("hidden");
}
const closeSettings=()=>{$("#settings-modal").classList.add("hidden");$("#prompt").focus();};
$("#settings-close").onclick=closeSettings;
$("#settings-modal").addEventListener("click",e=>{if(e.target.id==="settings-modal")closeSettings();});
$("#settings-provider").addEventListener("change",e=>{const p=PROVIDER_PRESETS[e.target.value];
  if(p){if(p.baseUrl)$("#settings-base-url").value=p.baseUrl;if(p.model)$("#settings-model").value=p.model;}});
$("#settings-toggle-key").onclick=()=>{const i=$("#settings-key");const show=i.type==="password";
  i.type=show?"text":"password";$("#settings-toggle-key").textContent=show?"👁 Hide":"👁 Show";};
$("#settings-clear").onclick=()=>{const s=getSettings();delete s.apiKey;saveSettings(s);
  $("#settings-key").value="";const st=$("#settings-status");
  st.textContent="API key cleared.";st.className="settings-status warn";updateStatusLine();};
$("#settings-form").addEventListener("submit",e=>{e.preventDefault();
  const s={provider:$("#settings-provider").value,apiKey:$("#settings-key").value.trim(),
    baseUrl:$("#settings-base-url").value.trim(),model:$("#settings-model").value.trim(),
    appPassword:$("#settings-app-password").value.trim()};
  saveSettings(s);const st=$("#settings-status");
  st.textContent=s.apiKey?"✓ Saved! Your API key is saved only in this browser.":"✓ Saved (no API key yet).";
  st.className="settings-status ok";updateStatusLine();});
$("#settings-btn").onclick=openSettings;
$("#api-key-status").onclick=openSettings;
$("#settings-test").onclick=async()=>{
  const st=$("#settings-status");
  const key=$("#settings-key").value.trim(), baseUrl=$("#settings-base-url").value.trim(),
        model=$("#settings-model").value.trim();
  if(!key){
    try{const h=await (await fetch("/api/health")).json();
      if(h.hasApiKey){st.textContent="✓ Server API key is set — connection ready.";st.className="settings-status ok";return;}
    }catch{}
    st.textContent="✗ No API key — paste your key first, then Test.";st.className="settings-status warn";return;
  }
  st.textContent="Testing connection…";st.className="settings-status";
  try{
    const appPw=$("#settings-app-password").value.trim();
    const res=await fetch("/api/chat",{method:"POST",
      headers:{"Content-Type":"application/json",...(appPw?{"x-app-password":appPw}:{})},
      body:JSON.stringify({messages:[{role:"user",content:"Reply with exactly: ok"}],mode:"explain",
        model:model||undefined,apiKey:key,baseUrl:baseUrl||undefined})});
    const data=await res.json().catch(()=>({}));
    if(res.ok){st.textContent="✓ Connection works"+(data.model?" ("+data.model+")":"")+" — now click Save.";st.className="settings-status ok";}
    else if(res.status===401){st.textContent="✗ "+APP_PW_MSG;st.className="settings-status warn";}
    else{st.textContent="✗ "+(data.error||("HTTP "+res.status));st.className="settings-status warn";}
  }catch(e){st.textContent="✗ Network error: "+e.message;st.className="settings-status warn";}
};
/* auth (demo, /login only) */
let authTab="login";
const getUsers=()=>{try{return JSON.parse(localStorage.getItem("royal-users")||"{}")}catch{return{}}};
function showAuth(tab){authTab=tab;$("#auth-overlay").classList.remove("hidden");
  $$(".auth-tab").forEach(t=>t.classList.toggle("active",t.dataset.authTab===authTab));
  $("#auth-name").classList.toggle("hidden",authTab!=="signup");
  $("#auth-submit").textContent=authTab==="signup"?"Sign Up":"Login";
  $("#auth-error").classList.add("hidden");}
const hideAuth=()=>{$("#auth-overlay").classList.add("hidden");$("#prompt").focus();};
$$(".auth-tab").forEach(t=>t.onclick=()=>showAuth(t.dataset.authTab));
$("#auth-close").onclick=hideAuth;
$("#auth-overlay").addEventListener("click",e=>{if(e.target.id==="auth-overlay")hideAuth();});
$("#auth-form").addEventListener("submit",e=>{e.preventDefault();
  const email=$("#auth-email").value.trim().toLowerCase(),pw=$("#auth-password").value,
        name=$("#auth-name").value.trim(),err=$("#auth-error"),users=getUsers();
  const fail=m=>{err.textContent=m;err.classList.remove("hidden");};
  if(!email||pw.length<4)return fail("Email dao, password kompokkhe 4 character.");
  if(authTab==="signup"){
    if(users[email])return fail("Ei email diye account ache — Login koro.");
    users[email]={name:name||email.split("@")[0],email,password:pw};
    localStorage.setItem("royal-users",JSON.stringify(users));
    localStorage.setItem("royal-user",JSON.stringify({name:users[email].name,email}));
  }else{
    const u=users[email];
    if(!u||u.password!==pw)return fail("Email ba password vul. Age /signup koro.");
    localStorage.setItem("royal-user",JSON.stringify({name:u.name,email}));
  }
  hideAuth();addMessage("ai","Welcome, "+(JSON.parse(localStorage.getItem("royal-user")).name)+"! /help diye command dekho.");
});
/* files via /upload */
$("#file-input").addEventListener("change",async e=>{
  for(const f of e.target.files)files.push({name:f.name,content:await f.text()});
  e.target.value="";persistFiles();
  if(files.length)addMessage("ai","Added: "+files.map(f=>f.name).join(", ")+" — ekhon ask koro, e.g. \"fix the bug in @"+files[0].name+"\"");
});
/* prompt behaviour */
function autoGrow(){const p=$("#prompt");p.style.height="auto";p.style.height=Math.min(p.scrollHeight,140)+"px";}
function hideSlashMenu(){$("#slash-menu").classList.add("hidden");}
function showSlashMenu(filter){
  const items=SLASH_COMMANDS.filter(c=>c.cmd.startsWith(filter.toLowerCase()));
  const menu=$("#slash-menu");
  if(!items.length)return hideSlashMenu();
  menu.innerHTML=items.map((c,i)=>`<div class="slash-item${i===0?" selected":""}" data-cmd="${c.cmd}"><span class="slash-cmd">${c.cmd}</span><span class="slash-desc">${esc(c.desc)}</span></div>`).join("");
  menu.classList.remove("hidden");
  menu.querySelectorAll(".slash-item").forEach(el=>el.onclick=()=>{$("#prompt").value=el.dataset.cmd;hideSlashMenu();send();});
}
$("#prompt").addEventListener("input",e=>{autoGrow();const v=e.target.value;
  document.querySelector(".prompt-box").classList.toggle("typing-now",v.length>0);
  if(v.startsWith("/")&&!v.includes(" "))showSlashMenu(v);else hideSlashMenu();});
$("#prompt").addEventListener("keydown",e=>{
  if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}
  if(e.key==="Tab"&&!e.shiftKey){e.preventDefault();toggleThinking();}
  if(e.key==="Escape")hideSlashMenu();
});
document.addEventListener("keydown",e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="p"){e.preventDefault();openSettings();}
  if(e.key==="Tab"&&e.shiftKey){e.preventDefault();setAgent(agent==="build"?"plan":"build");}
  if(e.key==="Escape"){if(agentRunning)stopAgent();closeSettings();hideAuth();}
});
document.addEventListener("click",e=>{
  const opt=e.target.closest(".perm-option");if(!opt)return;
  opt.closest(".permission-box").querySelectorAll(".perm-option")
    .forEach(o=>o.classList.toggle("selected",o===opt));
});
fetch("/api/health").then(r=>r.json()).then(d=>{serverModel=d.model||serverModel;serverHasKey=Boolean(d.hasApiKey);updateStatusLine();}).catch(()=>{});
setAgent("build");
renderChat();
$("#prompt").focus();
