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

async function transpileScript(srcFile, outFile) {
  const source = fs.readFileSync(srcFile, "utf8");
  const result = await esbuild.transform(source, {
    loader: "ts",
    target: "es2022",
    charset: "ascii",
    legalComments: "inline"
  });
  let code = result.code.replace(/\r\n/g, "\n");
  code = code.replace(/\nexport \{\};\s*$/, "\n");
  writeLf(outFile, code);
}

async function buildPageRuntime() {
  const entry = path.join(ROOT, "browser", "page-runtime", "src", "world.ts");
  const outFile = path.join(ROOT, "browser", "page-runtime", "dist", "world.bundle.js");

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

  writeLf(outFile, result.outputFiles[0].text);
}

async function buildExtensionLib() {
  const srcDir = path.join(ROOT, "browser", "extension", "src", "lib");
  const outDir = path.join(ROOT, "browser", "extension", "lib");
  const files = fs
    .readdirSync(srcDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts"))
    .sort();

  for (const file of files) {
    const srcFile = path.join(srcDir, file);
    const outFile = path.join(outDir, file.replace(/\.ts$/, ".js"));
    await transpileScript(srcFile, outFile);
  }
}

async function buildExtensionScripts() {
  for (const name of ["worker", "offscreen"]) {
    const srcFile = path.join(ROOT, "browser", "extension", "src", `${name}.ts`);
    const outFile = path.join(ROOT, "browser", "extension", `${name}.js`);
    await transpileScript(srcFile, outFile);
  }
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

await buildPageRuntime();
await buildExtensionLib();
await buildExtensionScripts();
await buildExtensionPopup();
await buildExtensionBodyPreview();
