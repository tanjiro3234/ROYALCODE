/* Screenshot harness: drives the real UI in headless Chrome against a mock LLM.
 * Captures agent-permission.png, agent-desktop.png, agent-mobile.png. */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const MOCK_PORT = 3458, APP_PORT = 3456, CDP_PORT = 9223;
const WS = "/tmp/royal-shot-ws";
const CHROME = process.env.CHROME ||
  require("os").homedir() + "/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome";
const OUT = path.join(__dirname, "..", "screenshots");
fs.rmSync(WS, { recursive: true, force: true });
fs.mkdirSync(WS, { recursive: true });

let seq = 0;
const call = (name, args, text) => ({ role: "assistant", content: text || null,
  tool_calls: [{ id: "c" + (++seq), type: "function", function: { name, arguments: JSON.stringify(args) } }] });
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const { messages } = JSON.parse(body || "{}");
    const n = messages.filter((m) => m.role === "tool").length;
    const steps = [
      () => call("todo_write", { todos: [
        { text: "Create hello.txt", status: "doing" },
        { text: "Edit the greeting", status: "todo" },
        { text: "Verify with bash", status: "todo" }] }, "I'll create the file, edit it, then verify."),
      () => call("write_file", { path: "hello.txt", content: "Hello ROYAL\nline two\n" }),
      () => call("read_file", { path: "hello.txt" }),
      () => call("edit_file", { path: "hello.txt", old_string: "Hello ROYAL", new_string: "Hello ROYALCODE" }),
      () => call("bash", { command: "cat hello.txt && echo BASH_OK" }),
      () => call("todo_write", { todos: [
        { text: "Create hello.txt", status: "done" },
        { text: "Edit the greeting", status: "done" },
        { text: "Verify with bash", status: "done" }] }),
      () => ({ role: "assistant", content: "Done — hello.txt created, edited to ROYALCODE, verified with bash (BASH_OK)." }),
    ];
    const msg = steps[Math.min(n, steps.length - 1)]();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ model: "mock-model",
      choices: [{ message: msg }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
  });
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  const app = spawn("node", ["server.js"], { cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(APP_PORT), AGENT_WORKSPACE: WS }, stdio: "ignore" });
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox",
    `--remote-debugging-port=${CDP_PORT}`, "--user-data-dir=/tmp/chrome-royal-shot",
    "--window-size=1600,1000", "about:blank"], { stdio: "ignore" });
  const consoleErrors = [];
  try {
    let target;
    for (let i = 0; i < 50 && !target; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
        target = list.find((t) => t.type === "page");
      } catch { await wait(200); }
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener("open", r, { once: true }));
    let id = 0; const pending = new Map();
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      if (m.method === "Runtime.exceptionThrown")
        consoleErrors.push(m.params.exceptionDetails?.text || "exception");
      if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
        consoleErrors.push("console.error");
    });
    const cdp = (method, params = {}) => new Promise((resolve) => {
      const mid = ++id; pending.set(mid, resolve);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evaluate = async (expr) => {
      const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
      return r.result?.result?.value;
    };
    const shot = async (name) => {
      const r = await cdp("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(OUT, name), Buffer.from(r.result.data, "base64"));
      console.log("saved", name);
    };
    const waitFor = async (expr, label) => {
      for (let i = 0; i < 100; i++) { if (await evaluate(expr)) return; await wait(150); }
      throw new Error("timeout waiting: " + label);
    };
    const runPrompt = async (capturePermission) => {
      await evaluate(`(() => { const p=document.querySelector('#prompt');
        p.value='create hello.txt, edit greeting to ROYALCODE, verify with bash';
        p.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); })()`);
      let captured = false;
      for (let i = 0; i < 200; i++) {
        const state = await evaluate(`(() => ({
          perm: !!document.querySelector('.permission-box .perm-option:not(:disabled)'),
          done: !!document.querySelector('.done-line') }))()`);
        if (state.done) return;
        if (state.perm) {
          if (capturePermission && !captured) {
            await evaluate(`document.querySelector('#chat').scrollTop=1e9`);
            await wait(250); await shot("agent-permission.png"); captured = true;
          }
          await evaluate(`document.querySelector('.permission-box .perm-option[data-decision="allow"]:not(:disabled)')?.click()`);
        }
        await wait(200);
      }
      throw new Error("agent run did not finish");
    };

    await cdp("Page.enable"); await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride",
      { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    await cdp("Page.navigate", { url: `http://127.0.0.1:${APP_PORT}/` });
    await waitFor(`!!document.querySelector('#prompt')`, "prompt");
    await evaluate(`localStorage.clear(); sessionStorage.clear();
      localStorage.setItem('royal-settings', JSON.stringify({provider:'custom',apiKey:'mock-key',
        baseUrl:'http://127.0.0.1:${MOCK_PORT}/v1',model:'mock-model'})); location.reload();`);
    await waitFor(`document.querySelector('#api-key-status')?.textContent.includes('saved')`, "key saved");
    await runPrompt(true);
    await evaluate(`(() => { const c=document.querySelector('#chat');
      c.scrollTop=(c.scrollHeight-c.clientHeight)*0.45; })()`);
    await wait(300); await shot("agent-desktop.png");

    // Mobile: fresh session, run again
    await cdp("Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await evaluate(`localStorage.removeItem('royal-sessions'); localStorage.removeItem('royal-current'); location.reload();`);
    await waitFor(`document.querySelector('#api-key-status')?.textContent.includes('saved')`, "mobile key");
    await runPrompt(false);
    await evaluate(`document.querySelector('#chat').scrollTop=1e9`);
    await wait(300); await shot("agent-mobile.png");

    console.log("console errors:", consoleErrors.length ? consoleErrors : "none");
    if (consoleErrors.length) process.exitCode = 1;
    ws.close();
  } finally {
    chrome.kill("SIGKILL"); app.kill("SIGKILL"); mock.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
