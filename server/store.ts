import { timingSafeEqual } from "node:crypto";
import { createId } from "../shared/ids.ts";
import { MAX_FRAME_BYTES, MAX_STORED_FRAMES, MAX_VIEWERS, SESSION_TTL_MS } from "../shared/limits.ts";
import type {
  IceCandidate,
  PublicSession,
  Role,
  ServerMessage,
  SessionDescription,
  StopReason,
} from "../shared/protocol.ts";

/**
 * In-memory sessions. Restarting the process drops them.
 *
 * The sharer slot follows the latest join that presents the share token.
 * A second tab with the same link takes over, which is what a refresh or a
 * reconnect needs. Viewers only need the session id.
 */

export interface Peer {
  id: string;
  role: Role;
  send: (message: ServerMessage) => void;
}

interface StoredPeer extends Peer {
  sessionId: string;
}

interface Session {
  id: string;
  shareToken: string;
  stopToken: string;
  createdAt: number;
  expiresAt: number;
  stopped: boolean;
  stopReason: StopReason | null;
  live: boolean;
  sharerId: string | null;
  viewerIds: Set<string>;
  purgeAt: number | null;
}

export type ConnectResult =
  | { ok: true; message: Extract<ServerMessage, { type: "joined" }>; replacedPeerId?: string }
  | { ok: false; code: "not-found" | "bad-token" | "stopped" | "full"; message: string };

const PURGE_AFTER_MS = 60 * 60 * 1000;

export type FrameType = "image/jpeg" | "image/webp" | "image/png";

export interface StoredFrame {
  bytes: Buffer;
  contentType: FrameType;
  capturedAt: number;
  seq: number;
}

function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class SessionStore {
  private readonly sessions = new Map<string, Session>();
  private readonly peers = new Map<string, StoredPeer>();
  private readonly frames = new Map<string, StoredFrame[]>();
  private readonly frameSeq = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxViewers: number;

  constructor(options: { ttlMs?: number; maxViewers?: number } = {}) {
    this.ttlMs = options.ttlMs ?? SESSION_TTL_MS;
    this.maxViewers = options.maxViewers ?? MAX_VIEWERS;
  }

  create(now = Date.now()): { id: string; shareToken: string; stopToken: string } {
    let id = createId(8);
    while (this.sessions.has(id)) id = createId(8);
    const shareToken = createId(22);
    const stopToken = createId(22);
    this.sessions.set(id, {
      id,
      shareToken,
      stopToken,
      createdAt: now,
      expiresAt: now + this.ttlMs,
      stopped: false,
      stopReason: null,
      live: false,
      sharerId: null,
      viewerIds: new Set(),
      purgeAt: null,
    });
    return { id, shareToken, stopToken };
  }

  status(id: string): PublicSession | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    return this.publicStatus(session);
  }

  authorizeSharer(id: string, token: string):
    | { ok: true; stopped: boolean; live: boolean; sharerOnline: boolean }
    | { ok: false; code: "not-found" | "bad-token" } {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, code: "not-found" };
    if (!sameSecret(session.shareToken, token)) return { ok: false, code: "bad-token" };
    return {
      ok: true,
      stopped: session.stopped,
      live: session.live,
      sharerOnline: session.sharerId !== null,
    };
  }

  connect(input: { sessionId: string; token?: string; peer: Peer }): ConnectResult {
    const session = this.sessions.get(input.sessionId);
    if (!session) {
      return {
        ok: false,
        code: "not-found",
        message: "This session doesn't exist. It may have expired when the server restarted.",
      };
    }
    const peer = input.peer;
    if (peer.role === "sharer") {
      if (!input.token || !sameSecret(session.shareToken, input.token)) {
        return { ok: false, code: "bad-token", message: "This share link isn't valid." };
      }
      if (session.stopped) {
        return { ok: false, code: "stopped", message: "This share link has been stopped." };
      }
    }

    const existing = this.peers.get(peer.id);
    if (existing && (existing.sessionId !== session.id || existing.role !== peer.role)) {
      this.disconnect(peer.id);
    }

    const current = this.peers.get(peer.id);
    if (current && current.sessionId === session.id && current.role === peer.role && !session.stopped) {
      current.send = peer.send;
      const message = this.joinedMessage(session, peer);
      current.send(message);
      if (peer.role === "viewer") {
        this.broadcast(session, { type: "viewer-joined", viewerId: peer.id, viewerCount: session.viewerIds.size }, peer.id);
      }
      if (peer.role === "sharer") this.emitStatus(session);
      return { ok: true, message };
    }

    if (session.stopped) {
      const message = this.joinedMessage(session, peer);
      peer.send(message);
      return { ok: true, message };
    }

    if (peer.role === "sharer") {
      let replacedPeerId: string | undefined;
      if (session.sharerId && session.sharerId !== peer.id) {
        replacedPeerId = session.sharerId;
        this.peers.get(session.sharerId)?.send({ type: "replaced" });
        this.peers.delete(session.sharerId);
        session.sharerId = null;
        session.live = false;
      }
      session.sharerId = peer.id;
      this.peers.set(peer.id, { ...peer, sessionId: session.id });
      const message = this.joinedMessage(session, peer);
      peer.send(message);
      this.emitStatus(session);
      return replacedPeerId ? { ok: true, message, replacedPeerId } : { ok: true, message };
    }

    if (peer.role === "viewer") {
      if (!session.viewerIds.has(peer.id) && session.viewerIds.size >= this.maxViewers) {
        return { ok: false, code: "full", message: "Too many viewers are connected to this session." };
      }
      const added = !session.viewerIds.has(peer.id);
      session.viewerIds.add(peer.id);
      this.peers.set(peer.id, { ...peer, sessionId: session.id });
      const message = this.joinedMessage(session, peer);
      peer.send(message);
      if (added) {
        this.broadcast(session, { type: "viewer-joined", viewerId: peer.id, viewerCount: session.viewerIds.size }, peer.id);
      }
      return { ok: true, message };
    }

    this.peers.set(peer.id, { ...peer, sessionId: session.id });
    const message = this.joinedMessage(session, peer);
    peer.send(message);
    return { ok: true, message };
  }

  disconnect(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    const session = this.sessions.get(peer.sessionId);
    if (!session || session.stopped) return;
    if (peer.role === "viewer") {
      session.viewerIds.delete(peerId);
      this.broadcast(session, { type: "viewer-left", viewerId: peerId, viewerCount: session.viewerIds.size });
      return;
    }
    if (peer.role === "sharer" && session.sharerId === peerId) {
      session.sharerId = null;
      session.live = false;
      this.emitStatus(session);
    }
  }

  setLive(peerId: string, live: boolean): void {
    const peer = this.peers.get(peerId);
    if (!peer || peer.role !== "sharer") return;
    const session = this.sessions.get(peer.sessionId);
    if (!session || session.stopped || session.sharerId !== peerId) return;
    session.live = live;
    this.emitStatus(session);
  }

  relay(fromId: string, signal: { to: string; generation: number; description?: SessionDescription; candidate?: IceCandidate }): void {
    const from = this.peers.get(fromId);
    if (!from) return;
    const session = this.sessions.get(from.sessionId);
    if (!session || session.stopped) return;
    const to = this.peers.get(signal.to);
    if (!to || to.sessionId !== session.id) return;
    if (!signal.description && !signal.candidate) return;
    to.send({
      type: "signal",
      from: fromId,
      generation: signal.generation,
      ...(signal.description ? { description: signal.description } : {}),
      ...(signal.candidate ? { candidate: signal.candidate } : {}),
    });
  }

  requestReconnect(fromId: string): void {
    const from = this.peers.get(fromId);
    if (!from || from.role !== "viewer") return;
    const session = this.sessions.get(from.sessionId);
    if (!session || session.stopped || !session.sharerId) return;
    this.peers.get(session.sharerId)?.send({ type: "reconnect-media", viewerId: fromId });
  }

  addFrame(
    id: string,
    token: string,
    bytes: Buffer,
    contentType: FrameType,
    now = Date.now(),
  ): { ok: true; seq: number; capturedAt: number } | { ok: false; code: "not-found" | "bad-token" | "stopped" | "too-large" } {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, code: "not-found" };
    if (!sameSecret(session.shareToken, token)) return { ok: false, code: "bad-token" };
    if (session.stopped) return { ok: false, code: "stopped" };
    if (bytes.length === 0 || bytes.length > MAX_FRAME_BYTES) return { ok: false, code: "too-large" };
    const seq = (this.frameSeq.get(id) ?? 0) + 1;
    this.frameSeq.set(id, seq);
    const list = this.frames.get(id) ?? [];
    list.push({ bytes, contentType, capturedAt: now, seq });
    while (list.length > MAX_STORED_FRAMES) list.shift();
    this.frames.set(id, list);
    return { ok: true, seq, capturedAt: now };
  }

  latestFrame(id: string): StoredFrame | null {
    const session = this.sessions.get(id);
    if (!session || session.stopped) return null;
    const list = this.frames.get(id);
    if (!list || list.length === 0) return null;
    return list[list.length - 1] ?? null;
  }

  stop(id: string, token: string, now = Date.now()): { ok: true } | { ok: false; code: "not-found" | "bad-token" } {
    const session = this.sessions.get(id);
    if (!session) return { ok: false, code: "not-found" };
    if (!sameSecret(session.stopToken, token)) return { ok: false, code: "bad-token" };
    this.end(session, "host", now);
    return { ok: true };
  }

  expireDue(now: number): void {
    for (const session of [...this.sessions.values()]) {
      if (!session.stopped && now >= session.expiresAt) this.end(session, "expired", now);
      if (session.stopped && session.purgeAt !== null && now >= session.purgeAt) {
        for (const [peerId, peer] of this.peers) {
          if (peer.sessionId === session.id) this.peers.delete(peerId);
        }
        this.sessions.delete(session.id);
        this.frames.delete(session.id);
        this.frameSeq.delete(session.id);
      }
    }
  }

  private end(session: Session, reason: StopReason, now: number): void {
    if (session.stopped) return;
    session.stopped = true;
    this.frames.delete(session.id);
    this.frameSeq.delete(session.id);
    session.stopReason = reason;
    session.live = false;
    session.sharerId = null;
    session.viewerIds.clear();
    session.purgeAt = now + PURGE_AFTER_MS;
    const message: ServerMessage = { type: "session-stopped", reason };
    for (const peer of this.peersIn(session.id)) {
      peer.send(message);
      this.peers.delete(peer.id);
    }
  }

  private emitStatus(session: Session): void {
    this.broadcast(session, {
      type: "sharer-status",
      online: session.sharerId !== null,
      live: session.live,
      viewerCount: session.viewerIds.size,
    });
  }

  private broadcast(session: Session, message: ServerMessage, skipId?: string): void {
    for (const peer of this.peersIn(session.id)) {
      if (peer.id === skipId) continue;
      peer.send(message);
    }
  }

  private peersIn(sessionId: string): StoredPeer[] {
    return [...this.peers.values()].filter((peer) => peer.sessionId === sessionId);
  }

  private joinedMessage(session: Session, peer: Peer): Extract<ServerMessage, { type: "joined" }> {
    return {
      type: "joined",
      peerId: peer.id,
      sessionId: session.id,
      role: peer.role,
      stopped: session.stopped,
      stopReason: session.stopReason,
      sharerOnline: session.sharerId !== null,
      live: session.live,
      viewerIds: [...session.viewerIds],
      viewerCount: session.viewerIds.size,
    };
  }

  private publicStatus(session: Session): PublicSession {
    return {
      id: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      stopped: session.stopped,
      stopReason: session.stopReason,
      sharerOnline: session.sharerId !== null,
      live: session.live,
      viewerCount: session.viewerIds.size,
    };
  }
}
