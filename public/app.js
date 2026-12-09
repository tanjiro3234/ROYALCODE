/* ROYAL_OPENCODE frontend — sessions in localStorage, multi-file context, code + diff panel */
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let mode = "fix-bug";
let sessions = JSON.parse(localStorage.getItem("royal-sessions") || "[]");
let currentId = localStorage.getItem("royal-current") || null;
let files = []; // {name, content} — multi-file context for this session
let lastCode = { filename: "output.txt", content: "" };

/* ---------- Settings: API key / provider / model (localStorage) ---------- */
const PROVIDER_PRESETS = {
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", model: "openrouter/free" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
  custom: { baseUrl: "", model: "" },
};
function getSettings() {
  try { return JSON.parse(localStorage.getItem("royal-settings") || "{}"); } catch { return {}; }
}
function saveSettings(s) { localStorage.setItem("royal-settings", JSON.stringify(s)); }

/* ---------- Agent: Build / Plan (opencode: Tab to switch) ---------- */
let agent = "build"; // build = write code, plan = read-only (explain mode)
let lastBuildMode = "fix-bug";
function setAgent(next) {
  agent = next;
  const pill = $("#agent-pill");
  pill.textContent = agent === "build" ? "⚡ Build" : "📋 Plan";
  pill.classList.toggle("plan", agent === "plan");
  $("#status-agent").textContent = agent === "build" ? "⚡ Build" : "📋 Plan";
  const heroAgent = document.querySelector(".hero-model-line b");
  if (heroAgent) heroAgent.textContent = agent === "build" ? "Build" : "Plan";
  if (agent === "plan") { lastBuildMode = mode; setMode("explain"); }
  else { setMode(lastBuildMode); }
}
function setMode(next) {
  mode = next;
  $$("#mode-chips .chip").forEach((c) => c.classList.toggle("active", c.dataset.mode === mode));
  $("#prompt").placeholder = {
    "fix-bug": "Describe the bug… (your uploaded files are included automatically)",
    "build-game": "Describe the game or the game problem…",
    "high-coding": "Describe what to build, refactor, or optimise…",
    explain: "Ask what the code does, or what to improve… (Plan — read-only)",
  }[mode];
}

function saveSessions() {
  localStorage.setItem("royal-sessions", JSON.stringify(sessions));
  localStorage.setItem("royal-current", currentId || "");
}
function currentSession() { return sessions.find((s) => s.id === currentId); }
function newSession(title) {
  const s = { id: "s" + Date.now(), title: title || "New session", messages: [], files: [] };
  sessions.unshift(s); currentId = s.id; files = []; saveSessions(); renderAll(); return s;
}
if (!sessions.length) newSession("Welcome — Fix Bug");
if (!currentSession()) { currentId = sessions[0].id; }
files = currentSession().files || [];

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/* ---------- Login / Sign Up (demo auth, localStorage) ---------- */
let authTab = "login";
function getUsers() { try { return JSON.parse(localStorage.getItem("royal-users") || "{}"); } catch { return {}; } }
function saveUsers(u) { localStorage.setItem("royal-users", JSON.stringify(u)); }
function currentUser() { try { return JSON.parse(localStorage.getItem("royal-user") || "null"); } catch { return null; } }
function showAuth(tab) {
  authTab = tab || authTab;
  const overlay = $("#auth-overlay");
  overlay.classList.remove("hidden");
  $$(".auth-tab").forEach((t) => t.classList.toggle("active", t.dataset.authTab === authTab));
  $("#auth-name").classList.toggle("hidden", authTab !== "signup");
  $("#auth-submit").textContent = authTab === "signup" ? "Sign Up" : "Login";
  $("#auth-error").classList.add("hidden");
}
function hideAuth() { $("#auth-overlay").classList.add("hidden"); }
function refreshAuthUI() {
  const user = currentUser();
  $("#login-btn").classList.toggle("hidden", !!user);
  $("#signup-btn").classList.toggle("hidden", !!user);
  $("#logout-btn").classList.toggle("hidden", !user);
  const chip = $("#auth-user");
  chip.classList.toggle("hidden", !user);
  if (user) chip.textContent = "👤 " + (user.name || user.email);
  if (user) hideAuth(); else showAuth(authTab);
}
$$(".auth-tab").forEach((t) => { t.onclick = () => showAuth(t.dataset.authTab); });
$("#login-btn").onclick = () => showAuth("login");
$("#signup-btn").onclick = () => showAuth("signup");
$("#logout-btn").onclick = () => { localStorage.removeItem("royal-user"); refreshAuthUI(); };
$("#auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const email = $("#auth-email").value.trim().toLowerCase();
  const password = $("#auth-password").value;
  const name = $("#auth-name").value.trim();
  const err = $("#auth-error");
  if (!email || password.length < 4) {
    err.textContent = "Email dao, ar password kompokkhe 4 character hote hobe.";
    err.classList.remove("hidden"); return;
  }
  const users = getUsers();
  if (authTab === "signup") {
    if (users[email]) { err.textContent = "Ei email diye account ache — Login koro."; err.classList.remove("hidden"); return; }
    users[email] = { name: name || email.split("@")[0], email, password };
    saveUsers(users);
    localStorage.setItem("royal-user", JSON.stringify({ name: users[email].name, email }));
  } else {
    const u = users[email];
    if (!u || u.password !== password) { err.textContent = "Email ba password vul. Age Sign Up koro."; err.classList.remove("hidden"); return; }
    localStorage.setItem("royal-user", JSON.stringify({ name: u.name, email }));
  }
  refreshAuthUI();
});
refreshAuthUI();

/* ---------- rendering ---------- */
function renderSessions() {
  const list = $("#session-list"); list.innerHTML = "";
  sessions.forEach((s) => {
    const d = document.createElement("div");
    d.className = "session-item" + (s.id === currentId ? " active" : "");
    d.textContent = s.title;
    d.onclick = () => {
      currentId = s.id; files = s.files || []; saveSessions(); renderAll();
    };
    list.appendChild(d);
  });
  const cur = currentSession();
  $("#session-title").textContent = cur ? cur.title : "New session";
}
function renderFiles() {
  const list = $("#file-list"); list.innerHTML = "";
  if (!files.length) { list.innerHTML = '<p class="muted">No files yet. Upload code files or paste code below.</p>'; }
  files.forEach((f, i) => {
    const row = document.createElement("div"); row.className = "file-row";
    const span = document.createElement("span"); span.textContent = `${f.name} (${(f.content.length / 1024).toFixed(1)} KB)`;
    const btn = document.createElement("button"); btn.textContent = "✕"; btn.title = "Remove file";
    btn.onclick = () => { files.splice(i, 1); persistFiles(); renderFiles(); renderAttached(); };
    row.append(span, btn); list.appendChild(row);
  });
}
function renderAttached() {
  $("#attached").innerHTML = files.map((f) => `<span>📄 ${esc(f.name)}</span>`).join("");
}
function renderChat() {
  const chat = $("#chat"); chat.innerHTML = "";
  const cur = currentSession();
  if (!cur || !cur.messages.length) {
    chat.innerHTML = '<div class="hero"><h1 class="hero-logo"><span class="crown">♛</span> ROYAL_OPENCODE</h1><div class="hero-ask" id="hero-ask">Ask anything... <b>"What is the tech stack of this project?"</b> <span class="cursor">&nbsp;</span></div><div class="hero-model-line"><b>Build</b> · <span id="hero-model">openrouter/free</span></div><div class="hero-hints"><span>tab agents</span><span>ctrl+p commands</span><span>@ mention a file</span></div></div>';
    bindHeroAsk();
    return;
  }
  cur.messages.forEach((m) => addMessage(m.role, m.content, false));
  chat.scrollTop = chat.scrollHeight;
}
function renderAll() { renderSessions(); renderFiles(); renderAttached(); renderChat(); }

function persistFiles() {
  const cur = currentSession(); if (cur) { cur.files = files; saveSessions(); }
}

/* Render a message; code blocks get a header with a "View" button that loads the right panel. */
function addMessage(role, content, scroll = true) {
  const chat = $("#chat");
  const welcome = chat.querySelector(".welcome"); if (welcome) welcome.remove();
  const div = document.createElement("div");
  div.className = "msg " + (role === "user" ? "user" : role === "error" ? "error" : "ai");
  const roleEl = document.createElement("div"); roleEl.className = "role";
  roleEl.textContent = role === "user" ? "You" : role === "error" ? "Error" : "ROYAL_OPENCODE";
  div.appendChild(roleEl);
  div.appendChild(renderRich(content));
  chat.appendChild(div);
  if (scroll) chat.scrollTop = chat.scrollHeight;
  return div;
}

function renderRich(text) {
  const frag = document.createDocumentFragment();
  const parts = String(text).split(/```(\w*)\n?([\s\S]*?)```/g);
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 0) {
      if (parts[i]) { const p = document.createElement("div"); p.textContent = parts[i]; frag.appendChild(p); }
    } else if (i % 3 === 1) {
      // language captured; handled with next part
    } else {
      const lang = parts[i - 1] || "code";
      const code = parts[i];
      const bar = document.createElement("div"); bar.className = "code-block-bar";
      const label = document.createElement("span"); label.textContent = lang;
      const viewBtn = document.createElement("button"); viewBtn.textContent = "View in code panel";
      viewBtn.onclick = () => showCode(lang, code);
      bar.append(label, viewBtn); frag.appendChild(bar);
      const pre = document.createElement("pre");
      const codeEl = document.createElement("code"); codeEl.textContent = code;
      pre.appendChild(codeEl); frag.appendChild(pre);
      showCode(lang, code); // latest code block goes to the right panel
    }
  }
  return frag;
}

/* ---------- code panel + diff ---------- */
function showCode(filename, content) {
  lastCode = { filename: filename.includes(".") ? filename : filename + ".txt", content };
  $("#code-filename").value = lastCode.filename;
  const view = $("#code-view");
  view.innerHTML = "";
  const pre = document.createElement("pre"); pre.textContent = content;
  view.appendChild(pre);
  renderDiff();
}
function renderDiff() {
  const dv = $("#diff-view");
  if (!files.length || !lastCode.content) {
    dv.innerHTML = '<p class="muted">Diff view compares the original uploaded file with the fixed code. Upload a file and run Fix Bug first.</p>';
    return;
  }
  const orig = files[0].content.split("\n");
  const fixed = lastCode.content.split("\n");
  const origSet = new Set(orig);
  const fixedSet = new Set(fixed);
  let html = "";
  fixed.forEach((line) => {
    const cls = origSet.has(line) ? "" : ' class="diff-add"';
    html += `<span${cls}>${esc(line) || " "}\n</span>`;
  });
  orig.forEach((line) => {
    if (!fixedSet.has(line)) html += `<span class="diff-del">${esc(line) || " "}\n</span>`;
  });
  dv.innerHTML = `<pre>${html}</pre><p class="muted">Green = added/changed in fixed code · struck-through red = removed from original (${esc(files[0].name)}).</p>`;
}

$("#toggle-diff").onclick = () => {
  const diff = $("#diff-view"), code = $("#code-view");
  const showingDiff = diff.classList.toggle("hidden");
  code.classList.toggle("hidden", !showingDiff);
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === (showingDiff ? "code" : "diff")));
};
$$(".tab").forEach((t) => {
  t.onclick = () => {
    const isDiff = t.dataset.tab === "diff";
    $("#diff-view").classList.toggle("hidden", !isDiff);
    $("#code-view").classList.toggle("hidden", isDiff);
    $$(".tab").forEach((x) => x.classList.toggle("active", x === t));
  };
});
$("#copy-code").onclick = async () => {
  if (!lastCode.content) return;
  await navigator.clipboard.writeText(lastCode.content);
  $("#copy-code").textContent = "Copied ✓"; setTimeout(() => ($("#copy-code").textContent = "Copy"), 1200);
};
$("#download-code").onclick = () => {
  if (!lastCode.content) return;
  const blob = new Blob([lastCode.content], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = $("#code-filename").value || lastCode.filename;
  a.click(); URL.revokeObjectURL(a.href);
};

/* ---------- modes ---------- */
$$("#mode-chips .chip").forEach((chip) => {
  chip.onclick = () => {
    setMode(chip.dataset.mode);
    // Keep the agent pill in sync: Explain = Plan (read-only), others = Build.
    if (mode === "explain" && agent !== "plan") {
      agent = "plan";
      $("#agent-pill").textContent = "📋 Plan";
      $("#agent-pill").classList.add("plan");
      $("#status-agent").textContent = "📋 Plan";
    } else if (mode !== "explain" && agent !== "build") {
      agent = "build";
      $("#agent-pill").textContent = "⚡ Build";
      $("#agent-pill").classList.remove("plan");
      $("#status-agent").textContent = "⚡ Build";
    }
  };
});

/* ---------- files ---------- */
$("#file-input").addEventListener("change", async (e) => {
  for (const f of e.target.files) {
    const text = await f.text();
    files.push({ name: f.name, content: text });
  }
  e.target.value = ""; persistFiles(); renderFiles(); renderAttached();
});
$("#clear-files").onclick = () => { files = []; persistFiles(); renderFiles(); renderAttached(); };
$("#add-pasted").onclick = () => {
  const name = $("#paste-name").value.trim() || "pasted-code.txt";
  const code = $("#paste-code").value;
  if (!code.trim()) return;
  files.push({ name, content: code });
  $("#paste-code").value = ""; persistFiles(); renderFiles(); renderAttached();
};

/* ---------- sessions ---------- */
$("#new-session").onclick = () => newSession();
$("#rename-session").onclick = () => {
  const cur = currentSession(); if (!cur) return;
  const name = prompt("Rename session:", cur.title);
  if (name) { cur.title = name.trim(); saveSessions(); renderSessions(); }
};
$("#delete-session").onclick = () => {
  if (!confirm("Delete this session?")) return;
  sessions = sessions.filter((s) => s.id !== currentId);
  if (!sessions.length) newSession("New session");
  currentId = sessions[0].id; files = currentSession().files || [];
  saveSessions(); renderAll();
};

/* ---------- send ---------- */
async function send() {
  const promptEl = $("#prompt");
  const text = promptEl.value.trim();
  if (!text) return;
  const cur = currentSession(); if (!cur) return;
  cur.messages.push({ role: "user", content: text });
  addMessage("user", text);
  promptEl.value = "";
  const typing = document.createElement("div");
  typing.className = "msg ai typing"; typing.textContent = "ROYAL_OPENCODE is thinking…";
  $("#chat").appendChild(typing);

  try {
    const settings = getSettings();
    const model = settings.model || $("#model-picker").value || undefined;
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: cur.messages, mode, files, model,
        apiKey: settings.apiKey || undefined,
        baseUrl: settings.baseUrl || undefined,
      }),
    });
    const data = await res.json();
    typing.remove();
    if (!res.ok) {
      const err = data.error || `Request failed (HTTP ${res.status})`;
      cur.messages.push({ role: "assistant", content: err });
      addMessage("error", err);
    } else {
      cur.messages.push({ role: "assistant", content: data.reply });
      addMessage("ai", data.reply);
    }
  } catch (e) {
    typing.remove();
    addMessage("error", "Network error: " + e.message);
  }
  saveSessions();
}
$("#send").onclick = send;
$("#prompt").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
});

/* ---------- status ---------- */
function refreshStatus() {
  fetch("/api/health").then((r) => r.json()).then((d) => {
    const settings = getSettings();
    const hasKey = d.hasApiKey || Boolean(settings.apiKey);
    $("#status-dot").className = "dot " + (hasKey ? "on" : "off");
    $("#status-text").textContent = hasKey
      ? `API ready · ${settings.model || d.model}`
      : "No API key — open ⚙️ Settings to add one";
    $("#status-model").textContent = settings.model || d.model;
    const heroModel = $("#hero-model");
    if (heroModel) heroModel.textContent = settings.model || d.model;
  }).catch(() => {
    $("#status-text").textContent = "Server unreachable";
  });
}
refreshStatus();

/* ---------- Opencode TUI details: rotating tips + hero Ask box ---------- */
const TIPS = [
  "Tip: Use plugins to send OS notifications when sessions complete.",
  "Tip: Press ctrl+p for commands, tab to switch agent.",
  "Tip: Type @ to mention a file, / for commands, ! to run a shell command.",
  "Tip: Press ⚙️ Settings to add your free API key.",
  "Tip: /compact summarises a long session to save context.",
  "Tip: /undo reverts the agent's last file change.",
];
let tipIndex = 0;
function rotateTip() {
  const el = $("#composer-tip");
  if (el) el.textContent = TIPS[tipIndex % TIPS.length];
  tipIndex++;
}
setInterval(rotateTip, 8000);
function bindHeroAsk() {
  const ask = $("#hero-ask");
  if (ask) ask.onclick = () => $("#prompt").focus();
}
bindHeroAsk();

/* ---------- Settings modal (API key / provider / model) ---------- */
function openSettings() {
  const s = getSettings();
  $("#settings-provider").value = s.provider || "openrouter";
  $("#settings-key").value = s.apiKey || "";
  $("#settings-base-url").value = s.baseUrl || (PROVIDER_PRESETS[s.provider || "openrouter"] || PROVIDER_PRESETS.openrouter).baseUrl;
  $("#settings-model").value = s.model || (PROVIDER_PRESETS[s.provider || "openrouter"] || PROVIDER_PRESETS.openrouter).model;
  $("#settings-status").textContent = "";
  $("#settings-modal").classList.remove("hidden");
}
function closeSettings() { $("#settings-modal").classList.add("hidden"); }
$("#settings-btn").onclick = openSettings;
$("#settings-close").onclick = closeSettings;
$("#settings-modal").addEventListener("click", (e) => { if (e.target.id === "settings-modal") closeSettings(); });
$("#settings-provider").addEventListener("change", (e) => {
  const p = PROVIDER_PRESETS[e.target.value];
  if (p) {
    if (p.baseUrl) $("#settings-base-url").value = p.baseUrl;
    if (p.model) $("#settings-model").value = p.model;
  }
});
$("#settings-toggle-key").onclick = () => {
  const input = $("#settings-key");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("#settings-toggle-key").textContent = show ? "Hide" : "Show";
};
$("#settings-clear").onclick = () => {
  const s = getSettings(); delete s.apiKey; saveSettings(s);
  $("#settings-key").value = "";
  const st = $("#settings-status");
  st.textContent = "API key cleared from this browser.";
  st.className = "settings-status warn";
  refreshStatus();
};
$("#settings-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const provider = $("#settings-provider").value;
  const apiKey = $("#settings-key").value.trim();
  const baseUrl = $("#settings-base-url").value.trim();
  const model = $("#settings-model").value.trim();
  saveSettings({ provider, apiKey, baseUrl, model });
  const picker = $("#model-picker");
  if (model && [...picker.options].some((o) => o.value === model)) picker.value = model;
  const st = $("#settings-status");
  st.textContent = apiKey ? "✓ Saved! API key is stored only in this browser. Try sending a message." : "✓ Saved (no API key yet — add one to enable the AI).";
  st.className = "settings-status ok";
  refreshStatus();
});

/* ---------- Agent toggle (opencode: Tab switches Build / Plan) ---------- */
$("#agent-pill").onclick = () => setAgent(agent === "build" ? "plan" : "build");
$("#prompt").addEventListener("keydown", (e) => {
  if (e.key === "Tab" && !e.shiftKey && e.target.selectionStart === 0 && e.target.value === "") {
    e.preventDefault();
    setAgent(agent === "build" ? "plan" : "build");
  }
});

/* ---------- Command palette (ctrl+p — like opencode) ---------- */
const COMMANDS = [
  { label: "New session", hint: "/new", run: () => newSession() },
  { label: "Open Settings — add API key", hint: "/settings", run: openSettings },
  { label: "Switch agent: Build / Plan", hint: "tab", run: () => setAgent(agent === "build" ? "plan" : "build") },
  { label: "Mode: Fix Bug", hint: "", run: () => setMode("fix-bug") },
  { label: "Mode: Build Game", hint: "", run: () => setMode("build-game") },
  { label: "Mode: High Coding", hint: "", run: () => setMode("high-coding") },
  { label: "Mode: Explain Code", hint: "", run: () => setMode("explain") },
  { label: "Clear files in this session", hint: "", run: () => { files = []; persistFiles(); renderFiles(); renderAttached(); } },
  { label: "Logout", hint: "", run: () => { localStorage.removeItem("royal-user"); refreshAuthUI(); } },
];
let cmdSelected = 0;
function renderCmdList(filter) {
  const list = $("#cmd-list"); list.innerHTML = "";
  const items = COMMANDS.filter((c) => c.label.toLowerCase().includes(filter.toLowerCase()));
  items.forEach((c, i) => {
    const d = document.createElement("div");
    d.className = "cmd-item" + (i === cmdSelected ? " selected" : "");
    d.innerHTML = `<span>${esc(c.label)}</span><span class="cmd-key">${esc(c.hint)}</span>`;
    d.onclick = () => { closeCmd(); c.run(); };
    list.appendChild(d);
  });
  list._items = items;
  if (!items.length) list.innerHTML = '<div class="cmd-item">No matching command</div>';
}
function openCmd() {
  $("#cmd-palette").classList.remove("hidden");
  $("#cmd-input").value = ""; cmdSelected = 0; renderCmdList("");
  $("#cmd-input").focus();
}
function closeCmd() { $("#cmd-palette").classList.add("hidden"); $("#prompt").focus(); }
$("#cmd-input").addEventListener("input", (e) => { cmdSelected = 0; renderCmdList(e.target.value); });
$("#cmd-input").addEventListener("keydown", (e) => {
  const items = $("#cmd-list")._items || [];
  if (e.key === "ArrowDown") { e.preventDefault(); cmdSelected = Math.min(cmdSelected + 1, items.length - 1); renderCmdList(e.target.value); }
  if (e.key === "ArrowUp") { e.preventDefault(); cmdSelected = Math.max(cmdSelected - 1, 0); renderCmdList(e.target.value); }
  if (e.key === "Enter") { e.preventDefault(); const c = items[cmdSelected]; if (c) { closeCmd(); c.run(); } }
  if (e.key === "Escape") { e.preventDefault(); closeCmd(); }
});
$("#cmd-palette").addEventListener("click", (e) => { if (e.target.id === "cmd-palette") closeCmd(); });
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") { e.preventDefault(); openCmd(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCmd(); }
  if (e.key === "Escape") { closeCmd(); closeSettings(); }
});

/* ---------- Session search + model picker sync ---------- */
$("#session-search").addEventListener("input", (e) => {
  const q = e.target.value.toLowerCase();
  $$("#session-list .session-item").forEach((el) => {
    el.style.display = el.textContent.toLowerCase().includes(q) ? "" : "none";
  });
});
$("#model-picker").addEventListener("change", (e) => {
  const s = getSettings(); s.model = e.target.value; saveSettings(s);
  refreshStatus();
});
// Apply saved settings on load (model picker + status).
(function applySavedSettings() {
  const s = getSettings();
  if (s.model) {
    const picker = $("#model-picker");
    if ([...picker.options].some((o) => o.value === s.model)) picker.value = s.model;
  }
  refreshStatus();
})();

renderAll();
