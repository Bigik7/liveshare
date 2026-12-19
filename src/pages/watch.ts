import type { WatchSnapshot } from "../lib/viewer.ts";
import { fetchSession } from "../lib/api.ts";
import { h } from "../lib/dom.ts";
import { publisher } from "../lib/publisher.ts";
import { ViewerSession } from "../lib/viewer.ts";

export function renderWatch(root: HTMLElement, sessionId: string): () => void {
  if (new URLSearchParams(location.search).get("mode") !== "live") return renderShots(root, sessionId);
  let mode: "local" | "remote" | null = null;
  let stopRemote: (() => void) | null = null;

  const unsub = publisher.subscribe(() => {
    const local = publisher.hasLiveTracks() && publisher.snapshot().sessionId === sessionId;
    if (local && mode !== "local") {
      stopRemote?.();
      stopRemote = null;
      mode = "local";
      root.replaceChildren();
      renderLocal(root);
      return;
    }
    if (!local && mode !== "remote") {
      mode = "remote";
      root.replaceChildren();
      stopRemote = renderRemote(root, sessionId);
    }
  });

  return () => {
    unsub();
    stopRemote?.();
  };
}

function renderLocal(root: HTMLElement): void {
  const video = document.createElement("video");
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  const stream = publisher.localStream();
  if (stream) video.srcObject = stream;
  root.append(
    h("section", { class: "stage" },
      video,
      h("div", { class: "stage-message note" },
        h("h1", null, "This tab is sharing"),
        h("p", null, "This is the local preview. Open the watch link on another device to see it as a viewer."),
      ),
    ),
  );
  void video.play().catch(() => {});
}

function renderRemote(root: HTMLElement, sessionId: string): () => void {
  const video = document.createElement("video");
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  const title = h("h1", null, "Connecting…");
  const detail = h("p", null, "");
  const message = h("div", { class: "stage-message" }, title, detail);
  const pill = h("span", { class: "pill" }, "Connecting");
  const clock = h("span", { class: "clock" }, "");
  const fps = h("span", { class: "fps" }, "");
  const audio = h("button", { class: "button quiet", type: "button" }, "Unmute");
  audio.hidden = true;
  const full = h("button", { class: "button quiet", type: "button" }, "Full screen");
  const stage = h("section", { class: "stage" }, video, message, h("div", { class: "stage-bar" }, pill, clock, fps, audio, full, h("a", { class: "text-button light", href: "/" }, "Menu")));
  root.append(stage);

  let current: MediaStream | null = null;
  let liveSince: number | null = null;
  let unmuted = false;
  const session = new ViewerSession(sessionId);

  audio.addEventListener("click", () => {
    video.muted = false;
    unmuted = true;
    audio.hidden = true;
    void video.play().catch(() => {});
  });
  full.addEventListener("click", () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen().catch(() => {});
  });

  const unsub = session.subscribe((state) => paint(state));
  const timer = window.setInterval(() => {
    clock.textContent = liveSince === null ? "" : formatClock(Date.now() - liveSince);
  }, 1_000);
  session.start();

  return () => {
    window.clearInterval(timer);
    unsub();
    session.stop();
  };

  function paint(state: WatchSnapshot): void {
    if (state.stream !== current) {
      current = state.stream;
      video.srcObject = state.stream;
      if (state.stream) void video.play().catch(() => {});
    }
    const live = state.mode === "live";
    stage.classList.toggle("is-live", live);
    message.hidden = live;
    title.textContent = heading(state.mode);
    detail.textContent = state.turnHint
      ? `${state.detail} If this keeps failing, the network needs a TURN server.`
      : state.detail;
    pill.textContent = label(state.mode);
    pill.className = `pill pill-${state.mode}`;
    fps.textContent = state.framesPerSecond && live ? `${Math.round(state.framesPerSecond)} fps` : "";
    audio.hidden = !state.audio || unmuted;
    if (live) {
      if (liveSince === null) liveSince = Date.now();
    } else if (state.mode === "waiting" || state.mode === "ended" || state.mode === "missing" || state.mode === "full") {
      liveSince = null;
      clock.textContent = "";
    }
  }
}

function renderShots(root: HTMLElement, sessionId: string): () => void {
  const image = document.createElement("img");
  image.className = "shot";
  image.alt = "Latest capture";
  const title = h("h1", null, "Waiting for a capture");
  const detail = h("p", null, "The other person sends a screenshot every few seconds. Nothing is streamed as video.");
  const message = h("div", { class: "stage-message" }, title, detail);
  const pill = h("span", { class: "pill" }, "Waiting");
  const when = h("span", { class: "clock" }, "");
  const liveLink = h("a", { class: "text-button light", href: `/v/${sessionId}?mode=live` }, "Live video");
  const stage = h("section", { class: "stage" }, image, message, h("div", { class: "stage-bar" }, pill, when, liveLink, h("a", { class: "text-button light", href: "/" }, "Menu")));
  root.append(stage);
  let lastSeq = "";
  let objectUrl: string | null = null;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      const status = await fetchSession(sessionId);
      if (status.stopped) {
        stage.classList.remove("is-live");
        message.hidden = false;
        title.textContent = "This share has ended";
        detail.textContent = "Captures stop when the session ends.";
        pill.textContent = "Ended";
        return;
      }
    } catch {
      stage.classList.remove("is-live");
      message.hidden = false;
      title.textContent = "Session not found";
      detail.textContent = "It may have expired when the server restarted.";
      pill.textContent = "Missing";
      return;
    }
    const response = await fetch(`/api/sessions/${sessionId}/frame?c=${Date.now()}`);
    if (response.status === 404) return;
    if (!response.ok) return;
    const seq = response.headers.get("x-frame-seq") ?? "";
    const capturedAt = Number(response.headers.get("x-captured-at"));
    if (seq === lastSeq) {
      if (Number.isFinite(capturedAt)) when.textContent = age(capturedAt);
      return;
    }
    const blob = await response.blob();
    const next = URL.createObjectURL(blob);
    image.src = next;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = next;
    lastSeq = seq;
    stage.classList.add("is-live");
    message.hidden = true;
    pill.textContent = "Capture";
    if (Number.isFinite(capturedAt)) when.textContent = age(capturedAt);
  };

  void tick();
  const timer = window.setInterval(() => void tick(), 1000);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
}

function age(capturedAt: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - capturedAt) / 1000));
  if (seconds < 2) return "Just now";
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}

function heading(mode: WatchSnapshot["mode"]): string {
  if (mode === "waiting") return "Waiting for the screen";
  if (mode === "reconnecting") return "Reconnecting";
  if (mode === "ended") return "This share has ended";
  if (mode === "missing") return "Session not found";
  if (mode === "full") return "Too many viewers";
  return "Connecting";
}

function label(mode: WatchSnapshot["mode"]): string {
  if (mode === "live") return "Live";
  if (mode === "waiting") return "Waiting";
  if (mode === "reconnecting") return "Reconnecting";
  if (mode === "ended") return "Ended";
  if (mode === "missing") return "Missing";
  if (mode === "full") return "Full";
  return "Connecting";
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}
