// Ghostlight -- the small helpers the worker and the other extension modules share: bounded text,
// readiness and activity vocabulary, the browser name, the link classification and the heartbeat reply.
import type {
  EventFrame,
  HeartbeatAckFrame,
  ProtocolEvent,
  Readiness
} from "../../../protocol/protocol.d.ts";

export type LinkClassification =
  | "connected"
  | "unreachable"
  | "host_absent"
  | "service_outdated"
  | "adapter_outdated";

export interface UserAgentBrand {
  brand?: string | null;
  version?: string | null;
}

export interface LinkStateInput {
  connected: boolean;
  compatible: boolean;
  outdated?: boolean;
  adapterOutdated?: boolean;
  lastError?: string | null;
}

export interface HeartbeatInput {
  kind?: unknown;
  sequence?: unknown;
}

export interface GhostlightSharedApi {
  bounded(value: unknown, maximum: number): string;
  wellFormed<T>(value: T): T;
  readinessForStatus(status: unknown): Readiness;
  activityLabel(activity: string): string;
  browserEventFrame(event: ProtocolEvent): EventFrame;
  browserName(brands: ReadonlyArray<UserAgentBrand> | null | undefined): string | null;
  heartbeatAcknowledgement(frame: HeartbeatInput | null | undefined): HeartbeatAckFrame | null;
  readonly NATIVE_HOST_ABSENT_MARKER: "native messaging host not found";
  readonly LINK_CONNECTED: "connected";
  readonly LINK_UNREACHABLE: "unreachable";
  readonly LINK_HOST_ABSENT: "host_absent";
  readonly LINK_SERVICE_OUTDATED: "service_outdated";
  readonly LINK_ADAPTER_OUTDATED: "adapter_outdated";
  readonly ADAPTER_INCOMPATIBLE: "adapter_incompatible";
  linkState(input: LinkStateInput): LinkClassification;
}

interface WellFormedString {
  isWellFormed(): boolean;
  toWellFormed(): string;
}

(function installGhostlightShared(
  root: GlobalGhostlightRegistry,
  factory: () => GhostlightSharedApi
) {
  const api = factory();
  root.GhostlightShared = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(globalThis, function createGhostlightShared(): GhostlightSharedApi {
  "use strict";

  const HIGH_SURROGATES = Object.freeze({ first: 0xd800, last: 0xdbff });

  // `value` as text of at most `maximum` UTF-16 code units. A cut that would end on the first half
  // of a surrogate pair, an emoji's, ends before it.
  function bounded(value: unknown, maximum: number): string {
    const text = String(value ?? "");
    if (text.length <= maximum) return text;
    const cut = text.slice(0, maximum);
    const last = cut.charCodeAt(cut.length - 1);
    return last >= HIGH_SURROGATES.first && last <= HIGH_SURROGATES.last ? cut.slice(0, -1) : cut;
  }

  // Native messaging carries each frame as UTF-8 JSON, which has no form for a lone UTF-16
  // surrogate, half an emoji, such as a page can put in its own title or text. V8 writes one as an
  // escape the service's JSON reader refuses, and the whole frame is lost. This returns `value` with
  // every string in it, keys included, well formed (a lone surrogate becomes U+FFFD), and returns
  // `value` itself when nothing needed it, so a large frame is not copied.
  function wellFormed<T>(value: T): T {
    if (typeof value === "string") {
      const wf = value as unknown as WellFormedString;
      return (wf.isWellFormed() ? value : wf.toWellFormed()) as unknown as T;
    }
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      let copy: unknown[] | null = null;
      for (let index = 0; index < value.length; index += 1) {
        const formed = wellFormed(value[index]);
        if (formed !== value[index]) (copy ??= value.slice())[index] = formed;
      }
      return (copy ?? value) as T;
    }
    let copy: Record<string, unknown> | null = null;
    for (const [key, member] of Object.entries(value as Record<string, unknown>)) {
      const formedKey = wellFormed(key);
      const formed = wellFormed(member);
      if (formedKey === key && formed === member) continue;
      copy ??= { ...(value as Record<string, unknown>) };
      if (formedKey !== key) delete copy[key];
      copy[formedKey] = formed;
    }
    return (copy ?? value) as T;
  }

  function readinessForStatus(status: unknown): Readiness {
    if (status === "loading") return "loading";
    if (status === "complete") return "complete";
    return "unknown";
  }

  function activityLabel(activity: string): string {
    const labels: Record<string, string> = {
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

  function browserEventFrame(event: ProtocolEvent): EventFrame {
    return { kind: "event", event: { ...event } };
  }

  // Chromium names its browser in the user-agent brand list. The service never routes on this
  // string; it exists so a person or a model can tell two connected browsers apart.
  const BROWSER_NAME_MAX = 40;
  const GENERIC_BRANDS = /not.*a.*brand|chromium/i;

  function browserName(brands: ReadonlyArray<UserAgentBrand> | null | undefined): string | null {
    if (!Array.isArray(brands)) return null;
    const named = brands
      .map((entry) => entry?.brand)
      .filter((brand): brand is string => typeof brand === "string" && Boolean(brand.trim()) && !GENERIC_BRANDS.test(brand));
    // The most specific brand is last: Chromium, then Chrome, then Edge on an Edge build.
    const chosen = named[named.length - 1];
    return chosen ? bounded(chosen, BROWSER_NAME_MAX) : null;
  }

  // Chrome reports a missing native-messaging host through the disconnect reason, which is the one
  // local signal that separates "Ghostlight was never installed on this computer" from "the service
  // is not running right now". A browser profile syncs the extension onto a new machine; the native
  // host does not travel with it, so this is the ordinary state on a second computer, not an edge
  // case. The match is a narrowing hint on Chrome's wording, never a contract: anything we do not
  // recognize stays the ordinary unreachable state, because a vague answer beats a wrong one.
  const NATIVE_HOST_ABSENT_MARKER = "native messaging host not found" as const;

  const LINK_CONNECTED = "connected" as const;
  const LINK_UNREACHABLE = "unreachable" as const;
  const LINK_HOST_ABSENT = "host_absent" as const;
  const LINK_SERVICE_OUTDATED = "service_outdated" as const;
  const LINK_ADAPTER_OUTDATED = "adapter_outdated" as const;

  // The code of the service's `error` frame that refuses a hello this extension sent because the
  // service does not speak its protocol: this extension is the side to update.
  const ADAPTER_INCOMPATIBLE = "adapter_incompatible" as const;

  // The closed classification a surface renders. A service that refused this extension as outdated
  // said so outright, so that outranks everything; an outdated service is known from the hello that
  // never came, so it outranks a disconnect reason; a connected link is never reclassified.
  function linkState({
    connected,
    compatible,
    outdated = false,
    adapterOutdated = false,
    lastError
  }: LinkStateInput): LinkClassification {
    if (adapterOutdated) return LINK_ADAPTER_OUTDATED;
    if (outdated) return LINK_SERVICE_OUTDATED;
    if (connected && compatible) return LINK_CONNECTED;
    const reason = typeof lastError === "string" ? lastError.toLowerCase() : "";
    if (reason.includes(NATIVE_HOST_ABSENT_MARKER)) return LINK_HOST_ABSENT;
    return LINK_UNREACHABLE;
  }

  function heartbeatAcknowledgement(
    frame: HeartbeatInput | null | undefined
  ): HeartbeatAckFrame | null {
    if (frame?.kind !== "heartbeat"
      || typeof frame.sequence !== "number"
      || !Number.isSafeInteger(frame.sequence)
      || frame.sequence < 1
      || frame.sequence > 0xffffffff) return null;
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

export {};
