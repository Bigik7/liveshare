import { describeShareHealth, normalizeSurface, type DisplaySurfaceKind } from "../../shared/capture-health.ts";
import { classifyCaptureFailure, type CaptureFailure } from "../../shared/capture-errors.ts";
import type { ServerMessage } from "../../shared/protocol.ts";
import { checkShareAccess, loadIceServers, signalingUrl } from "./api.ts";
import { fromEvent, toInit } from "./candidate.ts";
import { captureOnNextGesture, startCaptureAttempt, stopStream, tuneStream } from "./capture.ts";
import { watchFrames } from "./frame-watch.ts";
import { holdScreenAwake } from "./keep-awake.ts";
import { Signaling, type LinkState } from "./signaling.ts";
import { clearActiveShare, peerIdFor, saveActiveShare } from "./storage.ts";

export type SharePhase =
  | "idle"
  | "needs-gesture"
  | "requesting"
  | "connecting"
  | "live"
  | "reconnecting"
  | "blocked"
  | "ended";

export interface ShareSnapshot {
  phase: SharePhase;
  sessionId: string | null;
  viewerCount: number;
  detail: string;
  retry: boolean;
}

interface Slot {
  pc: RTCPeerConnection;
  generation: number;
  haveRemote: boolean;
  pending: RTCIceCandidateInit[];
}

/**
 * The sharer lives for the lifetime of this document, not of a particular
 * route. The share link calls startFromLink(), which asks the browser for the
 * screen immediately, then the shell paints the menu on top of the same page.
 * Navigating for real, or closing the tab, would destroy the stream.
 */
class Publisher {
  private readonly peerId = peerIdFor("sharer");
  private readonly listeners = new Set<(snapshot: ShareSnapshot) => void>();
  private sessionId: string | null = null;
  private token: string | null = null;
  private stream: MediaStream | null = null;
  private signaling: Signaling | null = null;
  private icePromise: Promise<RTCIceServer[]> = Promise.resolve([]);
  private readonly slots = new Map<string, Slot>();
  private readonly generations = new Map<string, number>();
  private readonly attempts = new Map<string, number>();
  private phase: SharePhase = "idle";
  private detail = "";
  private viewerCount = 0;
  private retryable = false;
  private startToken = 0;
  private gestureCancel: (() => void) | null = null;
  private link: LinkState = "closed";
  private hidden = false;
  private trackMuted = false;
  private framesStalled = false;
  private surface: DisplaySurfaceKind = "unknown";
  private wakeLock: "on" | "off" | "unsupported" = "unsupported";
  private stopPresence: (() => void) | null = null;
  private ignoreTrackEvents = false;

  snapshot(): ShareSnapshot {
    return {
      phase: this.phase,
      sessionId: this.sessionId,
      viewerCount: this.viewerCount,
      detail: this.detail,
      retry: this.retryable || this.framesStalled,
    };
  }

  subscribe(listener: (snapshot: ShareSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  hasLiveTracks(): boolean {
    return this.stream?.getVideoTracks().some((track) => track.readyState === "live") ?? false;
  }

  localStream(): MediaStream | null {
    return this.stream;
  }

  retry(): void {
    if (!this.sessionId || !this.token) return;
    if (!this.retryable && !this.framesStalled) return;
    void this.startFromLink(this.sessionId, this.token, { replace: true });
  }

  cancelArming(): void {
    if (this.phase !== "needs-gesture" && this.phase !== "requesting") return;
    this.startToken += 1;
    this.gestureCancel?.();
    this.gestureCancel = null;
    this.phase = "idle";
    this.detail = "";
    this.retryable = false;
    this.sessionId = null;
    this.token = null;
    this.emit();
  }

  dismissNotice(): void {
    if (this.phase !== "blocked" && this.phase !== "ended") return;
    if (this.hasLiveTracks()) return;
    this.phase = "idle";
    this.detail = "";
    this.retryable = false;
    this.viewerCount = 0;
    this.sessionId = null;
    this.token = null;
    this.emit();
  }

  stopSharing(): void {
    this.startToken += 1;
    this.gestureCancel?.();
    this.gestureCancel = null;
    this.hangup();
    clearActiveShare();
    this.sessionId = null;
    this.token = null;
    this.retryable = false;
    this.viewerCount = 0;
    this.phase = "idle";
    this.detail = "";
    this.emit();
  }

  async startFromLink(sessionId: string, token: string, options?: { replace?: boolean }): Promise<void> {
    if (!options?.replace && this.sessionId === sessionId && this.hasLiveTracks()) {
      this.emit();
      return;
    }
    const startToken = ++this.startToken;
    this.hangup();
    this.gestureCancel?.();
    this.gestureCancel = null;
    this.sessionId = sessionId;
    this.token = token;
    this.retryable = false;
    this.viewerCount = 0;
    this.phase = "requesting";
    this.detail = "The browser is asking which screen to share. Entire screen keeps updating when you switch apps. A new capture always asks again.";
    this.emit();

    const accessPromise = checkShareAccess(sessionId, token);
    const started = performance.now();
    let stream: MediaStream;
    try {
      stream = await startCaptureAttempt();
    } catch (error) {
      if (startToken !== this.startToken) return;
      const kind = classifyCaptureFailure(error, performance.now() - started);
      if (kind !== "activation") {
        this.failCapture(kind);
        return;
      }
      const early = await accessPromise;
      if (startToken !== this.startToken) return;
      if (!early.ok || early.stopped) {
        this.phase = early.ok ? "ended" : "blocked";
        this.retryable = false;
        this.token = early.ok ? this.token : null;
        this.detail = early.ok ? "This share link has been stopped." : early.message;
        this.emit();
        return;
      }
      this.phase = "needs-gesture";
      this.detail = "Tap anywhere once. Opening the link didn't count as a browser gesture, so it needs one tap to show its screen prompt. LiveShare doesn't ask again.";
      this.emit();
      const waited = captureOnNextGesture();
      this.gestureCancel = waited.cancel;
      try {
        stream = await waited.promise;
      } catch (gestureError) {
        if (startToken !== this.startToken) return;
        this.failCapture(classifyCaptureFailure(gestureError, 1_000));
        return;
      }
    }

    if (startToken !== this.startToken) {
      stopStream(stream);
      return;
    }
    this.gestureCancel = null;
    const access = await accessPromise;
    if (startToken !== this.startToken) {
      stopStream(stream);
      return;
    }
    if (!access.ok) {
      stopStream(stream);
      this.phase = "blocked";
      this.retryable = false;
      this.token = null;
      this.detail = access.message;
      this.emit();
      return;
    }
    if (access.stopped) {
      stopStream(stream);
      this.phase = "ended";
      this.retryable = false;
      this.detail = "This share link has been stopped.";
      this.emit();
      return;
    }

    this.stream = stream;
    this.bindTrack(stream, startToken);
    this.startPresence(stream, startToken);
    void tuneStream(stream);
    saveActiveShare(sessionId, token);
    this.phase = "connecting";
    this.detail = "Screen captured. Connecting…";
    this.emit();
    this.openSignaling(startToken);
  }

  private openSignaling(startToken: number): void {
    this.icePromise = loadIceServers();
    const signaling = new Signaling(signalingUrl(), () => ({
      type: "join",
      role: "sharer",
      sessionId: this.sessionId ?? "",
      peerId: this.peerId,
      ...(this.token ? { token: this.token } : {}),
    }));
    this.signaling = signaling;
    signaling.onLink((state) => {
      if (startToken !== this.startToken) return;
      this.link = state;
      if (state === "reconnecting" && this.hasLiveTracks()) {
        this.phase = "reconnecting";
        this.detail = "Reconnecting to LiveShare. The screen stays captured in this tab.";
        this.emit();
      }
    });
    signaling.onMessage((message) => {
      if (startToken !== this.startToken) return;
      this.onServer(message);
    });
    signaling.start();
  }

  private onServer(message: ServerMessage): void {
    if (message.type === "joined") {
      this.viewerCount = message.viewerCount;
      this.phase = this.link === "open" ? "live" : "reconnecting";
      this.refreshLiveDetail();
      this.emit();
      for (const viewerId of message.viewerIds) void this.offerTo(viewerId);
      this.signaling?.send({ type: "sharer-status", live: true });
      return;
    }
    if (message.type === "viewer-joined") {
      this.viewerCount = message.viewerCount;
      void this.offerTo(message.viewerId);
      this.refreshLiveDetail();
      this.emit();
      return;
    }
    if (message.type === "viewer-left") {
      this.viewerCount = message.viewerCount;
      this.closeSlot(message.viewerId);
      this.refreshLiveDetail();
      this.emit();
      return;
    }
    if (message.type === "reconnect-media") {
      this.attempts.set(message.viewerId, 0);
      void this.offerTo(message.viewerId);
      return;
    }
    if (message.type === "signal") {
      void this.onViewerSignal(message);
      return;
    }
    if (message.type === "session-stopped") {
      this.finishEnded(message.reason === "expired" ? "This share expired." : "The host ended the stream.");
      return;
    }
    if (message.type === "replaced") {
      this.finishEnded("Sharing moved to another tab that opened this link.");
      return;
    }
    if (message.type === "error") {
      const fatal = message.code === "bad-token" || message.code === "not-found" || message.code === "stopped";
      if (!fatal) return;
      this.finishEnded(message.message);
    }
  }

  private async offerTo(viewerId: string): Promise<void> {
    if (!this.stream || !this.signaling) return;
    const generation = (this.generations.get(viewerId) ?? 0) + 1;
    this.generations.set(viewerId, generation);
    this.closeSlot(viewerId);
    const iceServers = await this.icePromise;
    if (this.generations.get(viewerId) !== generation || !this.stream || !this.signaling) return;
    const pc = new RTCPeerConnection({
      iceServers,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });
    const slot: Slot = { pc, generation, haveRemote: false, pending: [] };
    this.slots.set(viewerId, slot);
    for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
    pc.onicecandidate = (event) => {
      if (this.slots.get(viewerId) !== slot || !event.candidate) return;
      const candidate = fromEvent(event.candidate);
      if (!candidate) return;
      this.signaling?.send({ type: "signal", to: viewerId, generation, candidate });
    };
    pc.onconnectionstatechange = () => {
      if (this.slots.get(viewerId) !== slot) return;
      this.refreshLiveDetail();
      this.emit();
      const state = pc.connectionState;
      if (state === "connected") {
        this.attempts.set(viewerId, 0);
        return;
      }
      if (state !== "disconnected" && state !== "failed") return;
      // A hidden tab throttles this timer. visibilitychange kicks the same
      // recovery as soon as the page is on screen again.
      window.setTimeout(() => {
        if (this.slots.get(viewerId) !== slot) return;
        if (pc.connectionState === "connected" || pc.connectionState === "closed") return;
        const attempt = (this.attempts.get(viewerId) ?? 0) + 1;
        this.attempts.set(viewerId, attempt);
        if (attempt > 5) {
          this.detail = "A viewer still can't be reached. If both networks are locked down, configure a TURN server. Leave this tab open.";
          this.emit();
          return;
        }
        void this.offerTo(viewerId);
      }, state === "failed" ? 500 : 3_000);
    };
    try {
      const offer = await pc.createOffer();
      if (this.slots.get(viewerId) !== slot) return;
      await pc.setLocalDescription(offer);
      if (this.slots.get(viewerId) !== slot || !offer.sdp) return;
      this.signaling.send({
        type: "signal",
        to: viewerId,
        generation,
        description: { type: "offer", sdp: offer.sdp },
      });
      void preferScreenQuality(pc);
    } catch (error) {
      console.warn("LiveShare could not offer to a viewer.", error);
      if (this.slots.get(viewerId) === slot) this.closeSlot(viewerId);
    }
  }

  private async onViewerSignal(message: Extract<ServerMessage, { type: "signal" }>): Promise<void> {
    const slot = this.slots.get(message.from);
    if (!slot || slot.generation !== message.generation) return;
    try {
      if (message.description?.type === "answer") {
        await slot.pc.setRemoteDescription(message.description);
        if (this.slots.get(message.from) !== slot) return;
        slot.haveRemote = true;
        const pending = slot.pending;
        slot.pending = [];
        for (const candidate of pending) await slot.pc.addIceCandidate(candidate);
      }
      if (message.candidate) {
        if (!message.candidate.candidate) return;
        const init = toInit(message.candidate);
        if (!slot.haveRemote) {
          slot.pending.push(init);
          return;
        }
        await slot.pc.addIceCandidate(init);
      }
    } catch (error) {
      console.warn("LiveShare could not apply a viewer answer.", error);
    }
  }

  private startPresence(stream: MediaStream, startToken: number): void {
    this.stopPresence?.();
    const stopWake = holdScreenAwake((presence) => {
      if (startToken !== this.startToken) return;
      const becameVisible = this.hidden && !presence.hidden;
      this.hidden = presence.hidden;
      this.wakeLock = presence.wakeLock;
      this.refreshLiveDetail();
      this.emit();
      if (becameVisible) this.recoverAfterVisible();
    });
    const stopFrames = watchFrames(stream, (stalled) => {
      if (startToken !== this.startToken) return;
      this.framesStalled = stalled;
      this.refreshLiveDetail();
      this.emit();
    });
    this.stopPresence = () => {
      stopWake();
      stopFrames();
    };
  }

  private recoverAfterVisible(): void {
    for (const [viewerId, slot] of this.slots) {
      const state = slot.pc.connectionState;
      if (state === "failed" || state === "disconnected") {
        this.attempts.set(viewerId, 0);
        void this.offerTo(viewerId);
      }
    }
  }

  private bindTrack(stream: MediaStream, startToken: number): void {
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    this.surface = normalizeSurface(track.getSettings().displaySurface);
    track.addEventListener("mute", () => {
      if (this.ignoreTrackEvents || startToken !== this.startToken || !this.hasLiveTracks()) return;
      this.trackMuted = true;
      this.refreshLiveDetail();
      this.emit();
    });
    track.addEventListener("unmute", () => {
      if (this.ignoreTrackEvents || startToken !== this.startToken) return;
      this.trackMuted = false;
      this.refreshLiveDetail();
      this.emit();
    });
    track.addEventListener("ended", () => {
      if (this.ignoreTrackEvents || this.stream !== stream || startToken !== this.startToken) return;
      if (this.phase === "idle" || this.phase === "ended") return;
      this.startToken += 1;
      this.hangup();
      clearActiveShare();
      this.retryable = true;
      this.viewerCount = 0;
      this.phase = "blocked";
      this.detail = "The browser stopped the capture.";
      this.emit();
    });
  }

  private refreshLiveDetail(): void {
    if (this.phase === "ended" || this.phase === "blocked" || this.phase === "needs-gesture" || this.phase === "requesting") return;
    const connected = [...this.slots.values()].filter((slot) => slot.pc.connectionState === "connected").length;
    let summary = "No one is watching yet.";
    if (this.viewerCount > 0 && this.slots.size === 0) summary = "Connecting viewers…";
    else if (this.slots.size > 0 && connected === this.slots.size) {
      summary = this.slots.size === 1 ? "1 viewer connected." : `${this.slots.size} viewers connected.`;
    } else if (this.slots.size > 0) summary = `${connected} of ${this.slots.size} viewers connected.`;
    this.detail = describeShareHealth({
      hidden: this.hidden,
      muted: this.trackMuted,
      stalled: this.framesStalled,
      surface: this.surface,
      wakeLock: this.wakeLock,
      viewerSummary: summary,
      signaling: this.link,
    });
    if (this.phase === "connecting" || this.phase === "reconnecting") {
      if (this.link === "open" && (this.slots.size === 0 || connected > 0)) this.phase = "live";
    }
  }

  private failCapture(kind: CaptureFailure): void {
    console.warn("LiveShare capture failed", kind);
    this.hangup();
    clearActiveShare();
    this.retryable = kind === "dismissed" || kind === "failed";
    this.phase = "blocked";
    if (kind === "unsupported") {
      this.retryable = false;
      this.detail = "This browser can't share a screen. Use desktop Chrome, Edge, or Firefox, or Chrome on Android.";
    } else if (kind === "insecure") {
      this.retryable = false;
      this.detail = "Screen capture only runs on HTTPS, or on localhost.";
    } else if (kind === "dismissed") {
      this.detail = "The browser's screen prompt was closed. Nothing is being shared.";
    } else if (kind === "activation") {
      this.retryable = true;
      this.detail = "The browser didn't open its screen prompt.";
    } else {
      this.detail = "Screen capture didn't start.";
    }
    this.emit();
  }

  private finishEnded(detail: string): void {
    this.startToken += 1;
    this.gestureCancel?.();
    this.gestureCancel = null;
    this.hangup();
    clearActiveShare();
    this.token = null;
    this.retryable = false;
    this.viewerCount = 0;
    this.phase = "ended";
    this.detail = detail;
    this.emit();
  }

  private closeSlot(viewerId: string): void {
    const slot = this.slots.get(viewerId);
    if (!slot) return;
    slot.pc.onicecandidate = null;
    slot.pc.onconnectionstatechange = null;
    slot.pc.close();
    this.slots.delete(viewerId);
  }

  private hangup(): void {
    this.ignoreTrackEvents = true;
    this.stopPresence?.();
    this.stopPresence = null;
    this.framesStalled = false;
    this.trackMuted = false;
    for (const viewerId of [...this.slots.keys()]) this.closeSlot(viewerId);
    this.attempts.clear();
    stopStream(this.stream);
    this.stream = null;
    this.signaling?.stop();
    this.signaling = null;
    this.link = "closed";
    this.ignoreTrackEvents = false;
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

async function preferScreenQuality(pc: RTCPeerConnection): Promise<void> {
  const sender = pc.getSenders().find((item) => item.track?.kind === "video");
  if (!sender) return;
  const params = sender.getParameters();
  if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
  params.encodings[0].maxBitrate = 1_500_000;
  params.degradationPreference = "maintain-resolution";
  try {
    await sender.setParameters(params);
  } catch {
    // Some browsers reject this until the sender is fully negotiated.
  }
}

export const publisher = new Publisher();
