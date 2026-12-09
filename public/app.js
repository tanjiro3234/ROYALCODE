/* ROYAL_OPENCODE frontend — sessions in localStorage, multi-file context, code + diff panel */
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let mode = "fix-bug";
let sessions = JSON.parse(localStorage.getItem("royal-sessions") || "[]");
let currentId = localStorage.getItem("royal-current") || null;
let files = []; // {name, content} — multi-file context for this session
let lastCode = { filename: "output.txt", content: "" };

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
    chat.innerHTML = document.querySelector(".welcome")?.outerHTML ||
      '<div class="welcome"><h1>♛ ROYAL_OPENCODE</h1><p>Ask something to start.</p></div>';
    // keep the welcome block (it was wiped on first render)
    if (!chat.querySelector(".welcome")) {
      chat.innerHTML = '<div class="welcome"><h1>♛ ROYAL_OPENCODE</h1><p>Your opencode-style Codex. Fix bugs in <b>all files</b>, solve game problems, and build high-level code.</p><p class="muted">Set <code>LLM_API_KEY</code> in Railway Variables to enable the AI.</p></div>';
    }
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
    mode = chip.dataset.mode;
    $$("#mode-chips .chip").forEach((c) => c.classList.toggle("active", c === chip));
    $("#prompt").placeholder = {
      "fix-bug": "Describe the bug… (your uploaded files are included automatically)",
      "build-game": "Describe the game or the game problem…",
      "high-coding": "Describe what to build, refactor, or optimise…",
      explain: "Ask what the code does, or what to improve…",
    }[mode];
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
    const model = $("#model-picker").value || undefined;
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: cur.messages, mode, files, model }),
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
fetch("/api/health").then((r) => r.json()).then((d) => {
  $("#status-dot").className = "dot " + (d.hasApiKey ? "on" : "off");
  $("#status-text").textContent = d.hasApiKey
    ? `API ready · ${d.model}`
    : "No API key — set LLM_API_KEY in Railway Variables";
}).catch(() => {
  $("#status-text").textContent = "Server unreachable";
});

renderAll();
