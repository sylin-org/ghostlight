// Ghostlight -- redacted, bounded preview formatting for failed fetch/xhr response bodies.

export const MAX_BODY_PREVIEW_CHARS = 1000;

const HIGH_SURROGATE_FIRST = 0xd800;
const HIGH_SURROGATE_LAST = 0xdbff;

const HTML_DOCUMENT_PATTERN = /^(?:<!doctype\s+html\b|<html\b)/i;
const BEARER_OR_BASIC_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;

const SENSITIVE_KEY_GROUP = [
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

const JSON_SENSITIVE_VALUE_PATTERN = new RegExp(
  `"(${SENSITIVE_KEY_GROUP})"\\s*:\\s*"(?:[^"\\\\]|\\\\.)*"`,
  "gi"
);
const QUERY_SENSITIVE_VALUE_PATTERN = new RegExp(
  `(^|[?&;,\\s"'])(${SENSITIVE_KEY_GROUP})=([^&#\\s"'<>;,]*)`,
  "gi"
);
const HEADER_SENSITIVE_VALUE_PATTERN = new RegExp(
  `(^|[\\r\\n])([ \\t]*)(${SENSITIVE_KEY_GROUP})\\s*:\\s*([^\\r\\n]+)`,
  "gi"
);

function bounded(text: string, maximum: number): string {
  if (text.length <= maximum) return text;
  const cut = text.slice(0, maximum);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST ? cut.slice(0, -1) : cut;
}

/**
 * Redacts sensitive tokens/credentials from a response body, ignores binary and HTML error
 * documents, collapses whitespace, and bounds the result to `MAX_BODY_PREVIEW_CHARS`.
 */
export function sanitizeBodyPreview(rawBody: string, base64Encoded = false): string | null {
  if (base64Encoded === true || typeof rawBody !== "string") return null;
  const trimmed = rawBody.trim();
  if (trimmed.length === 0 || HTML_DOCUMENT_PATTERN.test(trimmed)) return null;

  const redacted = trimmed
    .replace(BEARER_OR_BASIC_PATTERN, "$1 [redacted]")
    .replace(JWT_PATTERN, "[redacted-jwt]")
    .replace(JSON_SENSITIVE_VALUE_PATTERN, "\"$1\":\"[redacted]\"")
    .replace(QUERY_SENSITIVE_VALUE_PATTERN, "$1$2=[redacted]")
    .replace(HEADER_SENSITIVE_VALUE_PATTERN, "$1$2$3: [redacted]");

  const collapsed = redacted.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return null;
  return bounded(collapsed, MAX_BODY_PREVIEW_CHARS);
}
