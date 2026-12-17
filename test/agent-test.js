/* End-to-end agent loop test with a MOCK OpenAI-compatible LLM.
 * No real API key. Run: node test/agent-test.js
 * Mock behaviour is driven by markers in the user prompt:
 *   MAIN / DENY / PLAN / TRAVERSAL / SCREENSHOT
 */
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const MOCK_PORT = 3457, APP_PORT = 3456;
const WS = fs.mkdtempSync(path.join(os.tmpdir(), "royal-agent-test-"));
let callSeq = 0;
const toolCall = (name, args) => ({
  id: "call_" + (++callSeq), type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const reply = (message) => ({
  id: "mock", model: "mock-model",
  choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
});

const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const { messages } = JSON.parse(body || "{}");
    const user = [...messages].reverse().find((m) => m.role === "user")?.content || "";
    const toolResults = messages.filter((m) => m.role === "tool").length;
    const send = (msg) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(reply(msg))); };
    const call = (name, args, text) => send({ role: "assistant", content: text || null, tool_calls: [toolCall(name, args)] });
    const done = (text) => send({ role: "assistant", content: text });

    if (user.includes("DENY")) {
      if (toolResults === 0) return call("write_file", { path: "denied.txt", content: "should not exist\n" });
      return done("Write was denied, stopping as asked.");
    }
    if (user.includes("PLAN")) {
      if (toolResults === 0) return call("write_file", { path: "plan.txt", content: "nope\n" });
      return done("Plan: create plan.txt in Build mode.");
    }
    if (user.includes("TRAVERSAL")) {
      if (toolResults === 0) return call("read_file", { path: "../server.js" });
      return done("Traversal was blocked.");
    }
    // MAIN / SCREENSHOT: todo -> write -> read -> edit -> bash -> todo done -> final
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
      () => done("Done — hello.txt created, edited to ROYALCODE, verified with bash (BASH_OK)."),
    ];
    steps[Math.min(toolResults, steps.length - 1)]();
  });
});

async function runAgent(prompt, { mode = "build", approve = true } = {}) {
  const res = await fetch(`http://127.0.0.1:${APP_PORT}/api/agent`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: prompt }], mode,
      apiKey: "mock-key", baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`, model: "mock-model" }),
  });
  const events = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
      let event = "message", data = "";
      chunk.split("\n").forEach((l) => {
        if (l.startsWith("event:")) event = l.slice(6).trim();
        if (l.startsWith("data:")) data += l.slice(5).trim();
      });
      if (!data) continue;
      const parsed = JSON.parse(data);
      events.push({ event, data: parsed });
      if (event === "permission_request") {
        await fetch(`http://127.0.0.1:${APP_PORT}/api/agent/permission`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: parsed.runId, permissionId: parsed.permissionId,
            decision: approve ? "allow" : "deny" }),
        });
      }
    }
  }
  return events;
}

const assert = (cond, label) => {
  console.log((cond ? "PASS" : "FAIL") + "  " + label);
  if (!cond) process.exitCode = 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  const app = spawn("node", ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(APP_PORT), AGENT_WORKSPACE: WS },
    stdio: ["ignore", "pipe", "pipe"],
  });
  app.stderr.on("data", (d) => process.stderr.write("[app] " + d));
  try {
    for (let i = 0; i < 50; i++) {
      try { const h = await (await fetch(`http://127.0.0.1:${APP_PORT}/api/health`)).json();
        if (h.ok) break; } catch { await wait(100); }
    }
    const health = await (await fetch(`http://127.0.0.1:${APP_PORT}/api/health`)).json();
    assert(health.ok && health.app === "ROYALCODE", "/api/health ok");
    const index = await fetch(`http://127.0.0.1:${APP_PORT}/`);
    assert(index.status === 200, "index 200");

    // 1) MAIN loop
    const ev = await runAgent("MAIN create hello file");
    const types = ev.map((e) => e.event);
    assert(types.includes("todo"), "todo event streamed");
    assert(ev.filter((e) => e.event === "permission_request").length === 3,
      "permission requested for write+edit+bash (3)");
    const results = ev.filter((e) => e.event === "tool_result");
    assert(results.every((e) => e.data.ok), "all tool results ok: " +
      results.map((e) => e.data.tool).join(","));
    const hello = fs.readFileSync(path.join(WS, "hello.txt"), "utf8");
    assert(hello.includes("Hello ROYALCODE"), "file created AND edited in sandbox: " + JSON.stringify(hello));
    const bashOut = results.find((e) => e.data.tool === "bash")?.data.output || "";
    assert(bashOut.includes("BASH_OK") && bashOut.includes("Hello ROYALCODE"),
      "bash output returned with edited content");
    const diff = results.find((e) => e.data.tool === "edit_file")?.data.diff;
    assert(diff && diff.lines.some((l) => l.type === "add" && l.text.includes("ROYALCODE")),
      "edit diff has +ROYALCODE line");
    assert(types.includes("done"), "done event with steps/usage");
    const doneEv = ev.find((e) => e.event === "done");
    console.log("     steps=" + doneEv.data.steps + " tokens=" +
      (doneEv.data.usage.prompt_tokens + doneEv.data.usage.completion_tokens));

    // 2) DENY blocks write
    const ev2 = await runAgent("DENY write a file", { approve: false });
    assert(!fs.existsSync(path.join(WS, "denied.txt")), "denied write did NOT create file");
    assert(ev2.some((e) => e.event === "tool_result" && !e.data.ok &&
      /Denied/.test(e.data.summary)), "deny tool_result reported");

    // 3) PLAN mode blocks write even if model tries
    const ev3 = await runAgent("PLAN make a file", { mode: "plan" });
    assert(!fs.existsSync(path.join(WS, "plan.txt")), "plan mode did NOT create file");
    assert(ev3.some((e) => e.event === "tool_result" && /Plan mode/.test(e.data.summary)),
      "plan block reported");

    // 4) Path traversal blocked
    const ev4 = await runAgent("TRAVERSAL read outside");
    assert(ev4.some((e) => e.event === "tool_result" && !e.data.ok &&
      /traversal/i.test(e.data.output)), "path traversal ../server.js blocked");

    // 5) /init creates ROYAL.md
    const init = await (await fetch(`http://127.0.0.1:${APP_PORT}/api/agent/init`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
    assert(init.created && fs.existsSync(path.join(WS, "ROYAL.md")), "/init created ROYAL.md");

    console.log(process.exitCode ? "\nSOME TESTS FAILED" : "\nALL AGENT TESTS PASSED");
  } finally {
    app.kill("SIGKILL");
    mock.close();
    fs.rmSync(WS, { recursive: true, force: true });
  }
})();
