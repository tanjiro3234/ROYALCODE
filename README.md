# ♛ ROYALCODE

An opencode-style **Codex** web app: fix bugs in **all** your files, solve game problems, and do high-level coding — with the same dark, session-based UI style as opencode.

- **Fix Bug** — upload files, describe the bug, get every file fixed.
- **Build Game** — describe a game or a game problem, get complete runnable game code.
- **High Coding** — build features, refactor, optimise, architect.
- **Explain Code** — clear explanations of what code does and how to improve it.

Single Node.js service, no heavy build step. Railway-ready.

## Login / Sign Up

The login screen is the **first thing in `public/index.html`** — an
`#auth-overlay` at the top of `<body>`, with Login / Sign Up tabs, email +
password, and Login / Sign Up / Logout buttons in the top bar.

- Sign Up creates an account saved only in that browser (`localStorage`).
- Login checks the email + password against the accounts saved in that browser.
- The app stays behind the login screen until you log in. Logout returns to it.

This is demo auth for now — no password is sent to the server or stored in
GitHub. For real multi-user auth, add a backend user table + sessions later.

## Settings — how to add your API key

Click the **⚙️ Settings** button in the top bar (or press `Ctrl+P` → “Open
Settings”). There you can:

1. Pick a **Provider** — OpenRouter, Groq, Gemini, or Custom. Picking one
   fills in the right Base URL and Model for you.
2. Paste your **API Key** (Show/Hide button beside it).
3. Check / change the **Base URL** and **Model**.
4. Press **Save**. The key is stored only in your browser (`localStorage`) —
   it is never written to GitHub or to any file.

The server uses the key in this order: `LLM_API_KEY` from Railway Variables
first, otherwise the key from Settings. So on Railway, set the Variables and
you don't need Settings at all; locally, Settings is the easiest way.

## Opencode-style UI

The UI copies opencode's look: near-black Terminal TUI colours, centred
`♛ ROYALCODE` logo with an “Ask anything...” home screen, a white
**Build / Plan** agent pill (click it, or press `Tab` in an empty prompt),
a model picker, `Ctrl+P` command palette (`/new`, `/settings`, `/model`…),
a sessions sidebar with search, and a right-hand Code / Diff panel. The
bottom status bar shows the agent, model, and shortcuts — like opencode's TUI.

## Run locally

```bash
cp .env.example .env   # then fill in your key
npm install
npm start
# open http://localhost:3000
```

## Deploy on Railway (free trial)

1. Sign up at [railway.com](https://railway.com) and create a **New Project → Deploy from GitHub repo**.
2. Pick this repo (`tanjiro3234/ROYALCODE`). Railway auto-detects Node.js and runs `npm start`.
3. Go to the service → **Variables** and set:

| Variable | Value | Notes |
|---|---|---|
| `LLM_API_KEY` | your API key | **Required.** Never commit a real key. |
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` | Default. Change for Groq / Gemini (below). |
| `LLM_MODEL` | `openrouter/free` | Default. Pick a model your provider offers. |

4. Click **Generate Domain** under Settings → Networking to get a public URL
   (`*.up.railway.app`). Railway redeploys automatically on every push to `main`.

Railway free trial: new accounts get a 30-day trial with a one-time $5 credit.
After the trial ends (or the $5 is spent) services stop — switch to the Free
plan or upgrade to Hobby, then redeploy. Free-plan services sleep after
5–10 minutes idle and wake on the next request.

## Where to get a free API key

| Provider | Where | Notes |
|---|---|---|
| **OpenRouter** (recommended) | `openrouter.ai` → Keys page (`openrouter.ai/keys`) | Free models end in `:free`, e.g. `openrouter/free`. Key starts `sk-or-v1-`. ~50 free requests/day without credits. |
| **Groq** | `console.groq.com/keys` | Free plan, no card. Key starts `gsk_`. Set `LLM_BASE_URL=https://api.groq.com/openai/v1` and `LLM_MODEL=openai/gpt-oss-120b`. |
| **Gemini** | Google AI Studio → Get API key | Free tier. Set `LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai` and `LLM_MODEL=gemini-flash-latest`. |

> ⚠️ Treat an API key like a password. Never paste it into code, a screenshot,
> or a public repo. If it leaks, delete it in the provider console and make a new one.

## How it works

- `server.js` — Express server. Serves `public/` and `POST /api/chat`, which
  calls any OpenAI-compatible `/chat/completions` endpoint with the mode's
  system prompt + your uploaded/pasted files as context.
- `public/index.html` / `style.css` / `app.js` — opencode-style UI: sessions
  sidebar, file list, chat, model picker, mode chips, and a code panel with
  Copy, Download, and a Diff view (original → fixed).
- Sessions and messages live in the browser (`localStorage`).

## API

- `GET /api/health` — `{ ok, model, baseUrl, hasApiKey }`
- `POST /api/chat` — `{ messages: [{role, content}], mode: "fix-bug" | "build-game" | "high-coding" | "explain", files: [{name, content}], model? }`

## Agent loop (full power)

ROYALCODE is a real coding agent, not just chat. Ask it to create/edit files
or run commands and it loops: LLM → tool calls → your permission → results →
LLM, up to 25 steps, streamed live (SSE) into the terminal UI with tool
blocks, diffs, a todo checklist, and a stop button (Esc).

**Tools** (all inside the sandbox workspace):

| Tool | Permission |
|---|---|
| `list_files`, `read_file`, `search` | auto-allowed |
| `todo_write` | auto-allowed |
| `write_file`, `edit_file`, `bash` | asks first: Allow once / Always allow this session / Deny |

- **Build mode** (default, `⏵⏵ Build mode`): full tools with permission prompts.
- **Plan mode** (`/plan`, `⏸ Plan mode`, or shift+tab): read-only — explores
  and plans, cannot write files or run commands. `/build` switches back.
- **Sandbox:** tools only touch `AGENT_WORKSPACE` (default `./agent-workspace`,
  auto-created). Absolute paths, `..` traversal and symlink escapes are
  blocked. Bash runs with cwd = sandbox, a minimal environment, a 60s
  timeout, and capped output. File reads/writes are capped at 512KB.
- **`/init`** creates `ROYAL.md` in the workspace; if present, its content is
  added to the agent's system prompt on every run. `/files` lists the workspace.
- **Model:** uses your ⚙ Settings key/base URL/model (or `LLM_API_KEY` etc.
  from the environment). The model must support OpenAI-style tool calling —
  free-model quality varies; pick a tool-capable model in Settings if calls fail.

### Extra environment variables

| Variable | Notes |
|---|---|
| `AGENT_WORKSPACE` | Sandbox directory (default `./agent-workspace`) |
| `APP_PASSWORD` | Optional. If set, chat + agent endpoints require an `x-app-password` header (enter it in ⚙ Settings → App Password) with this value |

### ⚠️ Security — read before public hosting

This is **personal-use software**. Anyone who can open the app can ask the
agent to write files and run bash commands in the sandbox (with permission
prompts, but they are the one clicking Allow). The sandbox limits file tools
to the workspace, but bash is not OS-level isolation. **Do not host it
publicly without protection** — set `APP_PASSWORD`, put it behind real
login/auth, or keep it local/private. Never commit a real API key.

### Test

```bash
node test/agent-test.js   # mock-LLM end-to-end: write/read/edit/bash,
                          # permission deny, plan-mode block, traversal block
```
