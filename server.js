/**
 * ROYALCODE — opencode-style Codex web app (single service, Railway-ready)
 *
 * Backend: Express serves the static UI and proxies chat to any
 * OpenAI-compatible chat-completions API. No API key is ever hardcoded.
 *
 * Env vars (set in Railway > Variables, never commit a real key):
 *   LLM_API_KEY        - API key (or OPENROUTER_API_KEY as a fallback alias)
 *                        If no env key is set, the app also accepts the key the
 *                        user saves in Settings (stored in their browser only).
 *   LLM_BASE_URL       - default https://openrouter.ai/api/v1
 *                        Groq:   https://api.groq.com/openai/v1
 *                        Gemini: https://generativelanguage.googleapis.com/v1beta/openai
 *   LLM_MODEL          - default openrouter/free
 *   PORT               - set by Railway automatically; defaults to 3000 locally
 */
const express = require("express");
const path = require("path");
const { registerAgent } = require("./agent");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const SYSTEM_PROMPTS = {
  "fix-bug": `You are ROYALCODE, an expert senior software engineer and debugger, like opencode's agent.
The user will paste code and/or upload files that contain bugs. Your job:
1. Find every bug in ALL files provided — syntax, logic, runtime, edge cases, security.
2. Explain each bug briefly (file, line/area, cause).
3. Return the FULL corrected file(s), one fenced code block per file, with the file name as the language/filename header.
4. Never invent files the user did not provide. Keep the fix minimal and correct.
If the user reports a game problem (crash, freeze, lag, broken mechanic), diagnose the cause first, then give the fixed code.`,
  "build-game": `You are ROYALCODE, an expert game developer and coding agent, like opencode's agent.
The user wants a game or a game feature fixed/built. Your job:
1. Diagnose any game problem described (crash, freeze, lag, broken physics, AI, scoring, input).
2. Build complete, runnable game code (HTML5 Canvas + JS by default unless the user asks for another stack).
3. Return full files in fenced code blocks with filenames. Keep it playable end-to-end: game loop, input, collision, score, game-over/restart.
4. List how to run it in 2-3 short steps.`,
  "high-coding": `You are ROYALCODE, a senior staff engineer and coding agent, like opencode's agent.
The user wants high-level coding: features, architecture, performance, refactoring, algorithms.
Your job:
1. Plan briefly (2-4 bullets), then implement.
2. Write clean, production-quality, complete code — full files in fenced code blocks with filenames.
3. Handle edge cases, errors, and performance. Add short comments only where the logic is non-obvious.
4. End with a short note on what was built and how to extend it.`,
  "explain": `You are ROYALCODE, an expert code tutor.
Explain the provided code clearly and simply: what it does, how each part works, where bugs or risks hide, and how to improve it. Use short sections and small code snippets. No need to rewrite the whole file unless asked.`,
};

const DEFAULT_SYSTEM =
  "You are ROYALCODE, an expert coding agent like opencode. Answer with complete, runnable code in fenced code blocks with filenames, and keep explanations short.";

function getConfig() {
  return {
    apiKey: process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || "",
    baseUrl: (process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, ""),
    model: process.env.LLM_MODEL || "openrouter/free",
  };
}

app.get("/api/health", (_req, res) => {
  const { baseUrl, model, apiKey } = getConfig();
  res.json({ ok: true, app: "ROYALCODE", model, baseUrl, hasApiKey: Boolean(apiKey) });
});

app.get("/api/config", (_req, res) => {
  const { baseUrl, model, apiKey } = getConfig();
  // Never expose the key itself.
  res.json({ baseUrl, model, hasApiKey: Boolean(apiKey) });
});

// Optional APP_PASSWORD gate (same x-app-password header as agent routes).
const appPasswordGate = (req, res, next) => {
  const pw = process.env.APP_PASSWORD;
  if (pw && req.headers["x-app-password"] !== pw) {
    return res.status(401).json({ error: "APP_PASSWORD required (x-app-password header)." });
  }
  next();
};

app.post("/api/chat", appPasswordGate, async (req, res) => {
  const body = req.body || {};
  // API key: Railway env var wins; otherwise accept the key the user saved
  // in Settings (stored only in their browser, sent with this request).
  const env = getConfig();
  const apiKey = env.apiKey || (typeof body.apiKey === "string" ? body.apiKey.trim() : "");
  const baseUrl = (typeof body.baseUrl === "string" && body.baseUrl.trim()
    ? body.baseUrl.trim() : env.baseUrl).replace(/\/$/, "");
  const model = body.model || env.model;
  if (!apiKey) {
    return res.status(400).json({
      error:
        "No LLM API key is configured. Open ⚙️ Settings in the app and add a free key (OpenRouter, Groq, or Google AI Studio), or set LLM_API_KEY in Railway > Variables, then redeploy.",
    });
  }

  const { messages = [], mode = "high-coding", files = [], model: requestedModel } = body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "messages is required (array with at least one user message)." });
  }

  const system = SYSTEM_PROMPTS[mode] || DEFAULT_SYSTEM;
  let context = "";
  if (Array.isArray(files) && files.length) {
    const parts = files
      .filter((f) => f && (f.content || f.name))
      .map((f) => `--- FILE: ${f.name || "unnamed"} ---\n${f.content || ""}`)
      .join("\n\n");
    if (parts) context = `\n\nFiles provided by the user (fix bugs in ALL of these files when the mode is Fix Bug):\n${parts}`;
  }

  const chatMessages = [
    { role: "system", content: system + context },
    ...messages.filter((m) => m && m.role && typeof m.content === "string").slice(-30),
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);

  try {
    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: requestedModel || model,
        messages: chatMessages,
        temperature: 0.3,
      }),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const msg = data?.error?.message || data?.message || `Upstream error (HTTP ${upstream.status})`;
      return res.status(502).json({ error: `LLM provider error: ${msg}` });
    }
    const reply = data?.choices?.[0]?.message?.content || "";
    if (!reply) return res.status(502).json({ error: "LLM provider returned an empty reply." });
    res.json({ reply, model: data?.model || requestedModel || model });
  } catch (err) {
    res.status(502).json({ error: `Could not reach the LLM provider at ${baseUrl}: ${err.message}` });
  } finally {
    clearTimeout(timeout);
  }
});

// Agent loop: POST /api/agent (SSE), /api/agent/permission, /api/agent/stop,
// /api/agent/init, GET /api/agent/files. Sandboxed to AGENT_WORKSPACE.
registerAgent(app, getConfig);

// SPA fallback: any unknown route serves the app.
app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`ROYALCODE running on port ${PORT}`);
});
