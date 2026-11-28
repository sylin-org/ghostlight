"use strict";

// Test helper: loads the compiled protocol-4 page bundle the way the service ships it.
//
// `dist/world.bundle.js` is compiled from `src/world.ts` via esbuild with LF line endings. The
// lowercase hex SHA-256 of that bundle is the asset id. The extension wraps the source as
// `function(__ghostlightAssetId) {\n<source>\n}` and runs it with the id as its argument.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ASSETS = path.join(__dirname, "..");
const SRC = path.join(ASSETS, "src");
const BUNDLE = path.join("dist", "world.bundle.js");
const WORLD = BUNDLE;

/** Read one asset or source file as text with LF line endings, as the service ships it. */
function read(name) {
  return fs.readFileSync(path.join(ASSETS, name), "utf8").replace(/\r\n/g, "\n");
}

/** The bundled page-runtime source, normalized to LF line endings. */
function expand() {
  return read(BUNDLE);
}

/** Lowercase hex SHA-256 of a string. */
function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/** The extension's fixed wrapper around the bundle source. */
function wrap(source) {
  return `function(__ghostlightAssetId) {\n${source}\n}`;
}

/** The script a registration or the lazy installer runs for one asset set. */
function registration(id, source) {
  return `(${wrap(source)})(${JSON.stringify(id)});`;
}

module.exports = { ASSETS, SRC, BUNDLE, WORLD, expand, sha256, wrap, registration, read };
