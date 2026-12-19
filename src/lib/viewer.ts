import type { ServerMessage } from "../../shared/protocol.ts";
import { loadIceServers, signalingUrl } from "./api.ts";
import { fromEvent, toInit } from "./candidate.ts";
import { Signaling } from "./signaling.ts";
import { peerIdFor } from "./storage.ts";

export type WatchMode = "connecting" | "waiting" | "live" | "reconnecting" | "ended" | "missing" | "full";

export interface WatchSnapshot {
  mode: WatchMode;
  detail: string;
  stream: MediaStream | null;
  audio: boolean;
  turnHint: boolean;
  framesPerSecond: number | null;
}

/**
 * One peer connection to the sharer. The sharer is the only side that offers.
 * If the connection fails, this asks for a fresh offer instead of trying to
 * renegotiate on its own.
 */
export class ViewerSession {
  private readonly listeners = new Set<(snapshot: WatchSnapshot) => void>();
  private readonly peerId = peerIdFor("viewer");
  private signaling: Signaling | null = null;
  private pc: RTCPeerConnection | null = null;
  private generation = 0;
  private haveRemote = false;
  private readonly queued = new Map<number, RTCIceCandidateInit[]>();
  private mode: WatchMode = "connecting";
  private detail = "Connecting…";
  private stream: MediaStream | null = null;
  private audio = false;
  private turnHint = false;
  private framesPerSecond: number | null = null;
  private seenJoin = false;
  private closed = false;
  private sharerId: string | null = null;
  private lastNudge = 0;
  private statsTimer: number | undefined;
  private stuckTimer: number | undefined;
  private icePromise: Promise<RTCIceServer[]> = Promise.resolve([]);

  constructor(private readonly sessionId: string) {}

  start(): void {
    this.icePromise = loadIceServers();
    const signaling = new Signaling(signalingUrl(), () => ({
      type: "join",
      role: "viewer",
      sessionId: this.sessionId,
      peerId: this.peerId,
    }));
    this.signaling = signaling;
    signaling.onLink((state) => {
      if (this.closed) return;
      if (state === "reconnecting") {
        this.mode = "reconnecting";
        this.detail = "Reconnecting to LiveShare…";
        this.emit();
      }
    });
    signaling.onMessage((message) => {
      if (this.closed) return;
      this.onServer(message);
    });
    signaling.start();
    this.armStuckTimer();
  }

  stop(): void {
    this.closed = true;
    window.clearInterval(this.statsTimer);
    window.clearTimeout(this.stuckTimer);
    this.closePc();
    this.signaling?.stop();
    this.signaling = null;
  }

  subscribe(listener: (snapshot: WatchSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.current());
    return () => this.listeners.delete(listener);
  }

  private onServer(message: ServerMessage): void {
    if (message.type === "joined") {
      if (message.stopped) {
        this.finish("ended", message.stopReason === "expired" ? "This share expired." : "The host ended the stream.");
        return;
      }
      const rejoining = this.seenJoin;
      this.seenJoin = true;
      if (!message.sharerOnline || !message.live) {
        this.clearPicture();
        this.mode = "waiting";
        this.detail = "Waiting for the screen. The share link has to stay open in the other browser.";
        this.emit();
        return;
      }
      const healthy = this.pc && (this.pc.connectionState === "connected" || this.pc.connectionState === "connecting");
      if (!healthy) {
        this.mode = "connecting";
        this.detail = "Connecting to the screen…";
        this.emit();
      }
      if (rejoining) this.nudge();
      return;
    }
    if (message.type === "sharer-status") {
      if (!message.online || !message.live) {
        this.clearPicture();
        this.closePc();
        this.mode = "waiting";
        this.detail = message.online
          ? "The screen stopped. Waiting for it to start again."
          : "The sharer is offline. Waiting for the share link to reconnect.";
        this.emit();
        return;
      }
      if (this.mode !== "live") {
        this.mode = "connecting";
        this.detail = "The screen is starting…";
        this.emit();
      }
      return;
    }
    if (message.type === "session-stopped") {
      this.finish("ended", message.reason === "expired" ? "This share expired." : "The host ended the stream.");
      return;
    }
    if (message.type === "error") {
      if (message.code === "not-found") this.finish("missing", message.message);
      else if (message.code === "full") this.finish("full", message.message);
      return;
    }
    if (message.type === "signal") void this.onSignal(message);
  }

  private async onSignal(message: Extract<ServerMessage, { type: "signal" }>): Promise<void> {
    if (message.generation < this.generation) return;
    if (message.description?.type === "offer") {
      this.sharerId = message.from;
      this.generation = message.generation;
      this.haveRemote = false;
      for (const key of [...this.queued.keys()]) {
        if (key < message.generation) this.queued.delete(key);
      }
      await this.openPc(message.generation);
      const pc = this.pc;
      if (!pc || this.generation !== message.generation) return;
      try {
        await pc.setRemoteDescription(message.description);
        if (this.generation !== message.generation || this.pc !== pc) return;
        this.haveRemote = true;
        const queued = this.queued.get(message.generation) ?? [];
        this.queued.delete(message.generation);
        for (const candidate of queued) await pc.addIceCandidate(candidate);
        const answer = await pc.createAnswer();
        if (this.generation !== message.generation || this.pc !== pc || !answer.sdp) return;
        await pc.setLocalDescription(answer);
        this.signaling?.send({
          type: "signal",
          to: message.from,
          generation: message.generation,
          description: { type: "answer", sdp: answer.sdp },
        });
      } catch (error) {
        console.warn("LiveShare could not answer the sharer.", error);
      }
      return;
    }
    if (message.candidate?.candidate) {
      const init = toInit(message.candidate);
      if (message.generation === this.generation && this.haveRemote && this.pc) {
        try {
          await this.pc.addIceCandidate(init);
        } catch (error) {
          console.warn("LiveShare dropped an ICE candidate.", error);
        }
        return;
      }
      const list = this.queued.get(message.generation) ?? [];
      list.push(init);
      this.queued.set(message.generation, list);
    }
  }

  private async openPc(generation: number): Promise<void> {
    this.closePc();
    const iceServers = await this.icePromise;
    if (this.closed || this.generation !== generation) return;
    const pc = new RTCPeerConnection({
      iceServers,
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });
    this.pc = pc;
    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      this.stream = stream;
      this.audio = stream.getAudioTracks().length > 0;
      this.mode = "live";
      this.detail = "";
      this.turnHint = false;
      this.emit();
      this.pollStats();
      event.track.addEventListener("mute", () => {
        if (this.pc !== pc || this.mode !== "live") return;
        this.mode = "reconnecting";
        this.detail = "The picture paused. If the sharer switched apps, the browser may have frozen the capture.";
        this.emit();
      });
      event.track.addEventListener("unmute", () => {
        if (this.pc !== pc) return;
        this.mode = "live";
        this.detail = "";
        this.emit();
      });
      event.track.addEventListener("ended", () => {
        if (this.pc !== pc) return;
        this.clearPicture();
        this.mode = "waiting";
        this.detail = "The screen stopped.";
        this.emit();
      });
    };
    pc.onicecandidate = (event) => {
      if (this.pc !== pc || !event.candidate || !this.sharerId) return;
      const candidate = fromEvent(event.candidate);
      if (!candidate) return;
      this.signaling?.send({ type: "signal", to: this.sharerId, generation, candidate });
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === "connected") {
        this.turnHint = false;
        if (this.stream) this.mode = "live";
        this.emit();
        return;
      }
      if (pc.connectionState !== "disconnected" && pc.connectionState !== "failed") return;
      this.mode = "reconnecting";
      this.detail = "Reconnecting to the screen.";
      this.emit();
      window.setTimeout(() => {
        if (this.pc !== pc) return;
        if (pc.connectionState === "connected" || pc.connectionState === "closed") return;
        this.nudge();
      }, pc.connectionState === "failed" ? 400 : 3_000);
    };
  }

  private nudge(): void {
    const now = Date.now();
    if (now - this.lastNudge < 4_000) return;
    this.lastNudge = now;
    this.signaling?.send({ type: "reconnect-media" });
  }

  private async pollStats(): Promise<void> {
    window.clearInterval(this.statsTimer);
    this.statsTimer = window.setInterval(() => {
      void this.readStats();
    }, 2_000);
  }

  private async readStats(): Promise<void> {
    if (!this.pc) return;
    try {
      const stats = await this.pc.getStats();
      let frames: number | null = null;
      stats.forEach((report) => {
        if (report.type !== "inbound-rtp") return;
        const sample = report as RTCStats & { kind?: string; framesPerSecond?: number };
        if (sample.kind === "video" && typeof sample.framesPerSecond === "number") frames = sample.framesPerSecond;
      });
      if (frames !== this.framesPerSecond) {
        this.framesPerSecond = frames;
        this.emit();
      }
    } catch {
      // Stats are a hint, not the session.
    }
  }

  private armStuckTimer(): void {
    this.stuckTimer = window.setTimeout(() => {
      if (this.mode === "connecting" || this.mode === "reconnecting") {
        this.turnHint = true;
        this.emit();
      }
    }, 12_000);
  }

  private finish(mode: WatchMode, detail: string): void {
    this.closed = true;
    this.clearPicture();
    this.closePc();
    this.mode = mode;
    this.detail = detail;
    this.emit();
    this.signaling?.stop();
    this.signaling = null;
  }

  private clearPicture(): void {
    this.stream = null;
    this.audio = false;
    this.framesPerSecond = null;
  }

  private closePc(): void {
    this.pc?.close();
    this.pc = null;
    this.haveRemote = false;
  }

  private current(): WatchSnapshot {
    return {
      mode: this.mode,
      detail: this.detail,
      stream: this.stream,
      audio: this.audio,
      turnHint: this.turnHint,
      framesPerSecond: this.framesPerSecond,
    };
  }

  private emit(): void {
    const snapshot = this.current();
    for (const listener of this.listeners) listener(snapshot);
  }
}
