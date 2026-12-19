import { isSessionId } from "../../shared/ids.ts";
import { parseHostHash, tokenFromHref } from "../../shared/links.ts";

export type Route =
  | { name: "menu" }
  | { name: "share"; sessionId: string; token: string | null }
  | { name: "watch"; sessionId: string }
  | { name: "stop"; sessionId: string; token: string | null }
  | { name: "host"; sessionId: string; shareToken: string | null; stopToken: string | null }
  | { name: "missing" };

export function currentRoute(): Route {
  const path = location.pathname.replace(/\/$/, "") || "/";
  if (path === "/") return { name: "menu" };
  const share = path.match(/^\/s\/([a-z0-9]+)$/);
  if (share?.[1] && isSessionId(share[1])) {
    return { name: "share", sessionId: share[1], token: tokenFromHref(location.href) };
  }
  const watch = path.match(/^\/v\/([a-z0-9]+)$/);
  if (watch?.[1] && isSessionId(watch[1])) return { name: "watch", sessionId: watch[1] };
  const stop = path.match(/^\/x\/([a-z0-9]+)$/);
  if (stop?.[1] && isSessionId(stop[1])) {
    return { name: "stop", sessionId: stop[1], token: tokenFromHref(location.href) };
  }
  const host = path.match(/^\/h\/([a-z0-9]+)$/);
  if (host?.[1] && isSessionId(host[1])) {
    const secrets = parseHostHash(location.hash);
    return {
      name: "host",
      sessionId: host[1],
      shareToken: secrets?.shareToken ?? null,
      stopToken: secrets?.stopToken ?? null,
    };
  }
  return { name: "missing" };
}

export function navigate(href: string): void {
  const url = new URL(href, location.origin);
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${location.pathname}${location.search}${location.hash}`;
  if (next !== current) history.pushState(null, "", next);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
