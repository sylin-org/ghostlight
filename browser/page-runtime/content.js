// SPDX-License-Identifier: Apache-2.0 OR MIT
// Ghostlight -- page-side world-message dispatcher, high-level queries, and closed vocabularies. Included by world.js.
//
// Everything here is a closure binding: the page cannot see, call or replace it. The module hands
// the runtime three bindings: dispatch(message, ctx) runs one world message, applyAmbient(local)
// applies the extension-owned facts, and renderPresentation(signal, preferences) draws one
// signal. Frame transparency (ADR-0138): this instance may live in an embedded frame. Perpetual
// visuals belong to the top document only; target-anchored transients render wherever their
// element lives, because that is what the person should see.
//
// Every failure is an AssetError whose code the service reads; the message is the sentence the
// model may see. An effect kind throws a pre-effect code only before its first mutation, so a
// coded refusal always means the page is unchanged. Loops check ctx.signal.cancelled and end with
// the `cancelled` code.

// The page areas an item can belong to (ADR-0198 decision 19). The service decodes the same closed
// list. Content outside every landmark has no area. (Read by content-semantics.js and golden.rs.)
const AREA_WORDS = Object.freeze(["header", "nav", "aside", "footer", "dialog", "search"]);

// The words a refused fill names a field problem with. The service decodes the same closed list.
// (Read by content-widgets.js, content-forms.js, and golden.rs.)
const FIELD_PROBLEMS = Object.freeze({
  optionMissing: "option_missing",
  optionAmbiguous: "option_ambiguous",
  optionDisabled: "option_disabled",
  multipleValues: "multiple_values",
  notBoolean: "not_boolean",
  format: "format",
  wrongTool: "wrong_tool",
  reverted: "reverted"
});

const { dispatch, applyAmbient, renderPresentation } = (() => {
  // The tiers a capped answer is cut by, and the one reason an item is dropped without a cut
  // (ADR-0198 decision 20). The service decodes the same closed list of keys.
  const LEFT_OUT = Object.freeze({
    hidden: "hidden",
    chrome: "chrome",
    aside: "aside",
    content: "content",
    behindDialog: "behind_dialog"
  });
  // The tiers from the one the cap keeps first to the one it cuts first.
  const TIERS_KEPT_FIRST = Object.freeze([LEFT_OUT.content, LEFT_OUT.aside, LEFT_OUT.chrome, LEFT_OUT.hidden]);
  // The areas that make an item page chrome rather than page content.
  const CHROME_AREAS = new Set(["header", "nav", "footer"]);
  // The tools a control that a fill cannot use is left to, as a wrong_tool problem names them. The
  // service decodes the same closed list.
  const WRONG_TOOL_ROUTES = Object.freeze({
    file: "file",
    button: "button",
    widget: "widget"
  });

  const forms = createContentForms({ FIELD_PROBLEMS, WRONG_TOOL_ROUTES });

  function sliceCodePoints(text, offset, maxChars) {
    const source = String(text ?? "");
    const start = Math.max(0, Number.isFinite(offset) ? Math.trunc(offset) : 0);
    const limit = Math.max(0, Number.isFinite(maxChars) ? Math.trunc(maxChars) : 0);
    const chars = Array.from(source);
    const total = chars.length;
    return {
      text: chars.slice(start, start + limit).join(""),
      truncated: start + limit < total,
      total_chars: total
    };
  }

  // A targeted read: the control's text, and for a native select a last line naming every option.
  function readTarget(element, maxChars, offset = 0) {
    const read = semantics.composedVisibleText(element, Number.MAX_SAFE_INTEGER);
    const line = semantics.tagOf(element) === "select" ? identity.outwardValue(element, { listing: "read" })?.line : "";
    const text = line ? (read.text ? `${read.text}\n${line}` : line) : read.text;
    return sliceCodePoints(text, offset, maxChars);
  }

  function extractArticle(maxChars, offset = 0) {
    const candidates = semantics.queryAll("article, main, [role='main'], [itemprop='articleBody']");
    for (const element of candidates) {
      const result = semantics.composedVisibleText(element, Number.MAX_SAFE_INTEGER);
      if (shared.characters(result.text) >= 80) {
        return { ...sliceCodePoints(result.text, offset, maxChars), article_found: true };
      }
    }
    return { text: "", truncated: false, total_chars: 0, article_found: false };
  }

  function inspectTree(rootElement, maxDepth, maximum) {
    const controlRoles = ["button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "tab", "menuitem", "option", "slider", "spinbutton"];
    // `count` holds the nodes kept so far; a node is counted on entry and given back if it is pruned.
    let count = 0;
    let visits = 0;
    let visitLimitHit = false;
    // Returns the node, or null when it is an unlabeled container whose children were all pruned.
    function build(element, depth, isRoot) {
      count += 1;
      visits += 1;
      const role = semantics.roleFor(element);
      const kind = controlRoles.includes(role) ? "control" : /^h[1-6]$/.test(element.tagName.toLowerCase()) ? "heading" : "container";
      // A container's text is its descendants' text, which their own nodes already carry, so a
      // container is labelled only by a name the page declared for it.
      const label = kind === "container" ? semantics.declaredName(element) ?? "" : semantics.accessibleName(element);
      const node = { kind, label: shared.bounded(label, 120), children: [] };
      // Whether every visible child was visited. A cut node may hide content, so it is kept.
      let explored = true;
      for (const child of semantics.composedChildren(element)) {
        if (child.nodeType !== 1 || !semantics.isComposedVisible(child)) continue;
        if (visits >= semantics.DOCUMENT_TREE_VISIT_LIMIT) {
          visitLimitHit = true;
          explored = false;
          break;
        }
        if (depth >= maxDepth || count >= maximum) {
          explored = false;
          break;
        }
        const built = build(child, depth + 1, false);
        if (built) node.children.push(built);
      }
      if (!isRoot && explored && kind === "container" && node.label === "" && node.children.length === 0) {
        count -= 1;
        return null;
      }
      return node;
    }
    const tree = build(rootElement, 1, true);
    return { tree, nodes: count, truncated: count >= maximum || visitLimitHit };
  }

  // The tier an item is cut in: hidden first, then page chrome, then asides, and page content last.
  function tierOf(element, view) {
    if (!semantics.isComposedVisible(element)) return LEFT_OUT.hidden;
    const area = semantics.pageArea(element, view);
    if (CHROME_AREAS.has(area)) return LEFT_OUT.chrome;
    return area === "aside" ? LEFT_OUT.aside : LEFT_OUT.content;
  }

  // The pool cut to `maximum` by tier. Within a tier the earliest items stay, and the kept items
  // keep their document order. `counts` holds only the tiers that lost items.
  function cutByTier(pool, maximum, view) {
    const counts = {};
    if (pool.length <= maximum) return { kept: pool, counts };
    const tiers = pool.map((element) => tierOf(element, view));
    const keep = new Set();
    let room = maximum;
    for (const tier of TIERS_KEPT_FIRST) {
      tiers.forEach((own, index) => {
        if (own !== tier) return;
        if (room > 0) {
          keep.add(index);
          room -= 1;
        } else {
          counts[tier] = (counts[tier] ?? 0) + 1;
        }
      });
    }
    return { kept: pool.filter((_, index) => keep.has(index)), counts };
  }

  // Whether the browser treats the dialog as modal and open, which makes the rest of the page inert.
  function isOpenModal(dialog) {
    if (dialog.open !== true) return false;
    try {
      return dialog.matches(":modal");
    } catch {
      return false;
    }
  }

  // What makes controls unusable without disabling them: open modal dialogs and inert subtrees.
  function inertGate() {
    return { modals: semantics.queryAll("dialog").filter(isOpenModal), inert: semantics.queryAll("[inert]").length > 0 };
  }

  // Whether a control cannot be acted on because an open modal dialog or an inert ancestor covers
  // it. The action path refuses the same controls (the inert check in the target gate).
  function isBehindDialog(element, gate) {
    if (!semantics.isActionableElement(element)) return false;
    if (gate.inert && semantics.closestAcrossBoundaries(element, "[inert]")) return true;
    return gate.modals.length > 0 && !gate.modals.some((modal) => semantics.composedContains(modal, element));
  }

  // The pool is cut to `maximum` by tier, and what each tier lost is counted in `left_out`.
  // Controls behind an open modal or an inert ancestor are dropped before the cut and counted
  // apart. `truncated` says only that the cap cut something.
  function inspect(kind, maximum, scopeRoot = null) {
    const view = identity.observationView();
    const gate = inertGate();
    const pool = [];
    let behind = 0;
    for (const element of semantics.candidates(kind, scopeRoot)) {
      if (!element.isConnected) continue;
      if (isBehindDialog(element, gate)) behind += 1;
      else pool.push(element);
    }
    const { kept, counts } = cutByTier(pool, maximum, view);
    const truncated = Object.keys(counts).length > 0;
    if (behind) counts[LEFT_OUT.behindDialog] = behind;
    return {
      targets: identity.annotateRepeats(kept.map((element) => identity.observation(element, view)), kept),
      truncated,
      forms: semantics.formCount(view),
      left_out: counts,
      modal_open: gate.modals.length > 0
    };
  }

  // The option texts of a native select, so a dropdown is found by a choice it offers. A
  // credential-class select offers none: what it lists is never searchable.
  function optionTexts(element) {
    if (semantics.tagOf(element) !== "select" || semantics.credentialClass(element)) return "";
    return Array.from(element.options ?? []).map((option) => semantics.oneLine(option.text)).join(" ");
  }

  function findTargets(text, kind, maximum, scopeRoot = null) {
    const needle = text.toLocaleLowerCase();
    const root = scopeRoot ?? document;
    const pool = kind === "control"
      ? semantics.candidates("controls", scopeRoot)
      : semantics.queryAll(semantics.TEXT_FIND_SELECTOR, root, Boolean(scopeRoot)).filter((element) => !semantics.isHiddenInput(element));
    const hits = [];
    for (const element of pool.slice(0, 3000)) {
      const haystack = `${semantics.accessibleName(element)} ${semantics.plainText(element, 2000).text} ${optionTexts(element)}`.toLocaleLowerCase();
      const isControl = semantics.isActionableElement(element);
      if (haystack.includes(needle) && (kind !== "control" || isControl) && (kind !== "text" || !isControl)) {
        hits.push({ element, isControl });
      }
    }
    // A container's text includes its descendants', so a plain container that holds another
    // match is dropped in favor of the deepest one. Controls are always kept. Containers are
    // found by walking each hit's composed ancestors once, which is O(hits * depth).
    const hitElements = new Set(hits.map((hit) => hit.element));
    const containers = new Set();
    for (const hit of hits) {
      for (let node = semantics.composedParent(hit.element); node; node = semantics.composedParent(node)) {
        if (hitElements.has(node)) containers.add(node);
      }
    }
    const kept = hits.filter((hit) => hit.isControl || !containers.has(hit.element));
    // Only the returned targets are observed, so only they get locators.
    const view = identity.observationView();
    const cut = cutByTier(kept.map((hit) => hit.element), maximum, view);
    return {
      targets: identity.annotateRepeats(cut.kept.map((element) => identity.observation(element, view)), cut.kept),
      truncated: Object.keys(cut.counts).length > 0 || pool.length > 3000,
      forms: semantics.formCount(view),
      left_out: cut.counts
    };
  }

  function matchesSemanticSelector(element, message) {
    const needle = String(message.name ?? "").trim().toLocaleLowerCase();
    if (!needle) return false;
    const name = semantics.accessibleName(element).toLocaleLowerCase();
    const hit = message.exact ? name === needle : name.includes(needle);
    if (!hit) return false;
    if (message.role && semantics.roleFor(element) !== message.role) return false;
    if (message.form_scope) {
      const labeledInForm = Array.from(element.labels ?? []).some((label) => Boolean(semantics.formOwner(label) || label.closest?.("form")));
      if (!semantics.formOwner(element) && !labeledInForm) return false;
    }
    return true;
  }

  // The service names the most targets to return. One match past it says the answer was cut.
  function querySemanticTargets(message) {
    const maximum = message.max_results;
    const matches = [];
    const pool = semantics.candidates("controls");
    const view = identity.observationView();
    for (const element of pool.slice(0, 3000)) {
      if (!element.isConnected) continue;
      if (matchesSemanticSelector(element, message)) {
        matches.push(element);
        if (matches.length > maximum) break;
      }
    }
    const kept = matches.slice(0, maximum);
    return {
      targets: identity.annotateRepeats(kept.map((element) => identity.observation(element, view)), kept),
      truncated: matches.length > maximum || pool.length > 3000,
      forms: semantics.formCount(view)
    };
  }

  // The condition poll. With until_satisfied an unmet condition at the timeout is the
  // `unsatisfied` failure; otherwise it is an ordinary answer with satisfied false.
  async function observe(message, ctx) {
    const started = performance.now();
    const deadline = started + message.timeout_ms;
    const needle = typeof message.value === "string" ? shared.normalizeNeedle(message.value) : "";
    const pageHasText = (value) => semantics.plainText(document.body || document.documentElement, Number.MAX_SAFE_INTEGER).text.includes(value);
    const readiness = () => document.readyState === "complete" ? "complete" : "interactive";
    const elapsed = () => Math.round(performance.now() - started);
    const unmet = (readyState) => {
      if (message.until_satisfied === true) throw new AssetError(ERROR_CODES.unsatisfied, "condition was not satisfied before the timeout");
      return { satisfied: false, elapsed_ms: elapsed(), readiness: readyState };
    };
    const settleOptions = (timeoutMs) => ({
      document,
      timeout_ms: timeoutMs,
      now: () => performance.now(),
      cancelled: () => ctx.signal.cancelled
    });

    if (message.condition === "visual_settle") {
      // The target is resolved like any other call's: a gone or unknown one refuses
      // stale_locator rather than letting the whole document's settle stand in for it.
      const targetElement = message.locator ? identity.resolve(message.locator, ctx) : document;
      const visual = await sensor.settleVisual(targetElement, settleOptions(message.timeout_ms));
      if (!visual.settled) return unmet(readiness());
      return { satisfied: true, elapsed_ms: elapsed(), readiness: readiness() };
    }

    while (true) {
      semantics.throwIfCancelled(ctx);
      let satisfied = false;
      if (message.condition === "load_ready") satisfied = document.readyState === "interactive" || document.readyState === "complete";
      if (message.condition === "url_contains") satisfied = location.href.includes(message.value);
      if (message.condition === "text_present") satisfied = pageHasText(needle);
      if (message.condition === "text_absent") satisfied = !pageHasText(needle);
      if (message.condition === "target_present") satisfied = Boolean(identity.heldElement(message.locator)?.isConnected);
      if (message.condition === "target_absent") satisfied = !identity.heldElement(message.locator)?.isConnected;
      if (satisfied) {
        if (message.visual_settle === true) {
          const targetElement = message.locator ? identity.heldElement(message.locator) : document;
          const visual = await sensor.settleVisual(targetElement, settleOptions(Math.max(0, deadline - performance.now())));
          if (!visual.settled) return unmet(readiness());
        }
        return { satisfied: true, elapsed_ms: elapsed(), readiness: readiness() };
      }
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      await semantics.sleep(Math.min(semantics.OBSERVE_POLL_MS, remaining));
    }
    return unmet(document.readyState === "complete" ? "complete" : document.readyState === "interactive" ? "interactive" : "loading");
  }

  function requireOwner(ctx) {
    if (!ctx.owner) throw new AssetError(ERROR_CODES.invalidRequest, "owner call requires an owner element");
    return ctx.owner;
  }

  // Extension-owned facts reach the page with every call and through the ambient shim. Hiding is
  // per document; the perpetual visuals belong to the top document alone.
  function applyAmbient(local) {
    presentation.setHidden(local.hidden);
    if (!IS_TOP) return;
    presentation.setManaged(local.managed);
    presentation.setRecording(local.recording);
    presentation.setRuntimeState(local.runtime);
  }

  // A frame other than the top renders only target-anchored signals.
  function renderPresentation(signal, preferences) {
    if (!IS_TOP && !signal?.locator) return false;
    let rectangle = null;
    if (signal.locator) {
      // The anchor only looks: it never retires, follows or adopts a locator, so drawing one
      // cannot decide what a later call finds. An anchored effect without a live box (gone,
      // hidden, zero-size) renders nowhere instead of collapsing onto the frame origin.
      const element = identity.presentedElement(signal.locator);
      const box = element ? semantics.viewportRectangle(element) : null;
      rectangle = box && box.width > 0 && box.height > 0 ? box : null;
      if (!rectangle) return false;
    }
    return presentation.render(signal, preferences, rectangle);
  }

  // One sampled read: the sensor answers once the page has been quiet and the sample is
  // non-empty or the document is complete, unless the caller asked for no waiting.
  function sampled(message, ctx, extract, isSatisfied) {
    if (message.visual_settle === false) return extract();
    return sensor.settle(extract, isSatisfied, {
      maxWaitMs: message.settle_ms,
      cancelled: () => ctx.signal.cancelled
    });
  }

  const HANDLERS = Object.freeze({
    // Resolve and scroll inside the owning document, then return the exact live geometry. The
    // extension performs the click through Chromium's trusted pointer path. Page-generated clicks
    // can take a different framework path and have erased otherwise valid controlled-form edits.
    activate(message, ctx) {
      const element = forms.requireActionable(identity.resolve(message.locator, ctx), "activate");
      const subject = identity.actionSubject(element, ctx);
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      forms.requireActionable(element, "activate");
      return { activated: true, subject, rectangle: semantics.viewportRectangle(element) };
    },
    // Form submission follows the same rule as activation: the submit click is the dispatch
    // tail, and a handler that opens a page-blocking dialog would freeze this thread mid-click.
    submit_fill(message) {
      const { submitElement } = forms.prepareFill({
        fields: message.fields,
        allow_credentials: message.allow_credentials,
        submit_locator: message.submit_locator
      });
      if (!submitElement) throw new AssetError(ERROR_CODES.invalidRequest, "submit control is required");
      setTimeout(() => submitElement.click(), 0);
      return { submitted: true };
    },
    async prepare_fill(message, ctx) {
      const prepared = await forms.prepareStableFill({
        fields: message.fields,
        allow_credentials: message.allow_credentials,
        submit_locator: message.submit_locator,
        settle_ms: message.settle_ms,
        visual_settle: message.visual_settle
      }, ctx);
      return { prepared: true, field_kinds: prepared.fieldKinds };
    },
    verify_fill_retained(message, ctx) {
      return forms.verifyFillRetained({
        fields: message.fields,
        allow_credentials: message.allow_credentials,
        stable_ms: message.stable_ms,
        poll_ms: message.poll_ms,
        limit_ms: message.limit_ms
      }, ctx);
    },
    // Focus the exact text control for the browser's trusted input and prove it kept focus. The
    // value is typed by the extension afterwards, never by this call.
    focus_text_field(message, ctx) {
      const element = identity.resolve(message.field.locator);
      forms.validateFillElement(element, message.field.value, message.allow_credentials);
      if (!forms.isTextual(element)) throw new AssetError(ERROR_CODES.notEditable, "target does not use browser text input");
      const { subject } = forms.prepareBrowserText(element, message.allow_credentials, ctx);
      return { focused: true, subject };
    },
    async fill_local(message, ctx) {
      const element = identity.resolve(message.field.locator);
      await forms.fillLocalElement(element, message.field.value, message.allow_credentials, ctx);
      return { filled: true };
    },
    async read_text(message, ctx) {
      const entry = semantics.atEntry(ctx);
      const offset = Number.isFinite(message.offset) && message.offset > 0 ? Math.trunc(message.offset) : 0;
      const extract = () => message.locator
        ? readTarget(identity.resolve(message.locator, entry()), message.max_chars, offset)
        : message.mode === "article"
          ? extractArticle(message.max_chars, offset)
          : sliceCodePoints(semantics.composedVisibleText(document.body || document.documentElement, Number.MAX_SAFE_INTEGER).text, offset, message.max_chars);
      const result = await sampled(
        message,
        ctx,
        extract,
        (res) => Boolean((res?.text && res.text.trim().length > 0) || (offset > 0 && (res?.total_chars ?? 0) > 0))
      );
      return { ...result, title: shared.bounded(document.title, 500), url: location.href };
    },
    inspect_tree(message, ctx) {
      const root = message.locator ? identity.resolve(message.locator, ctx) : document.body || document.documentElement;
      const extract = () => inspectTree(root, message.max_depth ?? 6, message.max_nodes);
      return sampled(message, ctx, extract, (res) => Boolean(res?.tree && Array.isArray(res.tree.children) && res.tree.children.length > 0));
    },
    inspect(message, ctx) {
      identity.releaseGoneLocators();
      const entry = semantics.atEntry(ctx);
      const extract = () => {
        const scopeRoot = message.locator ? identity.resolve(message.locator, entry()) : null;
        return inspect(message.inspect_kind, message.max_items, scopeRoot);
      };
      return sampled(message, ctx, extract, (res) => res.targets.length > 0);
    },
    find(message, ctx) {
      identity.releaseGoneLocators();
      const entry = semantics.atEntry(ctx);
      const extract = () => {
        const scopeRoot = message.locator ? identity.resolve(message.locator, entry()) : null;
        return findTargets(message.text, message.find_kind, message.max_results, scopeRoot);
      };
      return sampled(message, ctx, extract, (res) => res.targets.length > 0);
    },
    describe(message, ctx) {
      identity.releaseGoneLocators();
      const view = identity.observationView();
      return { targets: message.locators.map((locator) => identity.observation(identity.resolve(locator, ctx), view)) };
    },
    query_semantic(message, ctx) {
      identity.releaseGoneLocators();
      const extract = () => querySemanticTargets(message);
      return sampled(message, ctx, extract, (res) => res.targets.length > 0);
    },
    describe_focused() {
      return { targets: [identity.observation(semantics.focusedControl())] };
    },
    verify_focused_text(message) {
      if (!document.hasFocus()) throw new AssetError(ERROR_CODES.noFocusedControl, "no editable control is focused");
      return forms.verifyBrowserTextFocus(semantics.deepestActiveElement(), message.allow_credentials);
    },
    clear_focused(message) {
      return forms.clearText(semantics.focusedControl(), message.allow_credentials);
    },
    type_text(message, ctx) {
      return forms.typeText(identity.resolve(message.locator, ctx), message.text, message.clear_first, message.allow_credentials, ctx);
    },
    drop_files(message) {
      const dropTarget = semantics.deepestElementFromPoint(document, message.x, message.y);
      if (!dropTarget) throw new AssetError(ERROR_CODES.noSubject, "no element is at the drop point");
      const transfer = new DataTransfer();
      for (const file of message.files) transfer.items.add(forms.decodeFile(file));
      dropTarget.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, composed: true, dataTransfer: transfer }));
      return { uploaded_count: message.files.length, uploaded_bytes: message.files.reduce((sum, file) => sum + file.size, 0) };
    },
    box(message, ctx) {
      const element = forms.requireActionable(identity.resolve(message.locator, ctx), "box");
      return { rectangle: semantics.viewportRectangle(element), subject: identity.actionSubject(element, ctx) };
    },
    scroll_offset() {
      return { x: scrollX, y: scrollY };
    },
    focus(message, ctx) {
      const element = forms.requireActionable(identity.resolve(message.locator, ctx), "focus");
      const subject = identity.actionSubject(element, ctx);
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      element.focus({ preventScroll: true });
      return { focused: true, subject };
    },
    scroll(message, ctx) {
      let subject = null;
      if (message.locator) {
        const element = forms.requireActionable(identity.resolve(message.locator, ctx), "scroll");
        subject = identity.actionSubject(element, ctx);
        element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        return { x: scrollX, y: scrollY, subject };
      }
      return semantics.pageScroll(message.direction, message.amount);
    },
    scroll_point(message) {
      const margin = 24;
      if (message.x < scrollX + margin || message.x > scrollX + innerWidth - margin || message.y < scrollY + margin || message.y > scrollY + innerHeight - margin) {
        scrollTo({ left: Math.max(0, message.x - innerWidth / 2), top: Math.max(0, message.y - innerHeight / 2), behavior: "instant" });
      }
      const x = message.x - scrollX;
      const y = message.y - scrollY;
      return { x, y, subject: semantics.subjectAtViewportPoint(x, y) };
    },
    viewport_point(message) {
      const x = message.x - scrollX;
      const y = message.y - scrollY;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) throw new AssetError(ERROR_CODES.outsideViewport, "drag point is outside the current viewport");
      return { x, y, subject: semantics.subjectAtViewportPoint(x, y) };
    },
    // The routing half of pointer translation: what lies under a point in this document. An
    // embed is reported without a subject, because the caller descends into it.
    hit_point(message) {
      const x = message.x - (message.page === true ? scrollX : 0);
      const y = message.y - (message.page === true ? scrollY : 0);
      const hit = semantics.deepestElementFromPoint(document, x, y);
      if (!hit) throw new AssetError(ERROR_CODES.noSubject, "point has no current document subject");
      const embed = semantics.isEmbed(hit);
      return { x, y, embed, subject: embed ? null : identity.actionSubject(semantics.closestAcrossBoundaries(hit, semantics.ACTIONABLE_SELECTOR) || hit) };
    },
    // The parent-side half of pointer translation (ADR-0138): where the owner iframe's content
    // box sits in this document's viewport. Scroll the owner into view first when offscreen.
    owner_box(_message, ctx) {
      const owner = requireOwner(ctx);
      const rect = owner.getBoundingClientRect();
      const right = rect.right ?? (rect.left + rect.width);
      const bottom = rect.bottom ?? (rect.top + rect.height);
      if (bottom <= 0 || rect.top >= innerHeight || right <= 0 || rect.left >= innerWidth) {
        owner.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      }
      return semantics.contentBox(owner);
    },
    owner_probe(message, ctx) {
      const owner = requireOwner(ctx);
      const { left, top } = semantics.contentBox(owner);
      return { hit: semantics.deepestElementFromPoint(document, message.x, message.y) === owner, left, top };
    },
    focus_probe() {
      return { focused: semantics.documentHasPageFocus() };
    },
    require_focused() {
      if (!semantics.documentHasPageFocus()) throw new AssetError(ERROR_CODES.focusLost, "browser focus is not in this document");
      return { focused: true };
    },
    hover(message, ctx) {
      const element = forms.requireActionable(identity.resolve(message.locator, ctx), "hover");
      element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      return { rectangle: semantics.viewportRectangle(element), subject: identity.actionSubject(element, ctx) };
    },
    upload_files(message, ctx) {
      const element = identity.resolve(message.locator, ctx);
      const subject = identity.actionSubject(element, ctx);
      return { ...forms.uploadFiles(element, message.files), subject };
    },
    // A recording export: the bytes arrive as the call's attachment, never in the message.
    attach_file(message, ctx) {
      const attachment = ctx.attachment;
      if (!attachment) throw new AssetError(ERROR_CODES.invalidRequest, "attach_file requires an attachment");
      const element = identity.resolve(message.locator, ctx);
      const subject = identity.actionSubject(element, ctx);
      const file = { name: message.file_name, media_type: attachment.media_type, data: attachment.data, size: attachment.size };
      return { ...forms.uploadFiles(element, [file]), subject };
    },
    observe(message, ctx) {
      return observe(message, ctx);
    }
  });

  async function dispatch(message, ctx) {
    const handler = Object.hasOwn(HANDLERS, message.kind) ? HANDLERS[message.kind] : null;
    if (!handler) throw new AssetError(ERROR_CODES.unknownKind, "unknown content primitive");
    return handler(message, ctx);
  }

  return { dispatch, applyAmbient, renderPresentation };
})();
