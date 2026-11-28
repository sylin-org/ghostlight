(function installGhostlightInventory(root, factory) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node ? { protocol: require("./protocol.js"), sessions: require("./sessions.js"), shared: require("./shared.js"), args: require("./arguments.js") } : { protocol: root.GhostlightProtocol, sessions: root.GhostlightSessions, shared: root.GhostlightShared, args: root.GhostlightArguments });
  root.GhostlightInventory = api;
  if (node && typeof module !== "undefined") module.exports = api;
})(globalThis, function createGhostlightInventoryApi(deps) {
  "use strict";
  const protocol = deps.protocol;
  const sessions = deps.sessions;
  const shared = deps.shared;
  const check = deps.args;
  const { CDP } = sessions;
  const TOP_FRAME_ID = 0;
  const ACTIVE_LIFECYCLE = "active";
  const { DOCUMENT_CHANGED, SESSION_LOST } = protocol.RECEIPT_FAILURE;
  const CHANGED_MESSAGE = "The page changed since it was read.";
  const NO_TOP_MESSAGE = "The tab has no top document.";
  const NOT_ATTACHED_MESSAGE = "The debugger is not attached to this tab.";
  function walk(tree, visit) {
    if (!tree?.frame) return;
    visit(tree.frame);
    for (const child of tree.childFrames ?? []) walk(child, visit);
  }
  function findFrame(tree, frameId) {
    if (!tree?.frame) return null;
    if (tree.frame.id === frameId) return tree.frame;
    for (const child of tree.childFrames ?? []) {
      const found = findFrame(child, frameId);
      if (found) return found;
    }
    return null;
  }
  function withoutFragment(url) {
    const text = String(url ?? "");
    const hash = text.indexOf("#");
    return hash < 0 ? text : text.slice(0, hash);
  }
  function origin(url) {
    try {
      return new URL(String(url)).origin;
    } catch (_error) {
      return String(url ?? "");
    }
  }
  function frameFact(frame, parentId) {
    const fact = {
      frame_id: frame.id,
      loader_id: frame.loaderId,
      url: shared.bounded(`${frame.url ?? ""}${frame.urlFragment ?? ""}`, protocol.URL_CHARS),
      unreachable: Boolean(frame.unreachableUrl)
    };
    if (parentId) fact.parent_frame_id = parentId;
    return fact;
  }
  function checkGuard(guard, snap) {
    if (!guard) return;
    for (const document of guard.documents ?? []) {
      const now = snap.owner.get(document.frame_id);
      if (!now || now.loaderId !== document.loader_id) throw protocol.failure(DOCUMENT_CHANGED, CHANGED_MESSAGE);
      const same = guard.exact ? now.fact.url === document.url : origin(now.fact.url) === origin(document.url);
      if (!same) throw protocol.failure(DOCUMENT_CHANGED, CHANGED_MESSAGE);
    }
    if (guard.exact && (!snap.complete || snap.owner.size !== (guard.documents ?? []).length || snap.unseen.length !== (guard.unseen ?? 0))) {
      throw protocol.failure(DOCUMENT_CHANGED, CHANGED_MESSAGE);
    }
  }
  function create({
    lifecycle,
    webNavigation
  } = {}) {
    if (!lifecycle?.cdp || !webNavigation?.getAllFrames) throw new TypeError("the inventory requires debugger sessions and webNavigation");
    const cdp = lifecycle.cdp;
    function rootOf(tabId) {
      lifecycle.requireNoDialog(tabId);
      const session = lifecycle.rootSession(tabId);
      if (!session) throw protocol.failure(SESSION_LOST, NOT_ATTACHED_MESSAGE);
      return session;
    }
    async function snapshot(tabId) {
      const rootSession = rootOf(tabId);
      const owner = /* @__PURE__ */ new Map();
      let complete = true;
      const topRef = { current: null };
      const attached = (session) => lifecycle.childSessions(tabId).includes(session);
      const rootTree = (await cdp(rootSession.target, CDP.PAGE_GET_FRAME_TREE)).frameTree;
      if (!rootTree?.frame) throw protocol.failure(DOCUMENT_CHANGED, NO_TOP_MESSAGE);
      for (const session of [rootSession, ...lifecycle.childSessions(tabId)]) {
        const child = Boolean(session.target.sessionId);
        let tree = rootTree;
        if (child) {
          if (!attached(session)) continue;
          try {
            tree = (await cdp(session.target, CDP.PAGE_GET_FRAME_TREE)).frameTree;
          } catch (_error) {
            if (!lifecycle.rootSession(tabId)) throw protocol.failure(SESSION_LOST, NOT_ATTACHED_MESSAGE);
            if (attached(session)) complete = false;
            continue;
          }
        }
        walk(tree, (frame) => {
          const oopifRoot = child && frame.id === session.targetId;
          const known = owner.get(frame.id);
          if (known && !oopifRoot) return;
          const parentId = frame.parentId ?? known?.fact.parent_frame_id ?? null;
          owner.set(frame.id, { session: session.target, loaderId: frame.loaderId, fact: frameFact(frame, parentId) });
          if (!child && !frame.parentId) topRef.current = Object.freeze({ frame_id: frame.id, loader_id: frame.loaderId });
        });
      }
      const top = topRef.current;
      const seen = /* @__PURE__ */ new Map();
      for (const [frameId, { fact }] of owner) {
        if (frameId === top?.frame_id) continue;
        const url = withoutFragment(fact.url);
        seen.set(url, (seen.get(url) ?? 0) + 1);
      }
      let frames = [];
      try {
        const listed = await webNavigation.getAllFrames({ tabId });
        if (Array.isArray(listed)) frames = listed;
        else complete = false;
      } catch (_error) {
        complete = false;
      }
      const unseen = [];
      for (const frame of frames) {
        if (frame.frameId === TOP_FRAME_ID || frame.documentLifecycle !== ACTIVE_LIFECYCLE) continue;
        const url = withoutFragment(frame.url);
        const count = seen.get(url) ?? 0;
        if (count > 0) {
          seen.set(url, count - 1);
          continue;
        }
        if (unseen.length < protocol.MAX_UNSEEN) unseen.push(shared.bounded(frame.url, protocol.URL_CHARS));
      }
      return { owner, complete, unseen, top };
    }
    async function topSnapshot(tabId) {
      const rootSession = rootOf(tabId);
      const tree = (await cdp(rootSession.target, CDP.PAGE_GET_FRAME_TREE)).frameTree;
      const owner = /* @__PURE__ */ new Map();
      let top = null;
      if (tree?.frame) {
        const frame = tree.frame;
        owner.set(frame.id, { session: rootSession.target, loaderId: frame.loaderId, fact: frameFact(frame, null) });
        top = Object.freeze({ frame_id: frame.id, loader_id: frame.loaderId });
      }
      return { owner, complete: false, unseen: [], top };
    }
    async function currentLoader(target, frameId) {
      lifecycle.requireNoDialog(target.tabId);
      const tree = (await cdp(target, CDP.PAGE_GET_FRAME_TREE)).frameTree;
      return findFrame(tree, frameId)?.loaderId ?? null;
    }
    async function framesPrimitive(args) {
      return lifecycle.withLease(args.tab_id, async () => {
        const snap = await snapshot(args.tab_id);
        return { frames: Array.from(snap.owner.values(), (entry) => entry.fact), complete: snap.complete, unseen: snap.unseen };
      });
    }
    const framesSpec = check.handler({
      addresses: true,
      validate(request) {
        check.requireArgs(request);
        check.requireTabId(request.tab_id);
      },
      run: framesPrimitive
    });
    return Object.freeze({ snapshot, topSnapshot, checkGuard, currentLoader, framesPrimitive, framesSpec });
  }
  return Object.freeze({ create, checkGuard });
});
