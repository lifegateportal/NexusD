"use client";

import type { LibraryTrafficEventInput } from "@/lib/schemas/library-analytics";

type PageViewEvent = Extract<LibraryTrafficEventInput, { eventType: "page_view" }>;
export type LibraryInteractionEvent = Exclude<LibraryTrafficEventInput, PageViewEvent>;
export type ClientLibraryInteractionEvent<T = LibraryInteractionEvent> = T extends LibraryInteractionEvent
  ? Omit<T, "path" | "sessionId" | "browserId">
  : never;

const pendingKeys = new Set<string>();

function getSessionId(): string {
  try {
    const existing = sessionStorage.getItem("pjdl_traffic_session");
    if (existing) return existing;
    const created = crypto.randomUUID();
    sessionStorage.setItem("pjdl_traffic_session", created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

function getBrowserId(): string | null {
  try {
    const existing = localStorage.getItem("pjdl_traffic_browser_v1");
    if (existing && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(existing)) {
      return existing;
    }
    const created = crypto.randomUUID();
    localStorage.setItem("pjdl_traffic_browser_v1", created);
    return created;
  } catch {
    return null;
  }
}

function getSource(): string {
  if (!document.referrer) return "Direct / unknown";
  try {
    const referrer = new URL(document.referrer);
    return referrer.origin === window.location.origin
      ? "Internal navigation"
      : referrer.hostname;
  } catch {
    return "Direct / unknown";
  }
}

function getDevice(): "mobile" | "tablet" | "desktop" {
  const width = window.innerWidth;
  if (width < 768) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

function getDedupeKey(event: ClientLibraryInteractionEvent): string | null {
  if (!("contentId" in event)) return null;
  const progress = "progressPercent" in event ? `:${event.progressPercent}` : "";
  const contentType = "contentType" in event ? `${event.contentType}:` : "";
  return `${event.eventType}:${contentType}${event.contentId}${progress}`;
}

async function postEvent(
  event: LibraryTrafficEventInput,
  dedupeKey?: string | null,
): Promise<void> {
  if (navigator.doNotTrack === "1") return;
  if (dedupeKey) {
    try {
      if (sessionStorage.getItem(`pjdl_traffic_once:${dedupeKey}`) === "1") return;
    } catch {
      dedupeKey = null;
    }
    if (dedupeKey && pendingKeys.has(dedupeKey)) return;
    if (dedupeKey) pendingKeys.add(dedupeKey);
  }

  try {
    const response = await fetch("/api/library/traffic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
      keepalive: true,
    });
    if (!response.ok) {
      console.warn("Library traffic was not recorded.", response.status);
      return;
    }
    if (dedupeKey) {
      try {
        sessionStorage.setItem(`pjdl_traffic_once:${dedupeKey}`, "1");
      } catch {
        pendingKeys.delete(dedupeKey);
      }
    }
  } catch (error: unknown) {
    console.warn("Library traffic could not be recorded.", error);
  } finally {
    if (dedupeKey) pendingKeys.delete(dedupeKey);
  }
}

export function trackLibraryPageView(path: string): void {
  if (!path.startsWith("/library")) return;
  void postEvent({
    eventType: "page_view",
    path,
    pageTitle: document.title.trim().slice(0, 300) || "Library page",
    sessionId: getSessionId(),
    browserId: getBrowserId(),
    source: getSource(),
    device: getDevice(),
  });
}

export function trackLibraryInteraction(event: ClientLibraryInteractionEvent): void {
  if (typeof window === "undefined" || !window.location.pathname.startsWith("/library")) return;
  void postEvent({
    ...event,
    path: window.location.pathname,
    sessionId: getSessionId(),
    browserId: getBrowserId(),
  }, getDedupeKey(event));
}
