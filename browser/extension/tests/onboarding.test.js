"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const shared = require("../lib/shared.js");

test("a missing native host is classified as host-absent, not merely unreachable", () => {
  assert.equal(
    shared.linkState({
      connected: false,
      compatible: true,
      lastError: "Specified native messaging host not found."
    }),
    shared.LINK_HOST_ABSENT
  );
});

test("an unrecognized disconnect reason falls back to the unreachable state", () => {
  for (const lastError of [
    "Native connection ended.",
    "Native host has exited.",
    "",
    null,
    undefined
  ]) {
    assert.equal(
      shared.linkState({ connected: false, compatible: true, lastError }),
      shared.LINK_UNREACHABLE
    );
  }
});

test("an outdated service outranks every disconnect reason, and a connected link is never reclassified", () => {
  assert.equal(
    shared.linkState({ connected: false, compatible: false, outdated: true, lastError: "Specified native messaging host not found." }),
    shared.LINK_SERVICE_OUTDATED
  );
  assert.equal(shared.linkState({ connected: false, compatible: false, outdated: true }), "service_outdated");
  assert.equal(
    shared.linkState({
      connected: true,
      compatible: true,
      lastError: "Specified native messaging host not found."
    }),
    shared.LINK_CONNECTED
  );
});

test("an extension the service refused outranks an outdated service and every disconnect reason", () => {
  assert.equal(
    shared.linkState({ connected: false, compatible: false, outdated: true, adapterOutdated: true, lastError: "Specified native messaging host not found." }),
    shared.LINK_ADAPTER_OUTDATED
  );
  assert.equal(shared.LINK_ADAPTER_OUTDATED, "adapter_outdated");
});

test("retired setup and options pages are removed per ADR-0209 Decision 9", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.join(__dirname, "..");
  for (const retired of ["options.html", "options.css", "options.js", "setup.html", "setup.js"]) {
    assert.equal(fs.existsSync(path.join(root, retired)), false, `${retired} should be deleted`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal("options_ui" in manifest, false);
});
