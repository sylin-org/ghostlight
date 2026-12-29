// Ghostlight -- the toolbar popup. It places the words GhostlightPopupView chose, follows the
// connection and approval state the worker reports, and sends the person's choice back as a
// request. It holds no policy and no words of its own.
(function ghostlightPopup() {
  "use strict";

  type LightState = "waiting" | "lit" | "held" | "off";
  type ApprovalChoice = import("../../protocol/protocol").ApprovalChoice;

  interface PopupAction {
    label: string;
    intent?: string;
    key?: string;
    open?: string;
    release?: boolean;
  }

  interface WindowAction {
    label: string;
    kind: string;
  }

  interface PendingApproval {
    id: string;
    agent: string;
    host: string;
    summary: string;
    alwaysAllowLabel: string | null;
  }

  interface PopupSessionOption {
    workspace: string;
    agent: string;
    group_title: string;
  }

  interface PopupShareModel {
    label: string;
    disabled: boolean;
    sessionLabel: string;
    sessions: PopupSessionOption[];
    defaultWorkspace: string | null;
  }

  interface PopupModel {
    light: LightState;
    eyebrow: string;
    title: string;
    line: string;
    line2: string | null;
    note: string | null;
    approval: PendingApproval | null;
    share: PopupShareModel | null;
    primary: PopupAction | null;
    secondary: PopupAction | null;
    quiet: PopupAction | null;
    release: PopupAction | null;
    show: WindowAction | null;
    settings: WindowAction | null;
  }

  interface PopupSnapshot {
    connected: boolean;
    compatible: boolean;
    control_state: string;
    attached_tabs: number;
    recording_tabs: number;
    activity: unknown[];
    pending_approval?: unknown;
    sessions?: unknown[];
    active_tab?: unknown;
  }

  interface PopupViewApi {
    WORDS: { share: { choose: string } };
    INTENT: { HOLD: string; RESUME: string };
    OPEN: { SETUP: string };
    popupView(snapshot: PopupSnapshot, options?: { shortcut?: string | null; platform?: string | null; recipient?: string | null }): PopupModel;
  }

  interface MessagesApi {
    PAGE: {
      UI_SNAPSHOT: string;
      UI_STATE_CHANGED: string;
      RUNTIME_CONTROL: string;
      APPROVAL_DECISION: string;
      SHARE_TAB: string;
      RELEASE_DEBUGGER_SESSIONS: string;
    };
    COMMAND: { TOGGLE_HOLD: string };
    APPROVAL_CHOICE: {
      ALLOW_ONCE: ApprovalChoice;
      ALLOW_SESSION: ApprovalChoice;
      ALWAYS_ALLOW: ApprovalChoice;
      DENY: ApprovalChoice;
    };
  }

  interface SetupViewApi {
    LINKS?: { documentation?: { url?: string } };
  }

  interface RuntimeChrome {
    runtime: {
      sendMessage(message: Record<string, unknown>): Promise<{ ok: boolean; value?: unknown; error?: string }>;
      getPlatformInfo(): Promise<{ os?: string }>;
      onMessage: { addListener(fn: (message: { kind?: string } | null | undefined) => void): void };
    };
    commands?: { getAll(): Promise<Array<{ name?: string; shortcut?: string }>> };
    storage?: { onChanged?: { addListener(fn: () => void): void } };
    tabs: { create(props: { url: string }): Promise<unknown> };
  }

  const globals = globalThis as unknown as {
    GhostlightPopupView: PopupViewApi;
    GhostlightMessages: MessagesApi;
    GhostlightSetupView?: SetupViewApi;
    chrome: RuntimeChrome;
  };

  const view = globals.GhostlightPopupView;
  const { PAGE: MESSAGE, COMMAND, APPROVAL_CHOICE } = globals.GhostlightMessages;
  const chromeApi = globals.chrome;
  const DOCS_URL = globals.GhostlightSetupView?.LINKS?.documentation?.url ?? "https://sylin.org/ghostlight/";

  const ICON: Record<string, string> = {
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" '
      + 'stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>'
  };
  const ICON_FOR_INTENT: Record<string, string> = {
    [view.INTENT.HOLD]: ICON.pause,
    [view.INTENT.RESUME]: ICON.play
  };

  const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const pop = byId<HTMLElement>("pop");
  const eyebrow = byId<HTMLElement>("eyebrow");
  const title = byId<HTMLElement>("title");
  const line = byId<HTMLElement>("line");
  const line2 = byId<HTMLElement>("line2");
  const approval = byId<HTMLElement>("approval");
  const approvalMeta = byId<HTMLElement>("approval-meta");
  const approvalSummary = byId<HTMLElement>("approval-summary");
  const allowOnceButton = byId<HTMLButtonElement>("approval-allow-once");
  const allowSessionButton = byId<HTMLButtonElement>("approval-allow-session");
  const alwaysAllowButton = byId<HTMLButtonElement>("approval-always-allow");
  const denyButton = byId<HTMLButtonElement>("approval-deny");
  const shareSection = byId<HTMLElement>("share");
  const sharePicker = byId<HTMLElement>("share-picker");
  const shareSessionLabel = byId<HTMLElement>("share-session-label");
  const shareSessionSelect = byId<HTMLSelectElement>("share-session");
  const shareTabButton = byId<HTMLButtonElement>("share-tab");
  const note = byId<HTMLElement>("note");
  const actions = byId<HTMLElement>("actions");
  const problem = byId<HTMLElement>("problem");
  const settings = byId<HTMLButtonElement>("settings");
  const show = byId<HTMLButtonElement>("show");
  const approvalButtons: Array<[HTMLButtonElement, ApprovalChoice]> = [
    [allowOnceButton, APPROVAL_CHOICE.ALLOW_ONCE],
    [allowSessionButton, APPROVAL_CHOICE.ALLOW_SESSION],
    [alwaysAllowButton, APPROVAL_CHOICE.ALWAYS_ALLOW],
    [denyButton, APPROVAL_CHOICE.DENY]
  ];

  const UNREACHABLE: PopupSnapshot = Object.freeze({
    connected: false, compatible: true, control_state: "active",
    attached_tabs: 0, recording_tabs: 0, activity: [], pending_approval: null,
    sessions: [], active_tab: null
  });

  let platform: string | null = null;
  let shortcut: string | null = null;
  let signature: string | null = null;
  let showAction: WindowAction | null = null;
  let settingsAction: WindowAction | null = null;
  let pendingApprovalId: string | null = null;
  let recipient: string | null = null;

  async function request<T>(message: Record<string, unknown>): Promise<T> {
    const response = await chromeApi.runtime.sendMessage(message);
    if (!response?.ok) throw new Error(response?.error || "Ghostlight did not respond.");
    return response.value as T;
  }

  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(markup: string): Element | null {
    const holder = document.createElement("template");
    holder.innerHTML = markup;
    return holder.content.firstElementChild;
  }

  function showProblem(message: string): void {
    problem.textContent = message;
    problem.hidden = message === "";
  }

  function setApprovalDisabled(disabled: boolean): void {
    for (const [button] of approvalButtons) button.disabled = disabled;
  }

  function open(target: string): void {
    if (target === view.OPEN.SETUP) chromeApi.tabs.create({ url: DOCS_URL }).catch(() => {});
  }

  async function send(message: Record<string, unknown>): Promise<void> {
    try {
      const outcome = await request<{ message?: string }>(message);
      showProblem(outcome?.message ?? "");
    } catch (error) {
      showProblem(error instanceof Error ? error.message : String(error));
    }
    await refresh(true);
  }

  function pressFor(action: PopupAction): () => void {
    if (action.open) return () => open(action.open as string);
    if (action.release) return () => { void send({ kind: MESSAGE.RELEASE_DEBUGGER_SESSIONS }); };
    return () => { void send({ kind: MESSAGE.RUNTIME_CONTROL, intent: action.intent }); };
  }

  function actionButton(action: PopupAction, className: string): HTMLButtonElement {
    const button = element("button", className);
    button.type = "button";
    if (action.intent) button.dataset.intent = action.intent;
    if (action.key && action.intent) {
      const markup = ICON_FOR_INTENT[action.intent];
      const svg = markup ? icon(markup) : null;
      if (svg) button.append(svg);
      button.append(element("span", "gl-pop__pause-label", action.label));
      const cap = element("span", "gl-kbd", action.key);
      cap.setAttribute("aria-hidden", "true");
      button.append(cap);
      button.setAttribute("aria-keyshortcuts", action.key);
      button.classList.add("gl-pop__pause");
    } else {
      button.textContent = action.label;
    }
    const press = pressFor(action);
    button.addEventListener("click", () => {
      if (!action.open) button.disabled = true;
      press();
    });
    return button;
  }

  function renderApproval(item: PendingApproval | null): void {
    pendingApprovalId = item?.id ?? null;
    approval.hidden = item === null;
    setApprovalDisabled(false);
    if (!item) {
      approvalMeta.textContent = "";
      approvalSummary.textContent = "";
      alwaysAllowButton.textContent = "";
      alwaysAllowButton.hidden = true;
      return;
    }
    approvalMeta.textContent = [item.agent, item.host].filter(Boolean).join(" - ");
    approvalSummary.textContent = item.summary;
    alwaysAllowButton.textContent = item.alwaysAllowLabel ?? "";
    alwaysAllowButton.hidden = item.alwaysAllowLabel === null;
  }

  function renderShare(share: PopupShareModel | null): void {
    shareSection.hidden = share === null;
    if (!share) {
      sharePicker.hidden = true;
      shareSessionSelect.replaceChildren();
      return;
    }
    shareTabButton.textContent = share.label;
    shareTabButton.disabled = share.disabled;
    shareSessionLabel.textContent = share.sessionLabel;
    if (share.defaultWorkspace) recipient = share.defaultWorkspace;
    shareSessionSelect.replaceChildren();
    if (share.sessions.length > 1 || (share.sessions.length === 1 && share.disabled)) {
      sharePicker.hidden = false;
      if (!share.defaultWorkspace) {
        const placeholder = element("option", undefined, view.WORDS.share.choose);
        placeholder.value = "";
        placeholder.disabled = true;
        shareSessionSelect.append(placeholder);
      }
      for (const option of share.sessions) {
        const node = element("option", undefined, option.agent);
        node.value = option.workspace;
        shareSessionSelect.append(node);
      }
      shareSessionSelect.value = share.defaultWorkspace ?? "";
    } else {
      sharePicker.hidden = true;
    }
  }

  function renderActions(model: PopupModel): void {
    actions.replaceChildren();
    if (model.primary) actions.append(actionButton(model.primary, "gl-btn gl-btn--primary"));
    if (model.secondary) actions.append(actionButton(model.secondary, "gl-btn gl-btn--ghost"));
    if (model.quiet) actions.append(actionButton(model.quiet, "gl-pop__quiet"));
    if (model.release) actions.append(actionButton(model.release, "gl-pop__quiet"));
  }

  function render(snapshot: PopupSnapshot, force: boolean): void {
    const model = view.popupView(snapshot, { shortcut, platform, recipient });
    const next = JSON.stringify(model);
    if (!force && next === signature) return;
    signature = next;
    pop.dataset.light = model.light;
    eyebrow.textContent = model.eyebrow;
    title.textContent = model.title;
    line.textContent = model.line;
    line2.textContent = model.line2 ?? "";
    line2.hidden = model.line2 === null;
    note.textContent = model.note ?? "";
    note.hidden = model.note === null;
    showAction = model.show;
    show.textContent = showAction?.label ?? "";
    show.hidden = showAction === null;
    settingsAction = model.settings;
    settings.textContent = settingsAction?.label ?? "";
    settings.hidden = settingsAction === null;
    renderApproval(model.approval);
    renderShare(model.share);
    renderActions(model);
  }

  async function refresh(force = false): Promise<void> {
    try {
      render(await request<PopupSnapshot>({ kind: MESSAGE.UI_SNAPSHOT }), force);
    } catch {
      render(UNREACHABLE, force);
    }
  }

  async function start(): Promise<void> {
    const [info, commands] = await Promise.all([
      chromeApi.runtime.getPlatformInfo().catch(() => null),
      chromeApi.commands?.getAll().catch(() => []) ?? Promise.resolve([])
    ]);
    platform = info?.os ?? null;
    shortcut = commands.find((command) => command.name === COMMAND.TOGGLE_HOLD)?.shortcut || null;
    for (const [button, choice] of approvalButtons) {
      button.addEventListener("click", () => {
        if (!pendingApprovalId) return;
        setApprovalDisabled(true);
        void send({ kind: MESSAGE.APPROVAL_DECISION, approval_id: pendingApprovalId, choice });
      });
    }
    shareSessionSelect.addEventListener("change", () => {
      if (sharePicker.hidden || !shareSessionSelect.value) return;
      recipient = shareSessionSelect.value;
      void refresh(true);
    });
    shareTabButton.addEventListener("click", () => {
      if (shareTabButton.disabled) return;
      shareTabButton.disabled = true;
      void send({
        kind: MESSAGE.SHARE_TAB,
        ...(recipient ? { workspace: recipient } : {})
      });
    });
    show.addEventListener("click", () => { if (showAction) void send({ kind: showAction.kind }); });
    settings.addEventListener("click", () => { if (settingsAction) void send({ kind: settingsAction.kind }); });
    chromeApi.runtime.onMessage.addListener((message) => {
      if (message?.kind === MESSAGE.UI_STATE_CHANGED) void refresh();
    });
    chromeApi.storage?.onChanged?.addListener(() => { void refresh(); });
    void refresh();
  }

  void start();
})();
