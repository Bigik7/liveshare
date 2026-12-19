import { createId, isPeerId, isSessionId, isToken } from "../../shared/ids.ts";

const ACTIVE = "liveshare-active";
const LAST_HOST = "liveshare-last-host";

export interface HostRecord {
  shareToken: string;
  stopToken: string;
  origin?: string;
}

export function peerIdFor(role: string): string {
  const key = `liveshare-peer-${role}`;
  const existing = sessionStorage.getItem(key);
  if (existing && isPeerId(existing)) return existing;
  const created = createId(12);
  sessionStorage.setItem(key, created);
  return created;
}

export function saveHost(id: string, record: HostRecord): void {
  sessionStorage.setItem(`liveshare-host:${id}`, JSON.stringify(record));
  sessionStorage.setItem(LAST_HOST, id);
}

export function loadHost(id: string): HostRecord | null {
  return readHost(sessionStorage.getItem(`liveshare-host:${id}`));
}

export function loadLastHost(): { id: string; record: HostRecord } | null {
  const id = sessionStorage.getItem(LAST_HOST);
  if (!id || !isSessionId(id)) return null;
  const record = loadHost(id);
  if (!record) return null;
  return { id, record };
}

export function saveActiveShare(sessionId: string, token: string): void {
  sessionStorage.setItem(ACTIVE, JSON.stringify({ sessionId, token }));
}

export function clearActiveShare(): void {
  sessionStorage.removeItem(ACTIVE);
}

export function forgetActiveShareKey(): void {
  sessionStorage.removeItem(ACTIVE);
}

/**
 * A reload throws away the MediaStream. If this tab was live, start capture
 * again without an in-app confirmation. The browser will still show its picker.
 */
export function takeActiveShareForRestore(): { sessionId: string; token: string } | null {
  if (!shouldRestoreShare()) return null;
  const raw = sessionStorage.getItem(ACTIVE);
  sessionStorage.removeItem(ACTIVE);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { sessionId?: string; token?: string };
    if (!parsed.sessionId || !parsed.token) return null;
    if (!isSessionId(parsed.sessionId) || !isToken(parsed.token)) return null;
    return { sessionId: parsed.sessionId, token: parsed.token };
  } catch {
    return null;
  }
}

function readHost(raw: string | null): HostRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<HostRecord>;
    if (!parsed.shareToken || !parsed.stopToken) return null;
    if (!isToken(parsed.shareToken) || !isToken(parsed.stopToken)) return null;
    const origin = typeof parsed.origin === "string" && /^https?:\/\/.+/i.test(parsed.origin) ? parsed.origin.replace(/\/$/, "") : undefined;
    return { shareToken: parsed.shareToken, stopToken: parsed.stopToken, origin };
  } catch {
    return null;
  }
}

function shouldRestoreShare(): boolean {
  const nav = performance.getEntriesByType("navigation")[0];
  if (!(nav instanceof PerformanceNavigationTiming)) return false;
  return nav.type === "reload" || nav.type === "back_forward";
}
