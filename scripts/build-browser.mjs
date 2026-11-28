// SPDX-License-Identifier: Apache-2.0 OR MIT
// Compiles browser TypeScript sources into deterministic LF-normalized JavaScript artifacts.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const esbuild = require(path.join(ROOT, "browser", "node_modules", "esbuild"));

function assertAscii(text, targetPath) {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) {
      throw new Error(`Non-ASCII byte in generated output ${targetPath} at index ${i}`);
    }
  }
}

function writeLf(targetPath, content) {
  const normalized = content.replace(/\r\n/g, "\n");
  const finalText = normalized.endsWith("\n") ? normalized : `${normalized}\n`;
  assertAscii(finalText, targetPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, finalText, "utf8");
}

async function buildPageWidgets() {
  const entry = path.join(ROOT, "browser", "page-runtime", "src", "widgets.ts");
  const outFile = path.join(ROOT, "browser", "page-runtime", "content-widgets.js");
  const banner = [
    "// SPDX-License-Identifier: Apache-2.0 OR MIT",
    "// Generated from browser/page-runtime/src/widgets.ts by scripts/build-browser (esbuild)."
  ].join("\n");

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "__ghostlightWidgetsFactory",
    target: "es2022",
    platform: "browser",
    charset: "ascii",
    legalComments: "none"
  });

  let code = result.outputFiles[0].text.replace(/\r\n/g, "\n");
  code = code.replace(/^"use strict";\n/, "");
  if (!code.includes("var __ghostlightWidgetsFactory =")) {
    throw new Error("Expected esbuild IIFE output to define __ghostlightWidgetsFactory");
  }
  code = code.replace("var __ghostlightWidgetsFactory =", "const widgets =");
  writeLf(outFile, `${banner}\n${code}`);
}

async function buildExtensionPopup() {
  const entry = path.join(ROOT, "browser", "extension", "src", "popup.ts");
  if (!fs.existsSync(entry)) return;
  const outFile = path.join(ROOT, "browser", "extension", "popup.js");
  const banner = [
    "// SPDX-License-Identifier: Apache-2.0 OR MIT",
    "// Generated from browser/extension/src/popup.ts by scripts/build-browser.mjs."
  ].join("\n");

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    platform: "browser",
    charset: "ascii",
    legalComments: "none"
  });

  writeLf(outFile, `${banner}\n${result.outputFiles[0].text}`);
}

async function buildExtensionBodyPreview() {
  const entry = path.join(ROOT, "browser", "extension", "src", "body-preview.ts");
  if (!fs.existsSync(entry)) return;
  const outFile = path.join(ROOT, "browser", "extension", "lib", "body-preview.js");
  const banner = [
    "// SPDX-License-Identifier: Apache-2.0 OR MIT",
    "// Generated from browser/extension/src/body-preview.ts by scripts/build-browser.mjs."
  ].join("\n");

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "__ghostlightBodyPreview",
    target: "es2022",
    platform: "browser",
    charset: "ascii",
    legalComments: "none"
  });

  let code = result.outputFiles[0].text.replace(/\r\n/g, "\n");
  code = code.replace(/^"use strict";\n/, "");
  const wrapped = [
    banner,
    '"use strict";',
    "(() => {",
    code.trimEnd(),
    "  const exported = __ghostlightBodyPreview;",
    "  globalThis.GhostlightBodyPreview = exported;",
    '  if (typeof module === "object" && module.exports) module.exports = exported;',
    "})();"
  ].join("\n");
  writeLf(outFile, wrapped);
}

await buildPageWidgets();
await buildExtensionPopup();
await buildExtensionBodyPreview();
