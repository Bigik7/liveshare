import { classifyCaptureFailure } from "../../shared/capture-errors.ts";
import { DEFAULT_SNAPSHOT_MS, SNAPSHOT_INTERVALS_MS } from "../../shared/limits.ts";
import { captureOnNextGesture, startCaptureAttempt, stopStream } from "./capture.ts";

export const SNAPSHOT_CHOICES = SNAPSHOT_INTERVALS_MS;

export type SnapshotPhase = "idle" | "needs-gesture" | "requesting" | "live" | "blocked" | "ended";

export interface SnapshotState {
  phase: SnapshotPhase;
  sessionId: string | null;
  intervalMs: number;
  detail: string;
  seq: number;
}

/**
 * Default share path. The browser still has to show its screen picker once.
 * After that, a JPEG is posted every few seconds. No WebRTC, so the watch
 * link works from any network that can reach the server.
 */
class Snapshots {
  private readonly listeners = new Set<(state: SnapshotState) => void>();
  private phase: SnapshotPhase = "idle";
  private sessionId: string | null = null;
  private token: string | null = null;
  private intervalMs: number = DEFAULT_SNAPSHOT_MS;
  private detail = "";
  private seq = 0;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private posting = false;
  private gestureCancel: (() => void) | null = null;
  private generation = 0;

  state(): SnapshotState {
    return {
      phase: this.phase,
      sessionId: this.sessionId,
      intervalMs: this.intervalMs,
      detail: this.detail,
      seq: this.seq,
    };
  }

  subscribe(listener: (state: SnapshotState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state());
    return () => this.listeners.delete(listener);
  }

  isLive(): boolean {
    return this.phase === "live" && this.stream !== null;
  }

  start(sessionId: string, token: string): void {
    if (this.sessionId === sessionId && (this.phase === "live" || this.phase === "requesting" || this.phase === "needs-gesture")) return;
    this.stopTracks();
    this.generation += 1;
    const generation = this.generation;
    this.sessionId = sessionId;
    this.token = token;
    this.seq = 0;
    this.detail = "";
    this.phase = "requesting";
    this.emit();
    const started = performance.now();
    const attempt = startCaptureAttempt();
    void attempt.then(
      (stream) => {
        if (generation !== this.generation) {
          stopStream(stream);
          return;
        }
        this.attach(stream);
      },
      (error: unknown) => {
        if (generation !== this.generation) return;
        const failure = classifyCaptureFailure(error, performance.now() - started);
        if (failure === "activation") {
          this.phase = "needs-gesture";
          this.detail = "Tap once so the browser can ask which screen to capture.";
          this.emit();
          const next = captureOnNextGesture();
          this.gestureCancel = next.cancel;
          void next.promise.then(
            (stream) => {
              this.gestureCancel = null;
              if (generation !== this.generation) {
                stopStream(stream);
                return;
              }
              this.attach(stream);
            },
            () => {
              this.gestureCancel = null;
              if (generation !== this.generation) return;
              this.phase = "blocked";
              this.detail = "The browser did not share a screen.";
              this.emit();
            },
          );
          return;
        }
        this.phase = failure === "dismissed" ? "blocked" : "ended";
        this.detail = failure === "insecure"
          ? "Screen capture needs the https link, not a plain http address."
          : "The browser did not share a screen.";
        this.emit();
      },
    );
  }

  setIntervalMs(intervalMs: number): void {
    if (!SNAPSHOT_INTERVALS_MS.includes(intervalMs as (typeof SNAPSHOT_INTERVALS_MS)[number])) return;
    this.intervalMs = intervalMs;
    if (this.phase === "live") this.arm();
    this.emit();
  }

  stop(): void {
    this.generation += 1;
    this.stopTracks();
    this.phase = "ended";
    this.detail = "Captures stopped.";
    this.emit();
  }

  private attach(stream: MediaStream): void {
    this.stream = stream;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    this.video = video;
    this.canvas = document.createElement("canvas");
    const track = stream.getVideoTracks()[0];
    track?.addEventListener("ended", () => {
      if (this.stream !== stream) return;
      this.generation += 1;
      this.stopTracks();
      this.phase = "ended";
      this.detail = "The browser stopped the capture.";
      this.emit();
    });
    void video.play().then(() => {
      if (this.stream !== stream) return;
      this.phase = "live";
      this.detail = "A capture is sent on this interval. Closing this tab stops it.";
      this.arm();
      this.emit();
      void this.postFrame();
    }).catch(() => {
      this.phase = "blocked";
      this.detail = "The capture could not start.";
      this.emit();
    });
  }

  private arm(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      void this.postFrame();
    }, this.intervalMs);
  }

  private async postFrame(): Promise<void> {
    if (this.posting || this.phase !== "live") return;
    const video = this.video;
    const canvas = this.canvas;
    const sessionId = this.sessionId;
    const token = this.token;
    if (!video || !canvas || !sessionId || !token || video.videoWidth === 0) return;
    this.posting = true;
    try {
      const scale = Math.min(1, 1280 / video.videoWidth);
      canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) return;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.7));
      if (!blob || this.sessionId !== sessionId) return;
      const response = await fetch(`/api/sessions/${sessionId}/frames?t=${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "image/jpeg" },
        body: blob,
      });
      if (response.status === 409 || response.status === 404) {
        this.generation += 1;
        this.stopTracks();
        this.phase = "ended";
        this.detail = "This session has ended.";
        this.emit();
        return;
      }
      if (!response.ok) {
        this.detail = "The last capture did not upload. The next one will try again.";
        this.emit();
        return;
      }
      const body = await response.json() as { seq?: number };
      this.seq = body.seq ?? this.seq;
      this.detail = "A capture is sent on this interval. Closing this tab stops it.";
      this.emit();
    } catch {
      if (this.phase === "live") {
        this.detail = "The last capture did not upload. The next one will try again.";
        this.emit();
      }
    } finally {
      this.posting = false;
    }
  }

  private stopTracks(): void {
    this.gestureCancel?.();
    this.gestureCancel = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    stopStream(this.stream);
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
  }

  private emit(): void {
    const state = this.state();
    for (const listener of this.listeners) listener(state);
  }
}

export const snapshots = new Snapshots();
