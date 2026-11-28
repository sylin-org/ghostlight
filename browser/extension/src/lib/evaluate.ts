// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- main-world script evaluation of adapter protocol 4.

import type {
  DocumentGuard,
  EvaluateMain,
  Evaluated,
  Failure
} from "../../../protocol/protocol.d.ts";

export interface CdpTarget {
  readonly tabId: number;
  readonly sessionId?: string;
}

export interface EvaluateFx {
  dispatched: boolean;
  watch: (tabId: number) => void;
}

export interface EvaluateLifecycle {
  cdp: <T = any>(target: CdpTarget, method: string, params?: Record<string, unknown>) => Promise<T>;
  withLease: <T>(tabId: number, work: () => Promise<T> | T) => Promise<T>;
  requireNoDialog: (tabId: number) => void;
}

export interface EvaluateInventory {
  snapshot: (tabId: number) => Promise<unknown>;
  checkGuard: (guard: DocumentGuard | null | undefined, snap: unknown) => void;
}

export interface EvaluateCreateOptions {
  lifecycle: EvaluateLifecycle;
  inventory: EvaluateInventory;
  sleep?: (ms: number) => Promise<void>;
}

interface AstNode {
  type: string;
  start?: number;
  end?: number;
  body?: AstNode[] | AstNode;
  expression?: AstNode;
  argument?: AstNode;
  callee?: AstNode;
  [key: string]: unknown;
}

interface AcornParser {
  parse: (input: string, options: { ecmaVersion: string; allowAwaitOutsideFunction: boolean }) => AstNode & { body: AstNode[] };
}

interface CdpExceptionDetails {
  text?: string;
  exception?: {
    description?: string;
  };
}

interface CdpEvaluateReply {
  exceptionDetails?: CdpExceptionDetails;
  result?: {
    value?: unknown;
  };
}

interface PrimitiveHandler<TArgs, TResult> {
  validate: (request: unknown) => void;
  run: (args: TArgs, fx: EvaluateFx, correlation: string) => Promise<TResult> | TResult;
  addresses: (args: TArgs) => boolean;
  tabOf: (args: TArgs) => number;
}

interface ProtocolDep {
  RECEIPT_FAILURE: {
    readonly TIMEOUT: Failure;
    readonly [key: string]: Failure;
  };
  failure: (code: Failure, message: string) => Error & { code: Failure };
}

interface SessionsDep {
  CDP: {
    readonly RUNTIME_EVALUATE: string;
    readonly RUNTIME_TERMINATE_EXECUTION: string;
    readonly [key: string]: string;
  };
}

interface ArgumentsDep {
  invalid: (message: string) => Error;
  requireArgs: (args: unknown) => asserts args is Record<string, unknown>;
  requireTabId: (value: unknown, name?: string) => number;
  requireInteger: (value: unknown, name: string, bounds?: { minimum?: number; maximum?: number }) => number;
  optionalGuard: (guard: unknown, name?: string) => void;
  handler: <TArgs, TResult>(spec: {
    validate: (request: unknown) => void;
    run: (args: TArgs, fx: EvaluateFx, correlation: string) => Promise<TResult> | TResult;
    addresses: boolean | ((args: TArgs) => boolean);
    tabOf?: (args: TArgs) => number;
  }) => PrimitiveHandler<TArgs, TResult>;
}

interface EvaluateDeps {
  args: ArgumentsDep;
  parser: AcornParser;
  protocol: ProtocolDep;
  sessions: SessionsDep;
}

(function installGhostlightEvaluate(root: GlobalGhostlightRegistry, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node
    ? {
      args: require("./arguments.js"),
      parser: require("../vendor/acorn.js"),
      protocol: require("./protocol.js"),
      sessions: require("./sessions.js")
    }
    : {
      args: root.GhostlightArguments,
      parser: root.acorn,
      protocol: root.GhostlightProtocol,
      sessions: root.GhostlightSessions
    });
  root.GhostlightEvaluate = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightEvaluateApi(deps: EvaluateDeps) {
  "use strict";

  const check: ArgumentsDep = deps.args;
  const parser: AcornParser = deps.parser;
  const protocol: ProtocolDep = deps.protocol;
  const sessions: SessionsDep = deps.sessions;
  const { CDP } = sessions;

  // The `evaluate_main` primitive runs a script in the main world of the top frame, where the page's
  // own code lives. The script's form (a plain expression, or a function body with `return`) is
  // chosen by parsing it before anything is sent: a script that does not parse is `invalid_request`
  // and the browser is never touched. Once the evaluation is sent, the receipt says it was
  // dispatched, so a script the page threw on, or a reply that was lost, leaves its effect
  // uncertain and is never sent again. This module also checks the guard and the dialog, and keeps
  // a deadline. At the deadline it asks the page to stop with `Runtime.terminateExecution` and
  // answers `timeout`. Terminating stops a running script; it cannot stop an awaited promise, so
  // the receipt is `timeout` with the effect marked dispatched either way.

  const FAILURE = protocol.RECEIPT_FAILURE;
  const UNPARSED_FAILURE = "page script failed";
  const FUNCTION_NODES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
  const PARSE_OPTIONS = Object.freeze({ ecmaVersion: "latest", allowAwaitOutsideFunction: true } as const);
  const WRAPPER_PREFIX = "await (async () => {\n";
  const WRAPPER_SUFFIX = "\n})()";

  /** The `Runtime.evaluate` parameters for one expression, with REPL-grade flags. */
  function evaluationRequest(expression: string): Record<string, unknown> {
    return {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
      replMode: true
    };
  }

  function wrappedExpression(script: string): string {
    // REPL evaluation awaits its own result envelope, not a promise stored in that envelope.
    // A leading hashbang is a comment only at the start of a program, so preserve it as a comment
    // inside the function as well. Unwrapped REPL execution still receives the original source.
    const body = script.startsWith("#!") ? `//${script.slice(2)}` : script;
    return `${WRAPPER_PREFIX}${body}${WRAPPER_SUFFIX}`;
  }

  function hasTopLevelReturn(program: AstNode): boolean {
    const pending: AstNode[] = [program];
    while (pending.length > 0) {
      const node = pending.pop()!;
      if (node.type === "ReturnStatement") return true;
      if (FUNCTION_NODES.has(node.type)) continue;
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const child of value) {
            if (child && typeof (child as AstNode).type === "string") pending.push(child as AstNode);
          }
        } else if (value && typeof (value as AstNode).type === "string") {
          pending.push(value as AstNode);
        }
      }
    }
    return false;
  }

  /**
   * The expression `script` is sent as: the script itself, or the script wrapped as an async
   * function body when it returns at top level. A script that does not parse throws
   * `invalid_request`, its description cut to `maximum`, before anything is sent.
   */
  function scriptExpression(script: string, maximum: number): string {
    try {
      const expression = wrappedExpression(script);
      // An async body permits REPL syntax such as top-level await and resource declarations.
      // Parse it without running it, then keep the original REPL scope unless it contains return.
      const program = parser.parse(expression, PARSE_OPTIONS);
      const call = program.body[0]?.expression?.argument;
      const body = call?.callee?.body as AstNode | undefined;
      if (program.body.length !== 1 || program.body[0].expression?.type !== "AwaitExpression"
          || call?.type !== "CallExpression" || call.callee?.type !== "ArrowFunctionExpression"
          || body?.start !== WRAPPER_PREFIX.indexOf("{")
          || body?.end !== expression.length - WRAPPER_SUFFIX.length + WRAPPER_SUFFIX.indexOf("}") + 1) {
        throw new Error("script must form one function body");
      }
      return hasTopLevelReturn(body) ? expression : script;
    } catch (cause) {
      const err = cause as { message?: unknown; loc?: { line: number; column: number } } | undefined;
      let description = String(err?.message || UNPARSED_FAILURE);
      if (err?.loc) {
        // The parser's synthetic prefix adds one line; report coordinates in the supplied source.
        description = description.replace(/\(\d+:\d+\)$/, `(${Math.max(1, err.loc.line - 1)}:${err.loc.column})`);
      }
      throw check.invalid(description.slice(0, maximum));
    }
  }

  /** The bounded description of an exception the page threw. */
  function exceptionText(details: CdpExceptionDetails | undefined, maximum: number): string {
    return String(details?.exception?.description || details?.text || UNPARSED_FAILURE).slice(0, maximum);
  }

  /**
   * Resolves or rejects like `work`, unless `timeoutMs` passes first: then `onTimeout()` runs and the
   * result rejects with a `timeout` failure. A settled `work` that lost the race is ignored.
   */
  function withDeadline<T>(work: Promise<T>, timeoutMs: number, onTimeout: () => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        onTimeout();
        reject(protocol.failure(FAILURE.TIMEOUT, `The script did not finish in ${timeoutMs} ms.`));
      }, timeoutMs);
      work.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); }
      );
    });
  }

  /**
   * Creates the evaluate handler. `lifecycle` is a GhostlightSessions instance and `inventory` a
   * GhostlightInventory. `sleep(ms)` is the settle wait.
   */
  function create({
    lifecycle,
    inventory,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  }: EvaluateCreateOptions = {} as EvaluateCreateOptions) {
    if (!lifecycle?.cdp || !inventory?.snapshot) throw new TypeError("evaluation requires debugger sessions and an inventory");

    const evaluateMain = check.handler<EvaluateMain, Evaluated>({
      addresses: true,
      validate(request: unknown) {
        check.requireArgs(request);
        check.requireTabId(request.tab_id);
        if (typeof request.script !== "string") throw check.invalid("script must be text.");
        check.requireInteger(request.max_result_chars, "max_result_chars", { minimum: 1 });
        check.optionalGuard(request.guard);
        check.requireInteger(request.settle_ms, "settle_ms");
        check.requireInteger(request.timeout_ms, "timeout_ms", { minimum: 1 });
      },
      /**
       * Resolves `Evaluated`: the result as JSON text cut to `max_result_chars`, and whether it was
       * cut. A script the page threw on resolves with the bounded `exception` description instead.
       * The debugger is attached only once the script has parsed, and the guard is checked right
       * before the evaluation is sent.
       */
      async run(request: EvaluateMain, fx: EvaluateFx): Promise<Evaluated> {
        const tabId = request.tab_id;
        const target: CdpTarget = { tabId };
        const expression = scriptExpression(request.script, request.max_result_chars);
        return lifecycle.withLease(tabId, async () => {
          lifecycle.requireNoDialog(tabId);
          inventory.checkGuard(request.guard, await inventory.snapshot(tabId));
          fx.watch(tabId);
          fx.dispatched = true;
          const evaluated = await withDeadline(
            lifecycle.cdp<CdpEvaluateReply>(target, CDP.RUNTIME_EVALUATE, evaluationRequest(expression)),
            request.timeout_ms,
            () => { lifecycle.cdp(target, CDP.RUNTIME_TERMINATE_EXECUTION).catch(() => {}); }
          );
          if (evaluated.exceptionDetails) {
            return { value: "", truncated: false, exception: exceptionText(evaluated.exceptionDetails, request.max_result_chars) };
          }
          const serialized = JSON.stringify(evaluated.result?.value ?? null);
          const text = serialized.slice(0, request.max_result_chars);
          if (request.settle_ms) await sleep(request.settle_ms);
          return { value: text, truncated: serialized.length > text.length };
        });
      }
    });

    return Object.freeze({ evaluateMain });
  }

  return Object.freeze({ create });
});

export {};
