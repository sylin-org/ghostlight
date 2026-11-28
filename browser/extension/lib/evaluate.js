(function installGhostlightEvaluate(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? {
    args: require("./arguments.js"),
    parser: require("../vendor/acorn.js"),
    protocol: require("./protocol.js"),
    sessions: require("./sessions.js")
  } : {
    args: root.GhostlightArguments,
    parser: root.acorn,
    protocol: root.GhostlightProtocol,
    sessions: root.GhostlightSessions
  });
  root.GhostlightEvaluate = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightEvaluateApi(deps) {
  "use strict";
  const check = deps.args;
  const parser = deps.parser;
  const protocol = deps.protocol;
  const sessions = deps.sessions;
  const { CDP } = sessions;
  const FAILURE = protocol.RECEIPT_FAILURE;
  const UNPARSED_FAILURE = "page script failed";
  const FUNCTION_NODES = /* @__PURE__ */ new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
  const PARSE_OPTIONS = Object.freeze({ ecmaVersion: "latest", allowAwaitOutsideFunction: true });
  const WRAPPER_PREFIX = "await (async () => {\n";
  const WRAPPER_SUFFIX = "\n})()";
  function evaluationRequest(expression) {
    return {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
      replMode: true
    };
  }
  function wrappedExpression(script) {
    const body = script.startsWith("#!") ? `//${script.slice(2)}` : script;
    return `${WRAPPER_PREFIX}${body}${WRAPPER_SUFFIX}`;
  }
  function hasTopLevelReturn(program) {
    const pending = [program];
    while (pending.length > 0) {
      const node = pending.pop();
      if (node.type === "ReturnStatement") return true;
      if (FUNCTION_NODES.has(node.type)) continue;
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const child of value) {
            if (child && typeof child.type === "string") pending.push(child);
          }
        } else if (value && typeof value.type === "string") {
          pending.push(value);
        }
      }
    }
    return false;
  }
  function scriptExpression(script, maximum) {
    try {
      const expression = wrappedExpression(script);
      const program = parser.parse(expression, PARSE_OPTIONS);
      const call = program.body[0]?.expression?.argument;
      const body = call?.callee?.body;
      if (program.body.length !== 1 || program.body[0].expression?.type !== "AwaitExpression" || call?.type !== "CallExpression" || call.callee?.type !== "ArrowFunctionExpression" || body?.start !== WRAPPER_PREFIX.indexOf("{") || body?.end !== expression.length - WRAPPER_SUFFIX.length + WRAPPER_SUFFIX.indexOf("}") + 1) {
        throw new Error("script must form one function body");
      }
      return hasTopLevelReturn(body) ? expression : script;
    } catch (cause) {
      const err = cause;
      let description = String(err?.message || UNPARSED_FAILURE);
      if (err?.loc) {
        description = description.replace(/\(\d+:\d+\)$/, `(${Math.max(1, err.loc.line - 1)}:${err.loc.column})`);
      }
      throw check.invalid(description.slice(0, maximum));
    }
  }
  function exceptionText(details, maximum) {
    return String(details?.exception?.description || details?.text || UNPARSED_FAILURE).slice(0, maximum);
  }
  function withDeadline(work, timeoutMs, onTimeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        onTimeout();
        reject(protocol.failure(FAILURE.TIMEOUT, `The script did not finish in ${timeoutMs} ms.`));
      }, timeoutMs);
      work.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        }
      );
    });
  }
  function create({
    lifecycle,
    inventory,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  } = {}) {
    if (!lifecycle?.cdp || !inventory?.snapshot) throw new TypeError("evaluation requires debugger sessions and an inventory");
    const evaluateMain = check.handler({
      addresses: true,
      validate(request) {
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
      async run(request, fx) {
        const tabId = request.tab_id;
        const target = { tabId };
        const expression = scriptExpression(request.script, request.max_result_chars);
        return lifecycle.withLease(tabId, async () => {
          lifecycle.requireNoDialog(tabId);
          inventory.checkGuard(request.guard, await inventory.snapshot(tabId));
          fx.watch(tabId);
          fx.dispatched = true;
          const evaluated = await withDeadline(
            lifecycle.cdp(target, CDP.RUNTIME_EVALUATE, evaluationRequest(expression)),
            request.timeout_ms,
            () => {
              lifecycle.cdp(target, CDP.RUNTIME_TERMINATE_EXECUTION).catch(() => {
              });
            }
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
