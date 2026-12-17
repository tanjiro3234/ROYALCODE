/**
 * ROYALCODE agent loop — original code.
 * OpenAI-compatible tool calling, sandboxed to AGENT_WORKSPACE
 * (default ./agent-workspace). Write/edit/bash need user permission
 * over SSE unless the user chose "always allow this session".
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const crypto = require("crypto");

const MAX_STEPS = 25;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_OUTPUT = 20000;
const BASH_TIMEOUT_MS = 60000;
const PERMISSION_TIMEOUT_MS = 5 * 60 * 1000;
const READ_ONLY = new Set(["list_files", "read_file", "search", "todo_write"]);
const NEEDS_PERMISSION = new Set(["write_file", "edit_file", "bash"]);

function workspaceDir() {
  const dir = process.env.AGENT_WORKSPACE
    ? path.resolve(process.env.AGENT_WORKSPACE)
    : path.join(__dirname, "agent-workspace");
  fs.mkdirSync(dir, { recursive: true });
  return fs.realpathSync(dir);
}

/** Resolve a user/model supplied path inside the sandbox or throw. */
function safeResolve(root, rel) {
  if (typeof rel !== "string" || !rel.trim()) throw new Error("path is required");
  if (path.isAbsolute(rel)) throw new Error("Absolute paths are not allowed — use a path inside the workspace");
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error("Path traversal blocked: " + rel);
  }
  // Symlink check: nearest existing ancestor must stay inside the sandbox.
  let probe = abs;
  while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe);
  const real = fs.realpathSync(probe);
  if (real !== root && !real.startsWith(root + path.sep)) {
    throw new Error("Path traversal blocked (symlink): " + rel);
  }
  return abs;
}

const truncate = (s, n = MAX_OUTPUT) =>
  s.length > n ? s.slice(0, n) + `\n… [truncated ${s.length - n} chars]` : s;

/** Small line diff (LCS) for the UI. Caps work for big files. */
function lineDiff(oldText, newText, file) {
  const a = oldText ? oldText.split("\n") : [];
  const b = newText ? newText.split("\n") : [];
  if (a.length > 400 || b.length > 400) {
    return { file, lines: [{ type: "ctx", text: `(${a.length} → ${b.length} lines, diff too large to show)` }] };
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const lines = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { lines.push({ type: "ctx", text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { lines.push({ type: "del", text: a[i] }); i++; }
    else { lines.push({ type: "add", text: b[j] }); j++; }
  }
  while (i < a.length) lines.push({ type: "del", text: a[i++] });
  while (j < b.length) lines.push({ type: "add", text: b[j++] });
  // Keep context tight: drop long unchanged runs.
  const kept = [];
  lines.forEach((l, idx) => {
    if (l.type !== "ctx") return kept.push(l);
    const near = lines.slice(Math.max(0, idx - 2), idx + 3).some((x) => x.type !== "ctx");
    if (near) kept.push(l);
    else if (kept.length && kept[kept.length - 1].type !== "skip") kept.push({ type: "skip", text: "…" });
  });
  return { file, lines: kept.slice(0, 120) };
}

function walk(root, dir, out, depth = 0) {
  if (depth > 6 || out.length >= 500) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries.sort((x, y) => x.name.localeCompare(y.name))) {
    if (["node_modules", ".git"].includes(e.name)) continue;
    const abs = path.join(dir, e.name);
    const rel = path.relative(root, abs);
    if (e.isDirectory()) { out.push(rel + "/"); walk(root, abs, out, depth + 1); }
    else out.push(rel);
    if (out.length >= 500) break;
  }
  return out;
}

function runBash(root, command, signal) {
  return new Promise((resolve) => {
    // Heuristic guardrails; real isolation needs a container (see README).
    if (/(^|[\s;|&])(cd\s+)?(\.\.\/|\/etc\/|\/root\/|\/proc\/|\/sys\/|~\/)/.test(command)) {
      return resolve({ ok: false, output: "Blocked: command tries to leave the workspace sandbox." });
    }
    const child = spawn("/bin/bash", ["-lc", command], {
      cwd: root,
      env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", HOME: root, TERM: "dumb", LANG: "C.UTF-8" },
    });
    let out = "", err = "", killed = false;
    const timer = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, BASH_TIMEOUT_MS);
    const onAbort = () => { killed = true; child.kill("SIGKILL"); };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => { if (out.length < MAX_OUTPUT * 2) out += d; });
    child.stderr.on("data", (d) => { if (err.length < MAX_OUTPUT * 2) err += d; });
    child.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, output: String(e.message) }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      const body = truncate([out, err].filter(Boolean).join("").trim() || "(no output)");
      resolve({ ok: code === 0 && !killed, output: body, exitCode: code, timedOut: killed });
    });
  });
}

const TOOL_DEFS = [
  { type: "function", function: { name: "list_files", description: "List files in the workspace (recursive).",
    parameters: { type: "object", properties: { path: { type: "string", description: "Subdirectory, default workspace root" } } } } },
  { type: "function", function: { name: "read_file", description: "Read a text file in the workspace.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "write_file", description: "Create or overwrite a text file in the workspace. Needs user permission.",
    parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
  { type: "function", function: { name: "edit_file", description: "Replace an exact unique string in a file. Needs user permission.",
    parameters: { type: "object", properties: { path: { type: "string" }, old_string: { type: "string" }, new_string: { type: "string" } },
      required: ["path", "old_string", "new_string"] } } },
  { type: "function", function: { name: "search", description: "Search file contents (plain text) in the workspace.",
    parameters: { type: "object", properties: { query: { type: "string" }, path: { type: "string" } }, required: ["query"] } } },
  { type: "function", function: { name: "bash", description: "Run a shell command in the workspace. Needs user permission. 60s timeout.",
    parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } } },
  { type: "function", function: { name: "todo_write", description: "Update the visible todo checklist.",
    parameters: { type: "object", properties: { todos: { type: "array", items: { type: "object",
      properties: { text: { type: "string" }, status: { type: "string", enum: ["todo", "doing", "done"] } },
      required: ["text", "status"] } } }, required: ["todos"] } } },
];

async function executeTool(root, name, args, ctx) {
  switch (name) {
    case "list_files": {
      const dir = args.path ? safeResolve(root, args.path) : root;
      const files = walk(root, dir, []);
      return { ok: true, summary: `${files.length} entries`, output: files.join("\n") || "(empty workspace)" };
    }
    case "read_file": {
      const abs = safeResolve(root, args.path);
      const st = fs.statSync(abs);
      if (!st.isFile()) throw new Error("Not a file: " + args.path);
      if (st.size > MAX_FILE_BYTES) throw new Error("File too large to read (" + st.size + " bytes)");
      const content = fs.readFileSync(abs, "utf8");
      return { ok: true, summary: `Read ${content.split("\n").length} lines`, output: truncate(content, 60000) };
    }
    case "write_file": {
      const abs = safeResolve(root, args.path);
      const content = String(args.content ?? "");
      if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error("Content too large");
      const old = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      return { ok: true, summary: `${old ? "Updated" : "Created"} ${args.path} (${content.split("\n").length} lines)`,
        output: "Wrote " + args.path, diff: lineDiff(old, content, args.path) };
    }
    case "edit_file": {
      const abs = safeResolve(root, args.path);
      const old = fs.readFileSync(abs, "utf8");
      const count = old.split(args.old_string).length - 1;
      if (count === 0) throw new Error("old_string not found in " + args.path);
      if (count > 1) throw new Error("old_string appears " + count + " times — make it unique");
      const next = old.replace(args.old_string, args.new_string);
      fs.writeFileSync(abs, next);
      return { ok: true, summary: `Edited ${args.path}`, output: "Edited " + args.path, diff: lineDiff(old, next, args.path) };
    }
    case "search": {
      const base = args.path ? safeResolve(root, args.path) : root;
      const hits = [];
      for (const rel of walk(root, base, [])) {
        if (rel.endsWith("/") || hits.length >= 100) continue;
        const abs = path.join(root, rel);
        try {
          if (fs.statSync(abs).size > MAX_FILE_BYTES) continue;
          fs.readFileSync(abs, "utf8").split("\n").forEach((line, i) => {
            if (line.includes(args.query) && hits.length < 100) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 200)}`);
          });
        } catch { /* binary/unreadable */ }
      }
      return { ok: true, summary: `Found ${hits.length} matches`, output: hits.join("\n") || "No matches" };
    }
    case "bash": {
      const r = await runBash(root, String(args.command || ""), ctx.signal);
      return { ok: r.ok, summary: r.timedOut ? "Timed out / stopped" : `Exit ${r.exitCode}`,
        output: r.output };
    }
    case "todo_write": {
      const todos = (Array.isArray(args.todos) ? args.todos : []).slice(0, 20)
        .map((t) => ({ text: String(t.text || ""), status: ["todo", "doing", "done"].includes(t.status) ? t.status : "todo" }));
      ctx.emit("todo", { todos });
      return { ok: true, summary: "Todos updated", output: todos.map((t) => `[${t.status}] ${t.text}`).join("\n") };
    }
    default:
      throw new Error("Unknown tool: " + name);
  }
}

function describeCall(name, args) {
  if (name === "bash") return args.command || "";
  if (name === "search") return JSON.stringify(args.query || "");
  if (name === "todo_write") return (args.todos || []).length + " todos";
  return args.path || "";
}

/** Register agent routes on the Express app. getConfig: () => ({apiKey, baseUrl, model}) */
function registerAgent(app, getConfig) {
  const runs = new Map(); // runId -> {controller, permissions:Map, alwaysAllow:Set}

  const gate = (req, res, next) => {
    const pw = process.env.APP_PASSWORD;
    if (pw && req.headers["x-app-password"] !== pw) {
      return res.status(401).json({ error: "APP_PASSWORD required (x-app-password header)." });
    }
    next();
  };

  app.get("/api/agent/files", gate, (_req, res) => {
    const root = workspaceDir();
    res.json({ workspace: "agent-workspace", files: walk(root, root, []) });
  });

  app.post("/api/agent/init", gate, (_req, res) => {
    const root = workspaceDir();
    const file = path.join(root, "ROYAL.md");
    if (fs.existsSync(file)) return res.json({ ok: true, created: false, message: "ROYAL.md already exists in the workspace." });
    const files = walk(root, root, []).slice(0, 50);
    const content = `# ROYAL.md — project instructions for ROYALCODE\n\n` +
      `Write project rules here. ROYALCODE reads this file before every agent run.\n\n` +
      `## Project\n- (describe the project)\n\n## Rules\n- Keep changes small and verify with tests.\n\n` +
      `## Files\n${files.length ? files.map((f) => "- " + f).join("\n") : "- (workspace is empty)"}\n`;
    fs.writeFileSync(file, content);
    res.json({ ok: true, created: true, message: "Created ROYAL.md in the workspace.", content });
  });

  app.post("/api/agent/permission", gate, (req, res) => {
    const { runId, permissionId, decision } = req.body || {};
    const run = runs.get(runId);
    const pending = run && run.permissions.get(permissionId);
    if (!pending) return res.status(404).json({ error: "No pending permission request." });
    run.permissions.delete(permissionId);
    if (decision === "always") run.alwaysAllow.add(pending.tool);
    pending.resolve(decision === "allow" || decision === "always");
    res.json({ ok: true });
  });

  app.post("/api/agent/stop", gate, (req, res) => {
    const run = runs.get((req.body || {}).runId);
    if (run) run.controller.abort();
    res.json({ ok: true, stopped: Boolean(run) });
  });

  app.post("/api/agent", gate, async (req, res) => {
    const body = req.body || {};
    const env = getConfig();
    const apiKey = (typeof body.apiKey === "string" && body.apiKey.trim()) || env.apiKey;
    const baseUrl = ((typeof body.baseUrl === "string" && body.baseUrl.trim()) || env.baseUrl).replace(/\/$/, "");
    const model = body.model || env.model;
    const planMode = body.mode === "plan";
    const history = (Array.isArray(body.messages) ? body.messages : [])
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .slice(-30);
    if (!history.length) return res.status(400).json({ error: "messages is required." });

    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    const emit = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };

    if (!apiKey) {
      emit("error", { message: "No API key yet. Tap ⚙ Settings (top right), add a free OpenRouter/Groq/Gemini key, Save — then ask again." });
      return res.end();
    }

    const root = workspaceDir();
    const runId = crypto.randomUUID();
    const run = { controller: new AbortController(), permissions: new Map(),
      alwaysAllow: new Set(Array.isArray(body.alwaysAllow) ? body.alwaysAllow : []) };
    runs.set(runId, run);
    res.on("close", () => { if (!res.writableEnded) run.controller.abort(); });
    emit("start", { runId, mode: planMode ? "plan" : "build", model });

    let royalMd = "";
    try { royalMd = fs.readFileSync(path.join(root, "ROYAL.md"), "utf8").slice(0, 8000); } catch { /* none */ }
    const system = [
      "You are ROYALCODE, a coding agent working inside a sandboxed workspace.",
      "Use tools to inspect and change files. Paths are relative to the workspace root; never use absolute paths or ..",
      planMode
        ? "PLAN MODE: read-only. Explore with list_files/read_file/search, keep a todo list, then give a clear plan. Do NOT write files or run commands."
        : "BUILD MODE: you may write/edit files and run bash, but the user must approve each write/edit/bash. Prefer small edits, then verify (read back or run a test).",
      "Start multi-step work with todo_write and update it as you go. Keep final answers short: what changed, how verified.",
      royalMd ? "\nProject instructions (ROYAL.md):\n" + royalMd : "",
    ].join("\n");

    const messages = [{ role: "system", content: system }, ...history];
    const tools = planMode ? TOOL_DEFS.filter((t) => READ_ONLY.has(t.function.name)) : TOOL_DEFS;
    let usage = { prompt_tokens: 0, completion_tokens: 0 };
    const started = Date.now();

    const askPermission = (tool, args, callId) => new Promise((resolve) => {
      const permissionId = crypto.randomUUID();
      const timer = setTimeout(() => { run.permissions.delete(permissionId); resolve(false); }, PERMISSION_TIMEOUT_MS);
      run.permissions.set(permissionId, { tool, resolve: (v) => { clearTimeout(timer); resolve(v); } });
      let diff = null;
      if (tool === "write_file") {
        let old = "";
        try { old = fs.readFileSync(safeResolve(root, args.path), "utf8"); } catch { /* new file */ }
        diff = lineDiff(old, String(args.content ?? ""), args.path);
      } else if (tool === "edit_file") {
        try {
          const old = fs.readFileSync(safeResolve(root, args.path), "utf8");
          diff = lineDiff(old, old.replace(args.old_string, args.new_string), args.path);
        } catch { /* shown as plain request */ }
      }
      emit("permission_request", { runId, permissionId, id: callId, tool, detail: describeCall(tool, args), diff });
    });

    try {
      for (let step = 1; step <= MAX_STEPS; step++) {
        if (run.controller.signal.aborted) { emit("error", { message: "Stopped." }); break; }
        emit("step", { step, maxSteps: MAX_STEPS });
        const upstream = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          signal: run.controller.signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model, messages, tools, tool_choice: "auto", temperature: 0.3 }),
        });
        const data = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          const msg = data?.error?.message || `HTTP ${upstream.status}`;
          emit("error", { message: `LLM provider error: ${msg}. If this model does not support tool calling, pick a tool-capable model in ⚙ Settings.` });
          break;
        }
        if (data.usage) {
          usage.prompt_tokens += data.usage.prompt_tokens || 0;
          usage.completion_tokens += data.usage.completion_tokens || 0;
        }
        const msg = data?.choices?.[0]?.message || {};
        const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        if (msg.content) emit("text", { content: msg.content });
        if (!calls.length) {
          emit("done", { steps: step, usage, elapsedMs: Date.now() - started, alwaysAllow: [...run.alwaysAllow] });
          break;
        }
        messages.push({ role: "assistant", content: msg.content || null, tool_calls: calls });
        for (const call of calls) {
          const name = call.function?.name || "unknown";
          let args = {};
          try { args = JSON.parse(call.function?.arguments || "{}"); } catch { /* empty */ }
          emit("tool_start", { id: call.id, tool: name, detail: describeCall(name, args) });
          let result;
          if (planMode && !READ_ONLY.has(name)) {
            result = { ok: false, summary: "Blocked in Plan mode", output: "Plan mode is read-only. Switch to Build mode (shift+tab) to make changes." };
          } else if (NEEDS_PERMISSION.has(name) && !run.alwaysAllow.has(name)) {
            const allowed = await askPermission(name, args, call.id);
            if (!allowed) result = { ok: false, summary: "Denied by user", output: "The user denied this action. Ask what to do differently; do not retry the same action." };
          }
          if (!result) {
            try { result = await executeTool(root, name, args, { emit, signal: run.controller.signal }); }
            catch (e) { result = { ok: false, summary: "Error", output: String(e.message || e) }; }
          }
          emit("tool_result", { id: call.id, tool: name, ok: result.ok, summary: result.summary,
            output: truncate(String(result.output || ""), 4000), diff: result.diff || null });
          messages.push({ role: "tool", tool_call_id: call.id, content: truncate(String(result.output || result.summary), 12000) });
        }
        if (step === MAX_STEPS) emit("error", { message: `Stopped after ${MAX_STEPS} steps (limit). Ask me to continue.` });
      }
    } catch (e) {
      if (run.controller.signal.aborted) emit("error", { message: "Stopped." });
      else emit("error", { message: "Agent error: " + e.message });
    } finally {
      runs.delete(runId);
      res.end();
    }
  });
}

module.exports = { registerAgent, workspaceDir };
