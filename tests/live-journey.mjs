import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createServer } from "node:http";
import { installedBinDirectory, installedEdge, installedImages } from "./lib/installed.mjs";

const repository = resolve(import.meta.dirname, "..");
const evidencePath = resolve(process.env.GHOSTLIGHT_LIVE_EVIDENCE || join(repository,
  `.tmp/installed-browser/${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}.json`));
const MAX_INVOCATION_RECORDS = 256;
const EXPECTED_TOOLS = [
  "browser_tabs", "browser_navigate", "browser_history", "browser_window",
  "browser_read", "browser_inspect", "browser_find", "browser_screenshot",
  "browser_click", "browser_scroll", "browser_hover", "browser_fill_form",
  "browser_type_text", "browser_press_key", "browser_drag", "browser_wait",
  "browser_dialog", "browser_upload", "browser_execute", "browser_flow",
  "browser_record", "browser_diagnose", "policy_explain"
];
const checks = [];
const evidence = [];
// Saving a browser startup preference can leave an explicit all-open user rule.
// Check the service's effective reach and exclude Ask, even where a grant admits the site.
function allOpen({ capabilities, layers }) {
  const expected = ["action", "execute", "read", "write"];
  if (capabilities.length !== expected.length ||
      !expected.every(name => capabilities.some(line => line.capability === name && line.state === "available"))) return false;
  if (!layers.length) return true;
  const [layer] = layers;
  if (layers.length !== 1 || layer.kind !== "user" || layer.rules.length !== 1 ||
      layer.settings.some(setting => setting.key !== "browser.startup")) return false;
  const [rule] = layer.rules;
  return rule.allow.length === 1 && rule.allow[0] === "*" && !rule.deny.length && !rule.ask?.length &&
    expected.every(name => rule.allowed.includes(name));
}

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function sourceFingerprint() {
  const paths = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--",
    "browser/extension", "tests/live-journey.mjs", "tests/fixtures"], { cwd: repository, windowsHide: true, encoding: "utf8" })
    .split("\0").filter(Boolean).sort();
  return hash(paths.map(path => `${path}\0${existsSync(join(repository, path)) ? hash(readFileSync(join(repository, path))) : "deleted"}\n`).join(""));
}
const report = {
  started_at: new Date().toISOString(),
  transport: "installed MCP -> service -> registered native host -> installed MV3 adapter",
  binaries: {}, passed: false, checks, invocations: evidence, preserved_tab: null,
  failure: { code: "run_incomplete" },
  expected_adapter_and_test_source_sha256: sourceFingerprint(),
  adapter_loading: "Operator must load these extension bytes; source hash alone does not attest the running worker"
};

function writeEvidence() {
  report.recorded_at = new Date().toISOString();
  writeFileSync(evidencePath, JSON.stringify(report, null, 2) + "\n");
}

function failureCode(error) {
  return ["ERR_ASSERTION", "ETIMEDOUT", "EPIPE", "ENOENT", "ECONNRESET", "ERR_MCP_PROTOCOL", "ERR_EVIDENCE_LIMIT"]
    .includes(error?.code) ? error.code : "live_journey_failed";
}

function evidenceToken(value, limit) {
  return typeof value === "string" && value.length <= limit && /^[a-zA-Z0-9_-]+$/.test(value) ? value : null;
}

// Invalidate earlier success before startup, and keep bounded progress if this run is interrupted.
mkdirSync(dirname(evidencePath), { recursive: true });
writeEvidence();

let child;
const pending = new Map();
let nextId = 1;
let stderr = "";

function rejectPending(error) {
  for (const waiter of pending.values()) waiter.reject(error);
  pending.clear();
}

async function request(method, params = {}, timeoutMs = 15000) {
  let record;
  if (method === "tools/call") {
    if (evidence.length >= MAX_INVOCATION_RECORDS) {
      throw Object.assign(new Error("Installed invocation evidence limit reached"), { code: "ERR_EVIDENCE_LIMIT" });
    }
    record = { tool: evidenceToken(params.name, 80), invocation: null, status: null, effect: null };
    evidence.push(record);
    writeEvidence();
  }
  const id = nextId++;
  try {
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(JSON.stringify(id));
        reject(Object.assign(new Error(`Timed out waiting for MCP ${method}${stderr ? `: ${stderr.trim()}` : ""}`), { code: "ETIMEDOUT" }));
      }, timeoutMs);
      const waiter = {
        resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); }
      };
      pending.set(JSON.stringify(id), waiter);
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`, error => {
          if (!error || !pending.delete(JSON.stringify(id))) return;
          waiter.reject(error);
        });
      } catch (error) {
        pending.delete(JSON.stringify(id));
        waiter.reject(error);
      }
    });
    if (record) {
      const result = response.result?.structuredContent;
      record.invocation = evidenceToken(result?.invocation, 128);
      record.status = ["succeeded", "blocked", "failed", "cancelled", "unknown"].includes(result?.status) ? result.status : null;
      record.effect = ["none", "applied", "partial", "unknown"].includes(result?.effect) ? result.effect : null;
      if (response.error) record.failure = { code: "mcp_error", rpc_code: Number.isSafeInteger(response.error.code) ? response.error.code : null };
      else if (!record.tool || !record.invocation || !record.status || !record.effect) record.failure = { code: "invalid_tool_receipt" };
      if (record.failure) throw Object.assign(new Error("Invalid installed tool receipt"), { code: "ERR_MCP_PROTOCOL" });
    }
    return response;
  } catch (error) {
    if (record) record.failure ??= { code: failureCode(error) };
    throw error;
  } finally {
    if (record) writeEvidence();
  }
}

function notify(method, params = {}) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
}

function structured(response) {
  assert.equal(response.error, undefined, JSON.stringify(response.error));
  return response.result.structuredContent;
}

function check(name) { checks.push(name); console.log(`PASS installed: ${name}`); }
async function call(name, args) {
  const response = await request("tools/call", { name, arguments: args }, 45000);
  return structured(response);
}

let capturedMask;
// Serve only a disposable fixture and its captured test image, never arbitrary machine files.
const localFixture = createServer((incoming, response) => {
  if (incoming.url === "/captured-mask.jpg" && capturedMask) {
    response.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
    response.end(capturedMask); return;
  }
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  if (incoming.url === "/editor") {
    response.end(readFileSync(join(repository, "tests/fixtures/contenteditable.html"), "utf8")); return;
  }
  if (incoming.url === "/frames") {
    response.end(`<!doctype html><title>Installed document boundaries</title><h1>Permitted parent</h1>
      <label>Parent field<input aria-label="Parent field" id="parent"></label>
      <iframe title="Separate origin" src="http://127.0.0.1:${localFixture.address().port}/child" style="width:700px;height:200px"></iframe>`); return;
  }
  if (incoming.url === "/child") {
    response.end('<!doctype html><title>Child fixture</title><label>Excluded child sentinel<input aria-label="Excluded child sentinel"></label>'); return;
  }
  if (incoming.url === "/interactions") {
    response.end(`<!doctype html><title>Installed interaction acceptance</title>
      <style>button,input {margin:15px;padding:15px} #drop {margin-left:200px} body {height:3000px}</style>
      <h1>Installed interaction acceptance</h1>
      <input aria-label="Keyboard draft" id="draft">
      <input type="file" aria-label="Evidence attachment" id="file">
      <button id="source" aria-label="Drag source">Drag source</button>
      <button id="drop" aria-label="Drop destination">Drop destination</button>
      <button id="ask" onclick="window.answer=window.prompt('Test prompt')">Test prompt</button>
      <script>
      window.dropped=false; window.dragging=false;
      source.addEventListener('mousedown',()=>window.dragging=true);
      drop.addEventListener('mouseup',()=>{window.dropped=window.dragging;window.dragging=false});
      </script>`); return;
  }
  response.end("<!doctype html><html><head><title>Ghostlight local acceptance</title></head><body><h1>Local development works</h1></body></html>");
});

try {
  const binDir = installedBinDirectory();
  const edgePath = installedEdge(binDir);
  report.binaries = installedImages(binDir);
  writeEvidence();
  child = spawn(edgePath, ["mcp"], { env: process.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  child.on("error", rejectPending);
  child.stdin.on("error", rejectPending);
  child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString("utf8")).slice(-4000); });
  createInterface({ input: child.stdout }).on("line", line => {
    let message;
    try { message = JSON.parse(line); }
    catch { rejectPending(Object.assign(new Error("Invalid MCP protocol frame"), { code: "ERR_MCP_PROTOCOL" })); return; }
    const waiter = pending.get(JSON.stringify(message?.id));
    if (waiter) { pending.delete(JSON.stringify(message.id)); waiter.resolve(message); }
  });
  const initialized = await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "Ghostlight live acceptance", version: "1" }
  });
  assert.equal(initialized.result.serverInfo.name, "ghostlight");
  notify("notifications/initialized");

  const listed = await request("tools/list");
  assert.equal(listed.result.tools.length, EXPECTED_TOOLS.length);
  assert.equal(listed.result.tools.every((tool) => tool.outputSchema === undefined && tool.annotations), true);
  const authority = await call("policy_explain", {});
  assert.equal(authority.status, "succeeded", JSON.stringify(authority));
  assert.ok(allOpen(authority.facts), "This installed acceptance lane requires all-open authority; it never changes policy.");

  await new Promise((resolve, reject) => {
    localFixture.once("error", reject);
    localFixture.listen(0, "127.0.0.1", resolve);
  });
  const localPort = localFixture.address().port;
  let localTab;
  for (const host of ["localhost", "127.0.0.1"]) {
    const localOpened = structured(await request("tools/call", {
      name: "browser_navigate",
      arguments: { url: `http://${host}:${localPort}/`, ...(localTab ? { tab: localTab } : { new_tab: true }) }
    }));
    assert.equal(localOpened.status, "succeeded", JSON.stringify(localOpened));
    localTab = localOpened.facts.tab;
    const localRead = structured(await request("tools/call", {
      name: "browser_read", arguments: { tab: localTab }
    }));
    assert.equal(localRead.status, "succeeded", JSON.stringify(localRead));
    assert.match(localRead.facts.text, /Local development works/);
  }
  const restrictedLocal = structured(await request("tools/call", {
    name: "browser_read", arguments: { tab: localTab, restrict_hosts: ["example.com"] }
  }));
  assert.equal(restrictedLocal.status, "failed", JSON.stringify(restrictedLocal));
  assert.ok(restrictedLocal.next_steps.some(step => step.includes("removed")));
  console.log(JSON.stringify({ localhost: true, loopback: true, retired_input_rejected: true }));

  const editor = await call("browser_navigate", { tab: localTab, url: `http://localhost:${localPort}/editor` });
  assert.equal(editor.status, "succeeded", JSON.stringify(editor));
  const tabEvidence = async script => {
    const result = await call("browser_execute", { tab: localTab, script });
    assert.equal(result.status, "succeeded", JSON.stringify(result)); return result.facts.value;
  };
  const inspectedEditor = await call("browser_inspect", { tab: localTab, scope: "controls", max_items: 100 });
  assert.equal(inspectedEditor.status, "succeeded", JSON.stringify(inspectedEditor));
  const reply = inspectedEditor.facts.items.find(item => item.name === "Reply");
  const shadow = inspectedEditor.facts.items.find(item => item.name === "Shadow reply");
  assert.ok(reply && shadow, JSON.stringify(inspectedEditor));
  const hidden = inspectedEditor.facts.items.find(item => item.name === "Hidden draft helper");
  if (hidden) assert.ok(hidden.state.includes("hidden"));
  const fill = await call("browser_fill_form", { tab: localTab, fields: [
    { target: reply.target, value: "Installed unsent draft\nSecond line" }, { target: shadow.target, value: "Installed shadow draft" }
  ] });
  assert.equal(fill.status, "succeeded", JSON.stringify(fill)); assert.equal(fill.facts.submitted, false);
  let editorValue = await tabEvidence("editorEvidence()");
  assert.equal(editorValue.reply.value, "Installed unsent draft\nSecond line");
  assert.equal(editorValue.reply.rendered, editorValue.reply.value);
  assert.equal(editorValue.shadow.value, "Installed shadow draft"); assert.equal(editorValue.submissions, 0);
  check("ordinary and shadow rich-editor drafts are retained without submission");
  const readOnly = inspectedEditor.facts.items.find(item => item.name === "Read only draft"); assert.ok(readOnly);
  const refusedBatch = await call("browser_fill_form", { tab: localTab, fields: [
    { target: reply.target, value: "MUST_NOT_CHANGE_EARLIER_DRAFT" }, { target: readOnly.target, value: "MUST_NOT_CHANGE_READONLY" }
  ] });
  assert.notEqual(refusedBatch.status, "succeeded", JSON.stringify(refusedBatch));
  const afterRefusal = await tabEvidence("editorEvidence()");
  assert.equal(afterRefusal.reply.value, editorValue.reply.value);
  assert.equal(afterRefusal.readonly, "Protected input"); assert.equal(afterRefusal.submissions, 0);
  check("known ineligible batch field leaves the earlier draft unchanged");
  const typed = await call("browser_type_text", { tab: localTab, target: reply.target, text: "Action-only typing", clear_first: true,
    });
  assert.equal(typed.status, "succeeded", JSON.stringify(typed));
  const afterTyping = await tabEvidence("editorEvidence()");
  assert.equal(afterTyping.reply.value, "Action-only typing"); assert.equal(afterTyping.reply.rendered, "Action-only typing");
  assert.equal(afterTyping.shadow.value, "Installed shadow draft"); assert.equal(afterTyping.submissions, 0);
  const cleared = await call("browser_type_text", { tab: localTab, focused: true, text: "", clear_first: true, });
  assert.equal(cleared.status, "succeeded", JSON.stringify(cleared));
  editorValue = await tabEvidence("editorEvidence()");
  assert.equal(editorValue.reply.value, ""); assert.equal(editorValue.reply.rendered, "");
  assert.equal(editorValue.shadow.value, "Installed shadow draft"); assert.equal(editorValue.submissions, 0);
  check("Action-only targeted typing and focused clearing preserve their actual effects");

  for (const [onError, expected] of [["stop", 1], ["continue", 2]]) {
    await tabEvidence("window.installedEffects = 0; 0");
    const flow = await call("browser_flow", { on_error: onError, steps: [
      { id: "failed", tool: "browser_execute", arguments: { tab: localTab,
        script: "window.installedEffects++; throw new SyntaxError('Illegal return statement');" } },
      { id: "later", tool: "browser_execute", arguments: { tab: localTab, script: "window.installedEffects++; return 2;" } }
    ] });
    assert.equal(flow.status, "unknown", JSON.stringify(flow)); assert.equal(flow.effect, "unknown");
    assert.equal(flow.repeat_safe, false);
    assert.equal(flow.facts.steps[1].status, onError === "stop" ? "not_run" : "succeeded");
    assert.equal(await tabEvidence("window.installedEffects"), expected);
    check(`${onError}: script exceptions execute once and composition keeps truthful progress`);
  }
  const invalid = await call("browser_execute", { tab: localTab, script: "window.installedEffects++; const broken = ();" });
  assert.equal(invalid.status, "failed", JSON.stringify(invalid)); assert.equal(invalid.effect, "none");
  assert.equal(await tabEvidence("window.installedEffects"), 2);
  const awaited = await tabEvidence("await Promise.resolve(); return 7;"); assert.equal(awaited, 7);
  check("syntax refusal has no effect and awaited bare returns retain their value");

  const framed = await call("browser_navigate", { tab: localTab, url: `http://localhost:${localPort}/frames` });
  assert.equal(framed.status, "succeeded", JSON.stringify(framed));
  const unrestricted = await call("browser_read", { tab: localTab });
  assert.equal(unrestricted.status, "succeeded", JSON.stringify(unrestricted));
  assert.match(unrestricted.facts.text, /Excluded child sentinel/);
  assert.ok(!unrestricted.facts.coverage || unrestricted.facts.coverage.excluded_documents === 0);
  const parentFill = await call("browser_flow", { tab: localTab, steps: [
    { tool: "browser_fill_form", arguments: { fields: [
      { selector: { name: "Parent field", role: "textbox", exact: true }, value: "Open parent draft" }
    ] } },
    { tool: "browser_read" }
  ] });
  assert.equal(parentFill.status, "succeeded", JSON.stringify(parentFill));
  assert.equal(parentFill.facts.steps[0].id, "step_1");
  const openScreenshot = structured(await request("tools/call", { name: "browser_screenshot", arguments: { tab: localTab } }, 30000));
  assert.equal(openScreenshot.status, "succeeded", JSON.stringify(openScreenshot));
  assert.equal(await tabEvidence("getComputedStyle(document.querySelector('iframe')).visibility"), "visible");
  assert.equal(typeof await tabEvidence("document.title"), "string");
  check("all-open embedded content remains readable, editable, capturable, and scriptable through the installed native host");

  const succeed = async (name, args) => {
    const result = await call(name, args);
    assert.equal(result.status, "succeeded", `${name}: ${JSON.stringify(result)}`);
    return result;
  };
  await succeed("browser_navigate", { tab: localTab, url: `http://localhost:${localPort}/interactions` });
  await succeed("browser_wait", { tab: localTab, condition: "load_ready" });
  const controls = await succeed("browser_inspect", { tab: localTab, scope: "controls", max_items: 100 });
  const target = name => {
    const item = controls.facts.items.find(item => item.name === name);
    assert.ok(item, `Missing disposable control: ${name}`); return item.target;
  };
  await succeed("browser_type_text", { tab: localTab, target: target("Keyboard draft"), text: "draft" });
  await succeed("browser_press_key", { tab: localTab, target: target("Keyboard draft"), key: "End" });
  assert.equal(await tabEvidence("document.querySelector('#draft').selectionStart"), 5);
  await succeed("browser_drag", { tab: localTab, source_target: target("Drag source"), destination_target: target("Drop destination") });
  assert.equal(await tabEvidence("window.dropped"), true);
  check("real keyboard caret and pointer drag effects reach the document");

  await succeed("browser_upload", { tab: localTab, target: target("Evidence attachment"),
    files: [{ name: "acceptance.txt", data_base64: Buffer.from("Installed upload sentinel").toString("base64") }] });
  assert.equal(await tabEvidence("await document.querySelector('#file').files[0].text()"), "Installed upload sentinel");
  await succeed("browser_upload", { tab: localTab, target: target("Evidence attachment"),
    paths: [join(repository, "tests/fixtures/contenteditable.html")] });
  assert.equal(await tabEvidence("await document.querySelector('#file').files[0].text()"),
    readFileSync(join(repository, "tests/fixtures/contenteditable.html"), "utf8"));
  check("inline and real filesystem attachments arrive byte-exact in the browser");

  await succeed("browser_diagnose", { tab: localTab, source: "console", detail: "all" });
  for (const action of ["respond", "dismiss"]) {
    await succeed("browser_click", { tab: localTab, target: target("Test prompt") });
    const dialog = await succeed("browser_dialog", { tab: localTab, action: "status" });
    assert.equal(dialog.facts.present, true, "The real prompt must be reported as present");
    await succeed("browser_dialog", { tab: localTab, action, ...(action === "respond" ? { text: "Accepted answer" } : {}) });
    assert.equal(await tabEvidence("window.answer"), action === "respond" ? "Accepted answer" : null);
  }
  check("real JavaScript prompts accept text and dismiss without an answer");

  await succeed("browser_diagnose", { tab: localTab, source: "both", detail: "all" });
  await tabEvidence("console.warn('Installed diagnostic sentinel'); await fetch('/diagnostic-ping'); true");
  const diagnosed = await succeed("browser_diagnose", { tab: localTab, source: "console", detail: "all", match: "Installed diagnostic sentinel" });
  assert.match(JSON.stringify(diagnosed.facts), /Installed diagnostic sentinel/);
  const network = await succeed("browser_diagnose", { tab: localTab, source: "network", detail: "all", match: "diagnostic-ping" });
  assert.match(JSON.stringify(network.facts), /diagnostic-ping/);
  check("opt-in console and network diagnostics observe real browser events");

  const originalZoom = await tabEvidence("window.devicePixelRatio");
  await succeed("browser_window", { tab: localTab, action: "zoom", percent: 125 });
  try { assert.notEqual(await tabEvidence("window.devicePixelRatio"), originalZoom); }
  finally { await succeed("browser_window", { tab: localTab, action: "zoom", percent: 100 }); }
  await succeed("browser_scroll", { tab: localTab, direction: "down", amount: "page" });
  assert.ok(await tabEvidence("window.scrollY") > 0);
  await succeed("browser_scroll", { tab: localTab, target: target("Keyboard draft") });
  check("tab zoom and scrolling change the visible browser state");

  const startedRecording = await succeed("browser_record", { tab: localTab, action: "start" });
  assert.equal(startedRecording.facts.state, "recording");
  try {
    await succeed("browser_scroll", { tab: localTab, direction: "down", amount: "small" });
    await succeed("browser_wait", { tab: localTab, condition: "duration", value: "1200" });
    await succeed("browser_record", { action: "stop" });
    const saved = await request("tools/call", { name: "browser_record", arguments: { action: "save" } }, 45000);
    assert.equal(structured(saved).status, "succeeded");
    const gif = saved.result.content.find(item => item.type === "image" && item.mimeType === "image/gif");
    assert.ok(gif); assert.match(Buffer.from(gif.data, "base64").subarray(0, 6).toString(), /^GIF8[79]a$/);
  } finally { await succeed("browser_record", { action: "discard" }); }
  check("browser-owned recording returns a GIF and discards captured bytes");
  await succeed("browser_navigate", { tab: localTab, url: `http://localhost:${localPort}/` });
  await succeed("browser_history", { tab: localTab, action: "back" });
  assert.match((await succeed("browser_read", { tab: localTab })).facts.text, /Installed interaction acceptance/);
  const listedTabs = await succeed("browser_tabs", { action: "list" });
  assert.ok(listedTabs.facts.tabs.some(entry => entry.tab === localTab));
  check("history restores the prior document and the session's own tab listing remains usable");

  const opened = structured(await request("tools/call", {
    name: "browser_navigate",
    arguments: { tab: localTab, url: "https://sylin.org/ghostlight/demo/iframe/" }
  }));
  assert.equal(opened.status, "succeeded", JSON.stringify(opened));
  const tab = opened.facts.tab;
  assert.match(tab, /^tab_/);

  const read = structured(await request("tools/call", {
    name: "browser_read",
    arguments: { tab }
  }));
  assert.equal(read.status, "succeeded", JSON.stringify(read));
  assert.match(read.facts.text, /Apply to the Sylin Foundry/i);
  assert.match(read.facts.text, /Project name/i);
  assert.match(read.facts.text, /Submit application/i);

  const inspected = structured(await request("tools/call", {
    name: "browser_inspect",
    arguments: { tab, scope: "document", max_depth: 8 }
  }));
  assert.equal(inspected.status, "succeeded", JSON.stringify(inspected));
  assert.ok(inspected.facts.nodes > 0, JSON.stringify(inspected));
  assert.ok(Array.isArray(inspected.facts.tree?.children), JSON.stringify(inspected));

  const projectMatches = structured(await request("tools/call", {
    name: "browser_find",
    arguments: { tab, text: "Project name", scope: "control", max_results: 5 }
  }));
  assert.equal(projectMatches.status, "succeeded", JSON.stringify(projectMatches));
  assert.ok(projectMatches.facts.matches.length > 0, JSON.stringify(projectMatches));
  const projectTarget = projectMatches.facts.matches.find((match) => match.role === "textbox")?.target;
  assert.match(projectTarget, /^target_/);

  const submitMatches = structured(await request("tools/call", {
    name: "browser_find",
    arguments: { tab, text: "Submit application", scope: "control", max_results: 5 }
  }));
  assert.equal(submitMatches.status, "succeeded", JSON.stringify(submitMatches));
  const submitTarget = submitMatches.facts.matches.find((match) => match.role === "button")?.target;
  assert.match(submitTarget, /^target_/);

  const waitedForForm = structured(await request("tools/call", {
    name: "browser_wait",
    arguments: { tab, condition: "text_present", value: "Submit application" }
  }));
  assert.equal(waitedForForm.status, "succeeded", JSON.stringify(waitedForForm));

  const hovered = structured(await request("tools/call", {
    name: "browser_hover",
    arguments: { tab, target: projectTarget }
  }));
  assert.equal(hovered.status, "succeeded", JSON.stringify(hovered));

  const targetScreenshotResponse = await request("tools/call", {
    name: "browser_screenshot",
    arguments: { tab, target: projectTarget }
  });
  const targetScreenshot = structured(targetScreenshotResponse);
  assert.equal(targetScreenshot.status, "succeeded", JSON.stringify(targetScreenshot));
  assert.equal(targetScreenshotResponse.result.content[1].type, "image");
  assert.ok(targetScreenshotResponse.result.content[1].data.length > 100);

  const filled = structured(await request("tools/call", {
    name: "browser_fill_form",
    arguments: {
      tab,
      fields: [
        { selector: { name: "Project name", role: "textbox", exact: true }, value: "Composed Lantern" },
        { selector: { name: "Contact email", role: "textbox", exact: true }, value: "test@example.com" },
        { selector: { name: "Repository URL", role: "textbox", exact: true }, value: "https://example.com/lantern" },
        { selector: { name: "Maintainer type", role: "combobox", exact: true }, value: "Individual" },
        { selector: { name: "Build system", role: "combobox", exact: true }, value: "GitHub Actions" },
        { selector: { name: "Notes", role: "textbox", exact: true }, value: "Full-page composed fixture" },
        {
          selector: {
            name: "I maintain this project and can answer questions about its releases.",
            role: "checkbox",
            exact: true
          },
          value: true
        }
      ],
      submit_target: submitTarget,
      expect: {
        condition: "text_present",
        value: "Application received. Nothing left your browser."
      }
    }
  }, 30000));
  assert.equal(filled.status, "succeeded", JSON.stringify(filled));

  const completed = structured(await request("tools/call", {
    name: "browser_wait",
    arguments: {
      tab,
      condition: "text_present",
      value: "Application received. Nothing left your browser."
    }
  }));
  assert.equal(completed.status, "succeeded", JSON.stringify(completed));

  const completedRead = structured(await request("tools/call", {
    name: "browser_read",
    arguments: { tab }
  }));
  assert.equal(completedRead.status, "succeeded", JSON.stringify(completedRead));
  assert.match(completedRead.facts.text, /Application received\. Nothing left your browser\./i);

  const screenshotResponse = await request("tools/call", {
    name: "browser_screenshot",
    arguments: { tab }
  });
  const screenshot = structured(screenshotResponse);
  assert.equal(screenshot.status, "succeeded", JSON.stringify(screenshot));
  assert.match(screenshot.facts.view, /^view_/);
  assert.equal(screenshot.facts.data, undefined);
  assert.equal(screenshotResponse.result.content[0].type, "text");
  assert.equal(screenshotResponse.result.content[1].type, "image");
  assert.equal(screenshotResponse.result.content[1].mimeType, "image/jpeg");
  assert.ok(screenshotResponse.result.content[1].data.length > 1000);

  const regionWidth = Math.max(1, Math.floor(screenshot.facts.width / 2));
  const regionHeight = Math.max(1, Math.floor(screenshot.facts.height / 2));
  const regionResponse = await request("tools/call", {
    name: "browser_screenshot",
    arguments: {
      view: screenshot.facts.view,
      x: Math.floor((screenshot.facts.width - regionWidth) / 2),
      y: Math.floor((screenshot.facts.height - regionHeight) / 2),
      width: regionWidth,
      height: regionHeight
    }
  });
  const region = structured(regionResponse);
  assert.equal(region.status, "succeeded", JSON.stringify(region));
  assert.match(region.facts.view, /^view_/);
  assert.notEqual(region.facts.view, screenshot.facts.view);
  assert.ok(region.facts.width > regionWidth);
  assert.ok(region.facts.height > regionHeight);
  assert.equal(regionResponse.result.content[1].type, "image");
  assert.ok(regionResponse.result.content[1].data.length > 1000);

  const chainedWidth = Math.max(1, Math.floor(region.facts.width / 2));
  const chainedHeight = Math.max(1, Math.floor(region.facts.height / 2));
  const chained = structured(await request("tools/call", {
    name: "browser_screenshot",
    arguments: {
      view: region.facts.view,
      x: Math.floor((region.facts.width - chainedWidth) / 2),
      y: Math.floor((region.facts.height - chainedHeight) / 2),
      width: chainedWidth,
      height: chainedHeight
    }
  }));
  assert.equal(chained.status, "succeeded", JSON.stringify(chained));
  assert.match(chained.facts.view, /^view_/);
  assert.notEqual(chained.facts.view, region.facts.view);
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 1600));

  const closed = structured(await request("tools/call", {
    name: "browser_tabs",
    arguments: { action: "close", tab }
  }));
  const preserved = closed.status === "blocked" && closed.facts.reason === "browser_local_interlock";
  assert.ok(closed.status === "succeeded" || preserved, JSON.stringify(closed));
  if (closed.status === "succeeded") assert.equal(closed.facts.closed, true);
  console.log(JSON.stringify({ live: true, catalog_tools: listed.result.tools.length, opened: true, composed_read: true, composed_inspect: true, composed_find: true, composed_wait: true, framed_hover: true, target_screenshot: true, composed_fill: true, composed_completion: true, screenshot: true, region_screenshot: true, chained_region_screenshot: true, closed: closed.status === "succeeded", preserved }));
  check("live Sylin framed form, local-only submission, and target/viewport/magnified captures");
  report.preserved_tab = preserved ? tab : null;
  const exercised = new Set(evidence.filter(item => item.status === "succeeded").map(item => item.tool));
  report.catalog_coverage = listed.result.tools.map(tool => ({ tool: tool.name, succeeded: exercised.has(tool.name) }));
  assert.ok(report.catalog_coverage.every(item => item.succeeded), "Every advertised tool needs a successful installed invocation");
  assert.equal(sourceFingerprint(), report.expected_adapter_and_test_source_sha256, "Adapter or test source changed during the run");
  report.passed = true;
  report.failure = null;
} catch (error) {
  report.passed = false;
  report.failure = { code: failureCode(error) };
  throw error;
} finally {
  try {
    if (child) { child.stdin.end(); child.kill(); }
    localFixture.closeAllConnections();
    if (localFixture.listening) await new Promise((resolve) => localFixture.close(resolve));
  } catch (error) {
    report.passed = false;
    report.failure = { code: failureCode(error) };
    throw error;
  } finally {
    writeEvidence();
    console.log(`Evidence: ${evidencePath}`);
  }
}
