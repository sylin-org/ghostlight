// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- closed asset error codes and structured page error type.

import type { AssetErrorCode } from "../../protocol/protocol";

export class AssetError extends Error {
  readonly code: AssetErrorCode;
  readonly detail?: unknown;

  constructor(code: AssetErrorCode, message: string, detail?: unknown) {
    super(message);
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

// The codes a page failure names. The service decodes the same closed list, and an error that
// carries any other code answers as page_exception.
export const ERROR_CODES = Object.freeze({
  staleLocator: "stale_locator",
  notVisible: "not_visible",
  disabled: "disabled",
  readOnly: "read_only",
  notEditable: "not_editable",
  notFillable: "not_fillable",
  optionMissing: "option_missing",
  credentialAuthorizationRequired: "credential_authorization_required",
  submitOutsideForm: "submit_outside_form",
  notFileInput: "not_file_input",
  noFocusedControl: "no_focused_control",
  focusLost: "focus_lost",
  outsideViewport: "outside_viewport",
  noSubject: "no_subject",
  unknownKind: "unknown_kind",
  invalidRequest: "invalid_request",
  runtimeMissing: "runtime_missing",
  cancelled: "cancelled",
  unsatisfied: "unsatisfied",
  notRetained: "not_retained",
  payloadMismatch: "payload_mismatch",
  pageException: "page_exception"
});
