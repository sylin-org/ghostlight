// Ghostlight -- the notice delivery of adapter protocol 4.
import type {
  FrameRef,
  Notice,
  NoticeSignal,
  PresentationActivity,
  PresentationKind
} from "../../../protocol/protocol.d.ts";
import type { PresentationQueueInstance } from "./presentation-queue.ts";
import type { GhostlightProtocolApi } from "./protocol.ts";
import type { GhostlightSharedApi } from "./shared.ts";

export interface NoticeDeps {
  shared: GhostlightSharedApi;
  protocol: GhostlightProtocolApi;
}

export interface NoticeWorldCalls {
  present(tabId: number, frame: FrameRef | null | undefined, signal: NoticeSignal): Promise<boolean>;
}

export interface NoticeInventorySnapshot {
  owner: Map<string, { loaderId?: string }>;
}

export interface NoticeInventory {
  snapshot(tabId: number): Promise<NoticeInventorySnapshot>;
}

export interface NoticeChromeApi {
  tabs: {
    get(tabId: number): Promise<{ active?: boolean; windowId?: number; groupId?: number }>;
    query(queryInfo: { active: boolean; windowId: number }): Promise<Array<{ id: number }>>;
  };
  windows: {
    get(windowId: number): Promise<{ focused?: boolean }>;
  };
  tabGroups: {
    get(groupId: number): Promise<{ title?: string }>;
  };
}

export interface NoticeCreateOptions {
  chromeApi?: NoticeChromeApi;
  worldCalls: NoticeWorldCalls;
  inventory: NoticeInventory;
  queue: PresentationQueueInstance;
  changed?: () => void;
}

export interface NoticeActivityItem {
  invocation: string;
  client_label: string;
  label: string;
  phase: string;
}

export interface NoticeInstance {
  deliver(notice?: Partial<Notice>): Promise<boolean>;
  flush(tabId: number): Promise<boolean>;
  flushWindow(windowId: number): Promise<void>;
  activityList(): NoticeActivityItem[];
}

export interface GhostlightNoticeApi {
  create(options?: Partial<NoticeCreateOptions>): NoticeInstance;
}

(function installGhostlightNotice(
  root: GlobalGhostlightRegistry,
  factory: (deps: NoticeDeps) => GhostlightNoticeApi
) {
  const node = typeof module !== "undefined" && module.exports;
  const api = factory(node
    ? { shared: require("./shared.js"), protocol: require("./protocol.js") }
    : { shared: root.GhostlightShared, protocol: root.GhostlightProtocol });
  root.GhostlightNotice = api;
  if (node) module.exports = api;
})(globalThis, function createGhostlightNoticeApi(deps: NoticeDeps): GhostlightNoticeApi {
  "use strict";

  const { shared, protocol } = deps;

  // A notice is the service's one-way presentation of what Ghostlight is doing: a spinner, a
  // target ring, a completion mark, a block. It is rendered by the page code in the tab's own world;
  // this module only delivers it. It never attaches a debugger and never installs page code, so a
  // notice for a tab the adapter is not attached to is simply not rendered. A denial notice may ask to
  // wait until its page is visible: it is queued (with the frame it names), the invocation's
  // spinner is retired at once, and the queued notice is shown when the person looks at the tab.

  const SIGNAL = Object.freeze({
    COMPLETION: "completion" as PresentationKind,
    DENIAL: "denial" as PresentationKind
  });
  const QUIET_ACTIVITY: PresentationActivity = "quiet";
  const DEFAULT_CLIENT_LABEL = "MCP client";
  const PHASE_CHARS = 80;
  const ACTIVITY_LIMIT = 8;
  const NO_GROUP = -1;

  function isTerminal(signal: PresentationKind): boolean {
    return signal === SIGNAL.COMPLETION || signal === SIGNAL.DENIAL;
  }

  /**
   * Creates the notice delivery.
   *
   * `worldCalls` is a GhostlightWorld, `inventory` a GhostlightInventory and `queue` a
   * GhostlightPresentationQueue instance. `changed()` is called after the queue or the activity list
   * changes, so the worker can persist the queue and refresh the popup and badge.
   */
  function create({
    chromeApi = globalThis.chrome as unknown as NoticeChromeApi,
    worldCalls,
    inventory,
    queue,
    changed = () => {}
  }: Partial<NoticeCreateOptions> = {}): NoticeInstance {
    if (!worldCalls?.present || !inventory?.snapshot || !queue?.defer) {
      throw new TypeError("notices require the world, the inventory and the presentation queue");
    }
    if (!chromeApi?.tabs || !chromeApi?.windows || !chromeApi?.tabGroups) {
      throw new TypeError("notices require the Chrome tabs, windows and tabGroups APIs");
    }
    const world = worldCalls;
    const inv = inventory;
    const presentationQueue = queue;
    const chromeRef = chromeApi;
    const activity = new Map<string, NoticeActivityItem>();

    async function groupTitleOf(tabId: number): Promise<string> {
      try {
        const tab = await chromeRef.tabs.get(tabId);
        if (!Number.isInteger(tab.groupId) || tab.groupId === NO_GROUP || tab.groupId === undefined) return "";
        return (await chromeRef.tabGroups.get(tab.groupId)).title ?? "";
      } catch (_error) {
        return "";
      }
    }

    // The tab is the active one of a focused window.
    async function tabIsVisible(tabId: number): Promise<boolean> {
      try {
        const tab = await chromeRef.tabs.get(tabId);
        if (!tab.active || !Number.isInteger(tab.windowId) || tab.windowId === undefined) return false;
        return Boolean((await chromeRef.windows.get(tab.windowId)).focused);
      } catch (_error) {
        return false;
      }
    }

    // The service names the activity; the shared table answers only for a frame without a label.
    function activityName(signal: NoticeSignal): string {
      if (typeof signal.label === "string" && signal.label !== "") return shared.bounded(signal.label, PHASE_CHARS);
      return shared.activityLabel(signal.activity);
    }

    // The popup's activity list: one line per running invocation, labelled with the tab's group title.
    function updateActivity(signal: NoticeSignal, groupTitle: string): void {
      if (isTerminal(signal.signal)) {
        activity.delete(signal.invocation);
      } else {
        activity.set(signal.invocation, {
          invocation: signal.invocation,
          client_label: protocol.groupAgentName(groupTitle) || DEFAULT_CLIENT_LABEL,
          label: activityName(signal),
          phase: shared.bounded(signal.phase, PHASE_CHARS)
        });
      }
      changed();
    }

    function forget(tabId: number): void {
      if (presentationQueue.forget(tabId)) changed();
    }

    // The queue keeps the frame inside the stored signal; reading splits it back out. The queue
    // accepts a detail only as text, so an absent one is left out.
    function defer(tabId: number, frame: FrameRef | null, signal: NoticeSignal): void {
      const detail = typeof signal.detail === "string" ? signal.detail : undefined;
      const stored: NoticeSignal & { frame?: FrameRef; detail?: string } = frame
        ? { ...signal, frame, detail }
        : { ...signal, detail };
      if (stored.detail === undefined) delete stored.detail;
      if (presentationQueue.defer(tabId, stored)) changed();
    }

    function queuedNotice(tabId: number): { frame: FrameRef | null; signal: NoticeSignal } | null {
      const entry = presentationQueue.get(tabId);
      if (!entry) return null;
      const { frame = null, tab_id: _tabId, ...signal } = entry.signal;
      return { frame, signal };
    }

    async function frameIsCurrent(tabId: number, frame: FrameRef): Promise<boolean> {
      try {
        const snap = await inv.snapshot(tabId);
        return snap.owner.get(frame.frame_id)?.loaderId === frame.loader_id;
      } catch (_error) {
        return false;
      }
    }

    /**
     * Delivers a `notice` frame. Renders it in the world of its frame (the top document when the
     * frame is absent). A deferrable notice for a tab nobody is looking at first retires the
     * invocation's decoration with a quiet completion, then waits in the queue. Resolves true when
     * the notice was rendered.
     */
    async function deliver({
      tab_id: tabId,
      frame = null,
      signal,
      defer_until_visible: deferUntilVisible = false
    }: Partial<Notice> = {}): Promise<boolean> {
      if (typeof tabId !== "number" || !Number.isSafeInteger(tabId) || !signal || typeof signal !== "object") return false;
      updateActivity(signal, await groupTitleOf(tabId));
      if (deferUntilVisible && !(await tabIsVisible(tabId))) {
        await world.present(tabId, frame, {
          ...signal, signal: SIGNAL.COMPLETION, activity: QUIET_ACTIVITY, phase: "", detail: null, locator: null, click: null
        });
        defer(tabId, frame, signal);
        return false;
      }
      const rendered = await world.present(tabId, frame, signal);
      if (rendered) forget(tabId);
      else if (deferUntilVisible) defer(tabId, frame, signal);
      return rendered;
    }

    /**
     * Shows a tab's queued notice once the tab is visible. A frame that no longer holds the document
     * the notice named falls back to the top document without its locator. Resolves true when it was
     * rendered. Called on tab activation, window focus and tab load.
     */
    async function flush(tabId: number): Promise<boolean> {
      const pending = queuedNotice(tabId);
      if (!pending || !(await tabIsVisible(tabId))) return false;
      const current = pending.frame ? await frameIsCurrent(tabId, pending.frame) : false;
      const signal = current ? pending.signal : { ...pending.signal, locator: null };
      const rendered = await world.present(tabId, current ? pending.frame : null, signal);
      if (rendered) forget(tabId);
      return rendered;
    }

    /** Flushes the active tab of a window that took focus. A focus change to no window does nothing. */
    async function flushWindow(windowId: number): Promise<void> {
      if (!Number.isInteger(windowId) || windowId < 0) return;
      const active = await chromeRef.tabs.query({ active: true, windowId });
      await Promise.all(active.map((tab) => flush(tab.id)));
    }

    /** The invocations currently shown in the popup, oldest first, at most eight. */
    function activityList(): NoticeActivityItem[] {
      return Array.from(activity.values()).slice(-ACTIVITY_LIMIT);
    }

    return Object.freeze({ deliver, flush, flushWindow, activityList });
  }

  return Object.freeze({ create });
});

export {};
