// SPDX-License-Identifier: Apache-2.0 OR MIT
// Generated from browser/extension/src/popup.ts by scripts/build-browser.mjs.
"use strict";
(() => {
  // browser/extension/src/popup.ts
  (function ghostlightPopup() {
    "use strict";
    const globals = globalThis;
    const view = globals.GhostlightPopupView;
    const { PAGE: MESSAGE, COMMAND, APPROVAL_CHOICE } = globals.GhostlightMessages;
    const chromeApi = globals.chrome;
    const DOCS_URL = globals.GhostlightSetupView?.LINKS?.documentation?.url ?? "https://sylin.org/ghostlight/";
    const ICON = {
      pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6v12M15 6v12"/></svg>',
      play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>'
    };
    const ICON_FOR_INTENT = {
      [view.INTENT.HOLD]: ICON.pause,
      [view.INTENT.RESUME]: ICON.play
    };
    const byId = (id) => document.getElementById(id);
    const pop = byId("pop");
    const eyebrow = byId("eyebrow");
    const title = byId("title");
    const line = byId("line");
    const line2 = byId("line2");
    const approval = byId("approval");
    const approvalMeta = byId("approval-meta");
    const approvalSummary = byId("approval-summary");
    const allowOnceButton = byId("approval-allow-once");
    const allowSessionButton = byId("approval-allow-session");
    const alwaysAllowButton = byId("approval-always-allow");
    const denyButton = byId("approval-deny");
    const shareSection = byId("share");
    const sharePicker = byId("share-picker");
    const shareSessionLabel = byId("share-session-label");
    const shareSessionSelect = byId("share-session");
    const shareTabButton = byId("share-tab");
    const note = byId("note");
    const actions = byId("actions");
    const problem = byId("problem");
    const settings = byId("settings");
    const show = byId("show");
    const approvalButtons = [
      [allowOnceButton, APPROVAL_CHOICE.ALLOW_ONCE],
      [allowSessionButton, APPROVAL_CHOICE.ALLOW_SESSION],
      [alwaysAllowButton, APPROVAL_CHOICE.ALWAYS_ALLOW],
      [denyButton, APPROVAL_CHOICE.DENY]
    ];
    const UNREACHABLE = Object.freeze({
      connected: false,
      compatible: true,
      control_state: "active",
      attached_tabs: 0,
      recording_tabs: 0,
      activity: [],
      pending_approval: null,
      sessions: [],
      active_tab: null
    });
    let platform = null;
    let shortcut = null;
    let signature = null;
    let showAction = null;
    let settingsAction = null;
    let pendingApprovalId = null;
    let recipient = null;
    async function request(message) {
      const response = await chromeApi.runtime.sendMessage(message);
      if (!response?.ok) throw new Error(response?.error || "Ghostlight did not respond.");
      return response.value;
    }
    function element(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== void 0) node.textContent = text;
      return node;
    }
    function icon(markup) {
      const holder = document.createElement("template");
      holder.innerHTML = markup;
      return holder.content.firstElementChild;
    }
    function showProblem(message) {
      problem.textContent = message;
      problem.hidden = message === "";
    }
    function setApprovalDisabled(disabled) {
      for (const [button] of approvalButtons) button.disabled = disabled;
    }
    function open(target) {
      if (target === view.OPEN.SETUP) chromeApi.tabs.create({ url: DOCS_URL }).catch(() => {
      });
    }
    async function send(message) {
      try {
        const outcome = await request(message);
        showProblem(outcome?.message ?? "");
      } catch (error) {
        showProblem(error instanceof Error ? error.message : String(error));
      }
      await refresh(true);
    }
    function pressFor(action) {
      if (action.open) return () => open(action.open);
      if (action.release) return () => {
        void send({ kind: MESSAGE.RELEASE_DEBUGGER_SESSIONS });
      };
      return () => {
        void send({ kind: MESSAGE.RUNTIME_CONTROL, intent: action.intent });
      };
    }
    function actionButton(action, className) {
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
    function renderApproval(item) {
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
    function renderShare(share) {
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
      if (share.sessions.length > 1 || share.sessions.length === 1 && share.disabled) {
        sharePicker.hidden = false;
        if (!share.defaultWorkspace) {
          const placeholder = element("option", void 0, view.WORDS.share.choose);
          placeholder.value = "";
          placeholder.disabled = true;
          shareSessionSelect.append(placeholder);
        }
        for (const option of share.sessions) {
          const node = element("option", void 0, option.agent);
          node.value = option.workspace;
          shareSessionSelect.append(node);
        }
        shareSessionSelect.value = share.defaultWorkspace ?? "";
      } else {
        sharePicker.hidden = true;
      }
    }
    function renderActions(model) {
      actions.replaceChildren();
      if (model.primary) actions.append(actionButton(model.primary, "gl-btn gl-btn--primary"));
      if (model.secondary) actions.append(actionButton(model.secondary, "gl-btn gl-btn--ghost"));
      if (model.quiet) actions.append(actionButton(model.quiet, "gl-pop__quiet"));
      if (model.release) actions.append(actionButton(model.release, "gl-pop__quiet"));
    }
    function render(snapshot, force) {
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
    async function refresh(force = false) {
      try {
        render(await request({ kind: MESSAGE.UI_SNAPSHOT }), force);
      } catch {
        render(UNREACHABLE, force);
      }
    }
    async function start() {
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
          ...recipient ? { workspace: recipient } : {}
        });
      });
      show.addEventListener("click", () => {
        if (showAction) void send({ kind: showAction.kind });
      });
      settings.addEventListener("click", () => {
        if (settingsAction) void send({ kind: settingsAction.kind });
      });
      chromeApi.runtime.onMessage.addListener((message) => {
        if (message?.kind === MESSAGE.UI_STATE_CHANGED) void refresh();
      });
      chromeApi.storage?.onChanged?.addListener(() => {
        void refresh();
      });
      void refresh();
    }
    void start();
  })();
})();
