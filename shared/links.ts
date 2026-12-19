import { isSessionId, isToken } from "./ids.ts";

export interface ShareLinks {
  share: string;
  watch: string;
  stop: string;
  host: string;
}

export function buildLinks(origin: string, id: string, shareToken: string, stopToken: string): ShareLinks {
  const base = origin.replace(/\/$/, "");
  return {
    // Query, not a hash: chat apps and Android paste keep ?t=, and a hash is often dropped.
    share: `${base}/s/${id}?t=${shareToken}`,
    watch: `${base}/v/${id}`,
    stop: `${base}/x/${id}?t=${stopToken}`,
    host: `${base}/h/${id}#${shareToken}.${stopToken}`,
  };
}

/** Accept `?t=` / `?token=` and the older `#token` form. */
export function tokenFromHref(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href, "http://localhost");
  } catch {
    return null;
  }
  const query = url.searchParams.get("t") ?? url.searchParams.get("token");
  if (query && isToken(query)) return query;
  return tokenFromHash(url.hash);
}

export function decodeHash(hash: string): string {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function tokenFromHash(hash: string): string | null {
  const raw = decodeHash(hash);
  return isToken(raw) ? raw : null;
}

export function parseHostHash(hash: string): { shareToken: string; stopToken: string } | null {
  const raw = decodeHash(hash);
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const shareToken = raw.slice(0, dot);
  const stopToken = raw.slice(dot + 1);
  if (!isToken(shareToken) || !isToken(stopToken)) return null;
  return { shareToken, stopToken };
}

export function sessionIdFromInput(value: string): string | null {
  const trimmed = value.trim();
  if (isSessionId(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed, "http://localhost");
    const match = url.pathname.match(/^\/(?:v|s|x|h)\/([a-z0-9]+)$/);
    if (match?.[1] && isSessionId(match[1])) return match[1];
  } catch {
    return null;
  }
  return null;
}
