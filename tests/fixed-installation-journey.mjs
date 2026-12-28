// The fixed home and bin on real executables, in a test home with an isolated user profile.
//   - only the copy in `<home>/bin` serves; a copy anywhere else refuses;
//   - a carrier copy (the downloaded package) installs itself into `bin` on first use and
//     afterwards only hands over;
//   - replacing the service image under a running MCP edge keeps the same edge process, the same
//     session and the same catalog.
// This proves executable custody and relay continuity, not an installed browser journey.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { EDGE_NAME, SERVICE_NAME, binaryDirectory, copyImages, JourneyHome, startReason, until, within } from "./lib/home.mjs";
import { McpEdge } from "./lib/peers.mjs";

const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const leftover = (name) => name.endsWith(".new") || name.includes(".old-");
const home = new JourneyHome({ label: "fixed" });
const stage = join(home.area, "download");

// The Rust staging suite verifies each checksum and the producer lock.
// This fixture exercises the other side of the handoff in a detached process.
function stagedAttempt() {
  const name = `install-${randomUUID().replaceAll("-", "")}`;
  const directory = home.file("updates", name);
  copyImages(stage, directory);
  const marker = join(directory, ".awaiting-installer");
  writeFileSync(join(directory, ".ghostlight-lease"), name);
  writeFileSync(marker, "");
  return { directory, marker, service: join(directory, SERVICE_NAME) };
}

async function consume(attempt, extra = []) {
  const child = home.start(attempt.service, ["deployment", "install", ...extra], {
    stdio: ["ignore", "ignore", "pipe"],
    spawn: { cwd: attempt.directory, detached: true }
  });
  const exit = await within(child.exited, 120_000, "detached installer exit");
  assert.equal(exit.code, 0, child.failure?.message || child.output || "detached installer failed");
  assert.ok(!existsSync(attempt.marker), "the installer accepted custody");
}

try {
  copyImages(binaryDirectory(), stage);
  const carrierEdge = join(stage, EDGE_NAME);
  const carrierService = join(stage, SERVICE_NAME);
  assert.equal(existsSync(home.bin), false, "the home starts with nothing installed");

  // Only the installed service serves.
  const refused = home.run(carrierService, ["serve", "--reason", startReason.agent]);
  assert.notEqual(refused.status, 0, "a copy outside bin refuses to serve");
  assert.ok(refused.stderr.trim().length > 0, "the refusal says why");
  assert.equal(await home.status(), null, "a refused serve leaves no service");
  console.log("PASS serve from another path is refused");

  // A carrier installs itself on first use.
  const first = home.run(carrierEdge, ["call", "--catalog"], { timeout: 120_000 });
  assert.equal(first.status, 0, first.stderr || first.stdout);
  assert.ok(first.stdout.length > 0, "the catalog is printed");
  assert.equal(digest(home.edge), digest(carrierEdge), "the edge is installed in bin");
  assert.equal(digest(home.service), digest(carrierService), "the service is installed in bin");
  const installedEdge = digest(home.edge);
  const status = await home.serviceUp();
  assert.ok(status.pid > 0);
  const second = home.run(carrierEdge, ["call", "--catalog"], { timeout: 120_000 });
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.equal(digest(home.edge), installedEdge, "a second use only hands over");
  assert.equal((await home.status()).instance, status.instance, "a second use does not replace the service");
  console.log("PASS a carrier copy installs into bin on first use and only hands over afterwards");

  // The same MCP edge and session survive a replaced service image.
  const mcp = new McpEdge(home.start(home.edge, ["mcp"]));
  await mcp.initialize("fixed installation");
  const catalogBefore = (await mcp.request("tools/list")).result.tools.map((tool) => tool.name);
  assert.ok(catalogBefore.length > 0, "the all-open policy advertises a catalog");
  const edgePid = mcp.child.pid;
  // PE and ELF allow trailing data: change only the service image, not the edge. A release
  // install of the same intact version compares versions and the recorded hash, not the payload
  // bytes, so it changes nothing; --development always swaps the service.
  appendFileSync(carrierService, Buffer.from("\nfixed-installation-service-update\n"));
  const firstAttempt = stagedAttempt();
  const replacing = stagedAttempt();
  const waiting = stagedAttempt();
  await consume(firstAttempt);
  assert.equal((await home.status()).instance, status.instance, "same release stays in place");
  await consume(replacing, ["--development"]);
  assert.ok(!existsSync(firstAttempt.directory), "startup recovered the finished attempt");
  assert.ok(existsSync(waiting.marker), "a pending handoff survived a sibling update");
  assert.equal(digest(waiting.service), digest(carrierService));
  assert.equal(digest(replacing.service), digest(carrierService), "startup respected the active lease");
  console.log("PASS detached installation preserves waiting and active attempts and reclaims finished staging");
  assert.equal(digest(home.service), digest(carrierService), "the service image is replaced in bin");
  await until(async () => {
    const now = await home.status();
    return now && now.instance !== status.instance;
  }, "a new service answers", 60_000);
  assert.equal(mcp.child.exitCode, null, "the MCP edge stays up");
  assert.equal(mcp.child.pid, edgePid);
  const catalogAfter = (await mcp.request("tools/list")).result.tools.map((tool) => tool.name);
  assert.deepEqual(catalogAfter, catalogBefore, "the same session serves the same catalog");
  // bin also holds the installer's record and may hold the shell; a swap leaves no `.new` copy
  // and, once the old service has exited, no `.old-<n>` image (install/swap.rs).
  await until(() => !readdirSync(home.bin).some(leftover), "the swap leaves no old or new image", 30_000);
  const entries = readdirSync(home.bin);
  assert.ok(entries.includes(EDGE_NAME) && entries.includes(SERVICE_NAME), "bin holds the edge and the service");
  mcp.child.stdin.end();
  console.log("PASS replacing the service keeps the MCP edge, its session and the catalog; bin keeps only the installed images");
  console.log("fixed installation journey ok");
} finally {
  await home.cleanup();
}
