// Real Linux executable boundaries: a start with no desktop session, and contention.
//
// The service is a console program with no window of its own (ADR-0199 Decision 4), so a start
// that has no display, no session bus and no desktop variables still serves. Four MCP clients
// start at once in such an environment; all four must initialize and converge on one service.
// The lane runs in a fresh test home under the temp directory and never changes an installed
// registration or a browser profile.
import assert from "node:assert/strict";
import { copyFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { binaryDirectory, createHome, delay, openPolicy, samePath, startReason, until } from "../lib/home.mjs";
import { McpEdge } from "../lib/peers.mjs";

assert.equal(process.platform, "linux", "This process-observation lane requires Linux");

/** The variables that tell a program a desktop session exists. */
const DESKTOP_VARIABLES = ["DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "XAUTHORITY"];
const CALLERS = 4;
/** A start that loses the race waits this long for the held lock (LEAVING_LOCK_WAIT, 5 s), plus a margin. */
const CONVERGENCE_MS = 15_000;

// The lab lane also supplies a real shell image, an Ask and a full idle interval.
const observeIdle = process.argv.includes("--observe-idle");
const policy = openPolicy();
if (observeIdle) {
  policy.schema = 5;
  policy.grants = [{ id: "headless", hosts: { allow: ["*"] }, ask: ["read"] }];
}
const home = createHome({ label: "startup", policy });
const shell = join(home.bin, "ghostlight-desktop");
for (const name of DESKTOP_VARIABLES) delete home.environment[name];

/** The processes whose executable is this home's service image. */
function services(image = home.service) {
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).filter((pid) => {
    try {
      return samePath(readlinkSync(`/proc/${pid}/exe`), image);
    } catch {
      return false;
    }
  });
}

try {
  if (observeIdle) copyFileSync(join(binaryDirectory(), "ghostlight-desktop"), shell);
  const clients = Array.from({ length: CALLERS }, () => new McpEdge(home.start(home.edge, ["mcp"])));
  const started = Date.now();
  const initialized = await Promise.all(clients.map((client, index) => client.initialize(`startup recovery ${index}`)));
  assert.equal(initialized.length, CALLERS, "every caller initializes without a desktop session");
  for (const result of initialized) assert.equal(result.serverInfo.name, "ghostlight");
  const status = await home.serviceUp();
  assert.equal(status.started_by, startReason.agent);
  await until(() => services().length === 1, "concurrent clients converge on one service", CONVERGENCE_MS);
  const [survivor] = services();
  assert.equal(Number(survivor), status.pid, "the survivor is the service that answers status");
  await delay(500);
  const later = await home.status();
  assert.equal(later.instance, status.instance, "the ready service survives startup");
  assert.deepEqual(services(), [survivor], "no second service appears after convergence");
  const recovery_ms = Date.now() - started;
  if (observeIdle) {
    assert.deepEqual(services(shell), [], "no shell attaches without a display");
    const refused = await clients[0].facts("browser_navigate", { url: "https://example.com/" });
    assert.equal(refused.status, "blocked");
    assert.equal(refused.effect, "none");
    assert.equal(refused.facts.reason, "capability_denied", "unattended Ask refuses before browser selection");
    assert.deepEqual(services(shell), [], "an Ask cannot start a headless shell");
  }
  const disconnected = Date.now();
  for (const client of clients) client.child.stdin.end();
  if (observeIdle) {
    // Even a status request would reset the timer. Watch only the answering image in /proc.
    const idle = 10 * 60_000;
    await until(() => {
      try {
        return !samePath(readlinkSync(`/proc/${survivor}/exe`), home.service);
      } catch (error) {
        if (error.code === "ENOENT") return true;
        throw error;
      }
    }, "natural service exit after ten minutes", idle + 30_000);
    const elapsed = Date.now() - disconnected;
    assert.ok(elapsed >= idle, "the service did not leave early");
    assert.deepEqual(services(), []);
    assert.deepEqual(services(shell), []);
    console.log("PASS unattended Ask, no desktop and idle exit after", elapsed, "ms");
  }
  console.log(JSON.stringify({ passed: true, callers: CALLERS, recovery_ms, service_pid: status.pid }, null, 2));
} finally {
  await home.cleanup();
}
