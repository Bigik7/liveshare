import "@fontsource/fraunces/500.css";
import "@fontsource/public-sans/400.css";
import "@fontsource/public-sans/600.css";
import "./styles.css";
import { h } from "./lib/dom.ts";
import { publisher, type ShareSnapshot } from "./lib/publisher.ts";
import { SNAPSHOT_CHOICES, snapshots, type SnapshotState } from "./lib/snapshots.ts";
import { currentRoute, navigate, type Route } from "./lib/router.ts";
import { forgetActiveShareKey, takeActiveShareForRestore } from "./lib/storage.ts";
import { renderHost } from "./pages/host.ts";
import { renderMenu } from "./pages/menu.ts";
import { renderStop } from "./pages/stop.ts";
import { renderWatch } from "./pages/watch.ts";

const app = document.querySelector("#app");
if (!app) throw new Error("Missing #app");

const presence = h("div", { class: "presence", id: "presence" });
const detail = h("p", { class: "presence-detail", id: "presence-detail", role: "status" });
const view = h("main", { id: "view" });
const brand = h("a", { class: "brand", href: "/" }, "LiveShare");

app.append(h("header", { class: "top" }, brand, presence), detail, view);
publisher.subscribe(renderChrome);
snapshots.subscribe(renderChrome);

let dispose: (() => void) | null = null;

document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest("a");
  if (!anchor) return;
  if (anchor.target && anchor.target !== "_self") return;
  const href = anchor.getAttribute("href");
  if (!href || href.startsWith("http") || href.startsWith("//")) return;
  const url = new URL(href, location.origin);
  if (url.origin !== location.origin) return;
  event.preventDefault();
  navigate(`${url.pathname}${url.search}${url.hash}`);
});

window.addEventListener("popstate", () => showRoute(currentRoute(), false));
showRoute(currentRoute(), true);

function showRoute(route: Route, initial: boolean): void {
  if (route.name === "share") {
    const already = publisher.snapshot().sessionId === route.sessionId && publisher.hasLiveTracks();
    if (!already) forgetActiveShareKey();
    beginShare(route.sessionId, route.token);
    return;
  }
  if (initial) {
    const saved = takeActiveShareForRestore();
    if (saved && publisher.snapshot().phase === "idle") void publisher.startFromLink(saved.sessionId, saved.token);
  }
  paint(route);
}

function beginShare(sessionId: string, token: string | null): void {
  const liveMode = new URL(location.href).searchParams.get("mode") === "live";
  const already = liveMode
    ? publisher.snapshot().sessionId === sessionId && publisher.hasLiveTracks()
    : snapshots.state().sessionId === sessionId && snapshots.isLive();
  history.replaceState(null, "", "/");
  if (already || !token) {
    paint({ name: "menu" });
    if (!already && !token) showNotice("This share link is missing its secret. Ask the host for the full link.");
    return;
  }
  // getDisplayMedia runs inside the start call before the first await, on this turn.
  if (liveMode) void publisher.startFromLink(sessionId, token);
  else snapshots.start(sessionId, token);
  paint({ name: "menu" });
}

function paint(route: Route): void {
  const phase = publisher.snapshot().phase;
  if (route.name !== "menu" && (phase === "blocked" || phase === "ended")) publisher.dismissNotice();
  dispose?.();
  dispose = null;
  view.replaceChildren();
  document.body.classList.toggle("mode-watch", route.name === "watch");
  setTitle(route);
  if (route.name === "menu") dispose = renderMenu(view);
  else if (route.name === "host") dispose = renderHost(view, route.sessionId, route);
  else if (route.name === "watch") dispose = renderWatch(view, route.sessionId);
  else if (route.name === "stop") dispose = renderStop(view, route.sessionId, route.token);
  else {
    view.append(
      h("h1", null, "This link doesn't go anywhere"),
      h("p", null, "Check the address, or go back to the menu."),
      h("a", { class: "button", href: "/" }, "Menu"),
    );
  }
}

function renderChrome(): void {
  const shots = snapshots.state();
  if (shots.phase !== "idle") {
    renderShots(shots);
    return;
  }
  renderPresence(publisher.snapshot());
}

function renderShots(state: SnapshotState): void {
  document.body.classList.toggle("is-arming", state.phase === "needs-gesture");
  presence.replaceChildren();
  detail.hidden = state.detail.length === 0;
  detail.textContent = state.detail;
  const label = state.phase === "live"
    ? `Capture · ${state.intervalMs / 1000}s`
    : state.phase === "needs-gesture"
      ? "Tap once"
      : state.phase === "requesting"
        ? "Select a screen"
        : state.phase === "blocked"
          ? "Not sharing"
          : "Ended";
  presence.append(h("span", { class: `pill pill-${state.phase === "live" ? "live" : state.phase}` }, h("span", { class: "dot", "aria-hidden": "true" }), label));
  if (state.phase === "live") {
    const row = h("span", { class: "interval-row" });
    for (const choice of SNAPSHOT_CHOICES) {
      const button = h("button", { class: "text-button", type: "button", "aria-pressed": choice === state.intervalMs ? "true" : "false" }, `${choice / 1000}s`);
      button.addEventListener("click", () => snapshots.setIntervalMs(choice));
      row.append(button);
    }
    const stop = h("button", { class: "text-button", type: "button" }, "Stop sharing");
    stop.addEventListener("click", () => snapshots.stop());
    presence.append(row, stop);
    document.title = "● Capture · LiveShare";
  }
  if (state.phase === "needs-gesture" || state.phase === "requesting") {
    const skip = h("button", { class: "text-button", type: "button", "data-cancel-arming": "true" }, "Not now");
    skip.addEventListener("click", () => snapshots.stop());
    presence.append(skip);
  }
}

function renderPresence(snapshot: ShareSnapshot): void {
  document.body.classList.toggle("is-arming", snapshot.phase === "needs-gesture");
  presence.replaceChildren();
  detail.hidden = snapshot.detail.length === 0;
  detail.textContent = snapshot.detail;
  if (snapshot.phase === "idle") {
    setTitle(currentRoute());
    return;
  }

  presence.append(h("span", { class: `pill pill-${snapshot.phase}` }, h("span", { class: "dot", "aria-hidden": "true" }), pillText(snapshot)));
  if (snapshot.phase === "live" || snapshot.phase === "reconnecting" || snapshot.phase === "connecting") {
    const stop = h("button", { class: "text-button", type: "button" }, "Stop sharing");
    stop.addEventListener("click", () => publisher.stopSharing());
    presence.append(stop);
  }
  if (snapshot.phase === "needs-gesture" || snapshot.phase === "requesting") {
    const skip = h("button", { class: "text-button", type: "button", "data-cancel-arming": "true" }, "Not now");
    skip.addEventListener("click", () => publisher.cancelArming());
    presence.append(skip);
  }
  if (snapshot.retry) {
    const retryLabel = snapshot.phase === "live" || snapshot.phase === "reconnecting"
      ? "Share again"
      : "Try the browser prompt again";
    const retry = h("button", { class: "text-button", type: "button" }, retryLabel);
    retry.addEventListener("click", () => publisher.retry());
    presence.append(retry);
  }
  if (snapshot.phase === "live" || snapshot.phase === "reconnecting" || snapshot.phase === "connecting") {
    document.title = "● Live · LiveShare";
  }
}

function pillText(snapshot: ShareSnapshot): string {
  if (snapshot.phase === "needs-gesture") return "Tap once";
  if (snapshot.phase === "requesting") return "Select a screen";
  if (snapshot.phase === "connecting") return "Connecting";
  if (snapshot.phase === "live") return snapshot.viewerCount > 0 ? `Live · ${snapshot.viewerCount}` : "Live";
  if (snapshot.phase === "reconnecting") return "Reconnecting";
  if (snapshot.phase === "blocked") return "Not sharing";
  return "Ended";
}

function setTitle(route: Route): void {
  const phase = publisher.snapshot().phase;
  if (phase === "live" || phase === "reconnecting" || phase === "connecting") {
    document.title = "● Live · LiveShare";
    return;
  }
  if (route.name === "watch") document.title = "Watch · LiveShare";
  else if (route.name === "host") document.title = "Session · LiveShare";
  else if (route.name === "stop") document.title = "Stop · LiveShare";
  else document.title = "LiveShare";
}

function showNotice(text: string): void {
  detail.hidden = false;
  detail.textContent = text;
}
