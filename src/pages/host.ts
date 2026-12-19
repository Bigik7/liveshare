import { SESSION_TTL_MS } from "../../shared/limits.ts";
import { buildLinks } from "../../shared/links.ts";
import type { PublicSession } from "../../shared/protocol.ts";
import { fetchSession, signalingUrl, stopSession } from "../lib/api.ts";
import { copyText, h, markCopied } from "../lib/dom.ts";
import { Signaling } from "../lib/signaling.ts";
import { loadHost, peerIdFor, saveHost } from "../lib/storage.ts";

const HOURS = Math.round(SESSION_TTL_MS / 3_600_000);

export function renderHost(
  root: HTMLElement,
  sessionId: string,
  secrets: { shareToken: string | null; stopToken: string | null },
): () => void {
  const stored = loadHost(sessionId);
  const shareToken = secrets.shareToken ?? stored?.shareToken ?? null;
  const stopToken = secrets.stopToken ?? stored?.stopToken ?? null;
  const origin = stored?.origin || location.origin;
  if (shareToken && stopToken) saveHost(sessionId, { shareToken, stopToken, origin: stored?.origin });

  const status = h("p", { class: "status-line", role: "status" }, "Checking the session…");
  root.append(
    h("a", { class: "back", href: "/" }, "Menu"),
    h("p", { class: "kicker" }, "Session"),
    h("h1", { class: "session-id" }, sessionId),
    status,
  );

  if (shareToken && stopToken) {
    const links = buildLinks(origin, sessionId, shareToken, stopToken);
    const note = reachNote(origin);
    root.append(
      linkBlock("Share link", note ?? "Send this to the person whose screen you want. They open it in a browser. A JPEG is sent every couple of seconds. No app. Add ?mode=live on the watch link for video.", links.share, true),
      linkBlock("Watch", "Open this on every screen that should see the share. Several devices can watch at once.", links.watch, false),
      linkBlock("Stop", "Ends the stream. The page asks before it stops, so a chat preview can't end it just by fetching the link.", links.stop, false),
    );
    const end = h("button", { class: "button danger", type: "button" }, "End the stream");
    const endNote = h("p", { class: "notice", role: "status" });
    endNote.hidden = true;
    end.addEventListener("click", () => {
      end.disabled = true;
      void stopSession(sessionId, stopToken)
        .then(() => {
          endNote.hidden = false;
          endNote.textContent = "The stream has ended.";
          status.textContent = "Ended";
        })
        .catch((error: Error) => {
          end.disabled = false;
          endNote.hidden = false;
          endNote.textContent = error.message;
        });
    });
    root.append(end, endNote);
  } else {
    root.append(
      h("p", { class: "footnote" }, "This browser doesn't have the share and stop secrets for this session. The watch link still works."),
      linkBlock("Watch", "Anyone with this link sees the screen.", `${location.origin}/v/${sessionId}`, false),
    );
  }

  root.append(h("p", { class: "footnote" }, `Links last ${HOURS} hours, and only in this server's memory. Restarting LiveShare drops them.`));

  const signaling = new Signaling(signalingUrl(), () => ({
    type: "join",
    role: "status",
    sessionId,
    peerId: peerIdFor("status"),
  }));
  const apply = (session: Pick<PublicSession, "stopped" | "stopReason" | "sharerOnline" | "live" | "viewerCount">) => {
    status.textContent = describeStatus(session);
  };
  signaling.onMessage((message) => {
    if (message.type === "joined" || message.type === "sharer-status") {
      apply({
        stopped: message.type === "joined" ? message.stopped : false,
        stopReason: message.type === "joined" ? message.stopReason : null,
        sharerOnline: message.type === "joined" ? message.sharerOnline : message.online,
        live: message.live,
        viewerCount: message.viewerCount,
      });
    }
    if (message.type === "session-stopped") {
      status.textContent = message.reason === "expired" ? "Expired" : "Ended";
    }
    if (message.type === "error" && message.code === "not-found") status.textContent = "This session doesn't exist.";
  });
  signaling.start();

  const controller = new AbortController();
  void fetchSession(sessionId)
    .then((session) => apply(session))
    .catch((error: Error & { code?: string }) => {
      if (controller.signal.aborted) return;
      status.textContent = error.code === "not-found" ? "This session doesn't exist." : "Couldn't read the session.";
    });

  return () => {
    controller.abort();
    signaling.stop();
  };
}

function reachNote(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.hostname.endsWith(".trycloudflare.com")) {
      return "Anywhere. This link works off this Wi-Fi while this computer stays on. They open it in a browser. No app.";
    }
    if (url.protocol === "https:" && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname)) {
      return "Same Wi-Fi. If their browser says the connection is not private, they continue anyway. That trusts this computer. Then it asks which screen to share.";
    }
  } catch {
    return null;
  }
  return null;
}

function describeStatus(session: Pick<PublicSession, "stopped" | "stopReason" | "sharerOnline" | "live" | "viewerCount">): string {
  if (session.stopped) return session.stopReason === "expired" ? "Expired" : "Ended";
  if (session.live) {
    return session.viewerCount === 1 ? "Live · 1 watching" : `Live · ${session.viewerCount} watching`;
  }
  if (session.sharerOnline) return "Sharer is connected, screen not started";
  return "Waiting for the share link to be opened";
}

function linkBlock(title: string, copy: string, href: string, share: boolean): HTMLElement {
  const url = h("p", { class: "url" }, href);
  const button = h("button", { class: "button", type: "button" }, "Copy");
  button.addEventListener("click", () => {
    void copyText(href).then((ok) => {
      if (ok) markCopied(button);
      else button.textContent = "Copy failed";
    });
  });
  const open = h(
    "a",
    {
      class: "text-button",
      href,
      target: "_blank",
      rel: "noopener noreferrer",
    },
    share ? "Open on this device" : "Open",
  );
  return h(
    "section",
    { class: "link-block" },
    h("h2", null, title),
    h("p", null, copy),
    h("div", { class: "link-row" }, url, button),
    open,
  );
}
