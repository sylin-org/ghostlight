// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- shared helpers and core page-runtime types.

export interface WorldEnv {
  readonly IS_TOP: boolean;
  readonly EPOCH: string;
  onDispose(fn: () => void): void;
}

export interface CancelSignal {
  cancelled: boolean;
}

export interface WorldAttachment {
  media_type: string;
  data: string;
  size: number;
}

export interface WorldCallContext {
  signal: CancelSignal;
  attachment?: WorldAttachment | null;
  owner?: Element | null;
  rebound: string[];
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ActionSubject {
  role: string;
  name: string;
  rebound?: boolean;
}

export interface PresentationPreferences {
  effects?: boolean;
  captions?: boolean;
}

export interface AmbientLocalFacts {
  hidden: boolean;
  managed: boolean;
  recording: boolean;
  runtime: string;
  preferences?: PresentationPreferences;
}

export interface CredentialMetadata {
  type?: string | null;
  autocomplete?: string | null;
  name?: string | null;
  id?: string | null;
}

const CREDENTIAL_AUTOCOMPLETE = new Set([
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-csc",
  "cc-exp",
  "cc-name"
]);

// Names that mark a credential-class field. Matched on the lowercased name and id after a
// camelCase name is split into words, each side bounded by a non-letter or the string end.
const CREDENTIAL_NAME = new RegExp(
  "(^|[^a-z])(password|passwd|passcode|pin|ssn|iban|otp|one.?time|secret|token|cvv|cvc|" +
  "card.?number|api.?key|cc-exp|cc-name)([^a-z]|$)"
);

// Page text is cut and counted in characters (code points), as the service counts the limits it
// sends, so a cut never ends on the first half of a pair: the extension cannot send half an emoji,
// and a 2.0.0 extension would drop the whole answer.
export function bounded(value: unknown, maximum: number): string {
  const text = String(value ?? "");
  if (text.length <= maximum) return text;
  let kept = 0;
  let end = 0;
  for (const character of text) {
    if (kept === maximum) break;
    kept += 1;
    end += character.length;
  }
  return text.slice(0, end);
}

// How many characters (code points) the text holds, the unit of every limit the service sends.
export function characters(value: unknown): number {
  let count = 0;
  for (const _character of String(value ?? "")) count += 1;
  return count;
}

export function isCredentialMetadata(metadata: CredentialMetadata): boolean {
  const type = String(metadata.type ?? "").toLowerCase();
  if (type === "password") return true;
  const autocomplete = String(metadata.autocomplete ?? "").toLowerCase().split(/\s+/);
  if (autocomplete.some((token) => CREDENTIAL_AUTOCOMPLETE.has(token))) return true;
  const words = (value: string | null | undefined) => String(value ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
  const identity = `${words(metadata.name)} ${words(metadata.id)}`.toLowerCase();
  return CREDENTIAL_NAME.test(identity);
}

// The agent's text-condition value, shaped like page text: a whitespace run holding a newline
// is one newline, any other whitespace run is one space, and the ends are trimmed. Page block
// breaks stay as they are and matching stays case-sensitive.
export function normalizeNeedle(value: unknown): string {
  return String(value ?? "")
    .replace(/\s+/g, (run) => (run.includes("\n") ? "\n" : " "))
    .trim();
}

export const shared = Object.freeze({ bounded, characters, isCredentialMetadata, normalizeNeedle });
