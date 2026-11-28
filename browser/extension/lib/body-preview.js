// SPDX-License-Identifier: Apache-2.0 OR MIT
// Generated from browser/extension/src/body-preview.ts by scripts/build-browser.mjs.
"use strict";
(() => {
var __ghostlightBodyPreview = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // browser/extension/src/body-preview.ts
  var body_preview_exports = {};
  __export(body_preview_exports, {
    MAX_BODY_PREVIEW_CHARS: () => MAX_BODY_PREVIEW_CHARS,
    sanitizeBodyPreview: () => sanitizeBodyPreview
  });
  var MAX_BODY_PREVIEW_CHARS = 1e3;
  var HIGH_SURROGATE_FIRST = 55296;
  var HIGH_SURROGATE_LAST = 56319;
  var HTML_DOCUMENT_PATTERN = /^(?:<!doctype\s+html\b|<html\b)/i;
  var BEARER_OR_BASIC_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
  var JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
  var SENSITIVE_KEY_GROUP = [
    "password",
    "passwd",
    "secret",
    "token",
    "access_token",
    "refresh_token",
    "id_token",
    "api_key",
    "apikey",
    "authorization",
    "cookie",
    "set-cookie",
    "client_secret",
    "session_id"
  ].join("|");
  var JSON_SENSITIVE_VALUE_PATTERN = new RegExp(
    `"(${SENSITIVE_KEY_GROUP})"\\s*:\\s*"(?:[^"\\\\]|\\\\.)*"`,
    "gi"
  );
  var QUERY_SENSITIVE_VALUE_PATTERN = new RegExp(
    `(^|[?&;,\\s"'])(${SENSITIVE_KEY_GROUP})=([^&#\\s"'<>;,]*)`,
    "gi"
  );
  var HEADER_SENSITIVE_VALUE_PATTERN = new RegExp(
    `(^|[\\r\\n])([ \\t]*)(${SENSITIVE_KEY_GROUP})\\s*:\\s*([^\\r\\n]+)`,
    "gi"
  );
  function bounded(text, maximum) {
    if (text.length <= maximum) return text;
    const cut = text.slice(0, maximum);
    const last = cut.charCodeAt(cut.length - 1);
    return last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST ? cut.slice(0, -1) : cut;
  }
  function sanitizeBodyPreview(rawBody, base64Encoded = false) {
    if (base64Encoded === true || typeof rawBody !== "string") return null;
    const trimmed = rawBody.trim();
    if (trimmed.length === 0 || HTML_DOCUMENT_PATTERN.test(trimmed)) return null;
    const redacted = trimmed.replace(BEARER_OR_BASIC_PATTERN, "$1 [redacted]").replace(JWT_PATTERN, "[redacted-jwt]").replace(JSON_SENSITIVE_VALUE_PATTERN, '"$1":"[redacted]"').replace(QUERY_SENSITIVE_VALUE_PATTERN, "$1$2=[redacted]").replace(HEADER_SENSITIVE_VALUE_PATTERN, "$1$2$3: [redacted]");
    const collapsed = redacted.replace(/\s+/g, " ").trim();
    if (collapsed.length === 0) return null;
    return bounded(collapsed, MAX_BODY_PREVIEW_CHARS);
  }
  return __toCommonJS(body_preview_exports);
})();
  const exported = __ghostlightBodyPreview;
  globalThis.GhostlightBodyPreview = exported;
  if (typeof module === "object" && module.exports) module.exports = exported;
})();
