(function installGhostlightShared(root, factory) {
  const api = factory();
  root.GhostlightShared = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(globalThis, function createGhostlightShared() {
  "use strict";
  const HIGH_SURROGATES = Object.freeze({ first: 55296, last: 56319 });
  function bounded(value, maximum) {
    const text = String(value ?? "");
    if (text.length <= maximum) return text;
    const cut = text.slice(0, maximum);
    const last = cut.charCodeAt(cut.length - 1);
    return last >= HIGH_SURROGATES.first && last <= HIGH_SURROGATES.last ? cut.slice(0, -1) : cut;
  }
  function wellFormed(value) {
    if (typeof value === "string") {
      const wf = value;
      return wf.isWellFormed() ? value : wf.toWellFormed();
    }
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      let copy2 = null;
      for (let index = 0; index < value.length; index += 1) {
        const formed = wellFormed(value[index]);
        if (formed !== value[index]) (copy2 ??= value.slice())[index] = formed;
      }
      return copy2 ?? value;
    }
    let copy = null;
    for (const [key, member] of Object.entries(value)) {
      const formedKey = wellFormed(key);
      const formed = wellFormed(member);
      if (formedKey === key && formed === member) continue;
      copy ??= { ...value };
      if (formedKey !== key) delete copy[key];
      copy[formedKey] = formed;
    }
    return copy ?? value;
  }
  function readinessForStatus(status) {
    if (status === "loading") return "loading";
    if (status === "complete") return "complete";
    return "unknown";
  }
  function activityLabel(activity) {
    const labels = {
      quiet: "Ghostlight",
      navigate: "Navigating",
      click: "Clicking",
      hover: "Hovering",
      drag: "Dragging",
      type: "Typing",
      key: "Keyboard",
      scroll: "Scrolling",
      read: "Reading page",
      find: "Finding on page",
      screenshot: "Screenshot",
      zoom: "Zooming",
      fill: "Filling form",
      upload: "Uploading file",
      script: "Running JavaScript",
      wait: "Waiting",
      dialog: "Browser dialog"
    };
    return labels[activity] ?? "Ghostlight";
  }
  function browserEventFrame(event) {
    return { kind: "event", event: { ...event } };
  }
  const BROWSER_NAME_MAX = 40;
  const GENERIC_BRANDS = /not.*a.*brand|chromium/i;
  function browserName(brands) {
    if (!Array.isArray(brands)) return null;
    const named = brands.map((entry) => entry?.brand).filter((brand) => typeof brand === "string" && Boolean(brand.trim()) && !GENERIC_BRANDS.test(brand));
    const chosen = named[named.length - 1];
    return chosen ? bounded(chosen, BROWSER_NAME_MAX) : null;
  }
  const NATIVE_HOST_ABSENT_MARKER = "native messaging host not found";
  const LINK_CONNECTED = "connected";
  const LINK_UNREACHABLE = "unreachable";
  const LINK_HOST_ABSENT = "host_absent";
  const LINK_SERVICE_OUTDATED = "service_outdated";
  const LINK_ADAPTER_OUTDATED = "adapter_outdated";
  const ADAPTER_INCOMPATIBLE = "adapter_incompatible";
  function linkState({
    connected,
    compatible,
    outdated = false,
    adapterOutdated = false,
    lastError
  }) {
    if (adapterOutdated) return LINK_ADAPTER_OUTDATED;
    if (outdated) return LINK_SERVICE_OUTDATED;
    if (connected && compatible) return LINK_CONNECTED;
    const reason = typeof lastError === "string" ? lastError.toLowerCase() : "";
    if (reason.includes(NATIVE_HOST_ABSENT_MARKER)) return LINK_HOST_ABSENT;
    return LINK_UNREACHABLE;
  }
  function heartbeatAcknowledgement(frame) {
    if (frame?.kind !== "heartbeat" || typeof frame.sequence !== "number" || !Number.isSafeInteger(frame.sequence) || frame.sequence < 1 || frame.sequence > 4294967295) return null;
    return { kind: "heartbeat_ack", sequence: frame.sequence };
  }
  return Object.freeze({
    bounded,
    wellFormed,
    readinessForStatus,
    activityLabel,
    browserEventFrame,
    browserName,
    heartbeatAcknowledgement,
    NATIVE_HOST_ABSENT_MARKER,
    LINK_CONNECTED,
    LINK_UNREACHABLE,
    LINK_HOST_ABSENT,
    LINK_SERVICE_OUTDATED,
    LINK_ADAPTER_OUTDATED,
    ADAPTER_INCOMPATIBLE,
    linkState
  });
});
