import { isPeerId, isSessionId, isToken } from "./ids.ts";

/**
 * LiveShare signaling contract.
 *
 * The browser client and a future native app speak this protocol over one
 * WebSocket at /ws. Media never goes through the server. The sharer creates
 * one RTCPeerConnection per viewer (a mesh) and is the only side that offers,
 * which avoids glare.
 *
 * Secrets travel in messages and URL hashes, not in the request path, so
 * ordinary HTTP logs do not record the share or stop tokens.
 */

export type Role = "sharer" | "viewer" | "status";
export type StopReason = "host" | "expired";

export interface SessionDescription {
  type: "offer" | "answer";
  sdp: string;
}

export interface IceCandidate {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export type ClientMessage =
  | { type: "join"; sessionId: string; role: Role; peerId: string; token?: string }
  | { type: "signal"; to: string; generation: number; description?: SessionDescription; candidate?: IceCandidate }
  | { type: "sharer-status"; live: boolean }
  | { type: "reconnect-media" };

export type ServerMessage =
  | {
      type: "joined";
      peerId: string;
      sessionId: string;
      role: Role;
      stopped: boolean;
      stopReason: StopReason | null;
      sharerOnline: boolean;
      live: boolean;
      viewerIds: string[];
      viewerCount: number;
    }
  | { type: "viewer-joined"; viewerId: string; viewerCount: number }
  | { type: "viewer-left"; viewerId: string; viewerCount: number }
  | { type: "sharer-status"; online: boolean; live: boolean; viewerCount: number }
  | { type: "replaced" }
  | { type: "session-stopped"; reason: StopReason }
  | { type: "signal"; from: string; generation: number; description?: SessionDescription; candidate?: IceCandidate }
  | { type: "reconnect-media"; viewerId: string }
  | { type: "error"; code: string; message: string };

export interface PublicSession {
  id: string;
  createdAt: number;
  expiresAt: number;
  stopped: boolean;
  stopReason: StopReason | null;
  sharerOnline: boolean;
  live: boolean;
  viewerCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRole(value: unknown): Role | null {
  if (value === "sharer" || value === "viewer" || value === "status") return value;
  return null;
}

function parseDescription(value: unknown): SessionDescription | null {
  if (!isRecord(value)) return null;
  if (value.type !== "offer" && value.type !== "answer") return null;
  if (typeof value.sdp !== "string" || value.sdp.length === 0 || value.sdp.length > 100_000) return null;
  return { type: value.type, sdp: value.sdp };
}

function parseCandidate(value: unknown): IceCandidate | null {
  if (!isRecord(value)) return null;
  if (typeof value.candidate !== "string" || value.candidate.length > 4_000) return null;
  const sdpMid = value.sdpMid === undefined ? null : value.sdpMid;
  const sdpMLineIndex = value.sdpMLineIndex === undefined ? null : value.sdpMLineIndex;
  if (!(typeof sdpMid === "string" || sdpMid === null)) return null;
  if (!(typeof sdpMLineIndex === "number" || sdpMLineIndex === null) || (typeof sdpMLineIndex === "number" && !Number.isInteger(sdpMLineIndex))) {
    return null;
  }
  const candidate: IceCandidate = { candidate: value.candidate, sdpMid, sdpMLineIndex };
  if (typeof value.usernameFragment === "string") candidate.usernameFragment = value.usernameFragment;
  return candidate;
}

function parseGeneration(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000) return null;
  return value;
}

export function parseClientMessage(value: unknown): ClientMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  if (value.type === "join") {
    if (typeof value.sessionId !== "string" || !isSessionId(value.sessionId)) return null;
    if (typeof value.peerId !== "string" || !isPeerId(value.peerId)) return null;
    const role = parseRole(value.role);
    if (!role) return null;
    if (value.token !== undefined && (typeof value.token !== "string" || !isToken(value.token))) return null;
    return {
      type: "join",
      sessionId: value.sessionId,
      role,
      peerId: value.peerId,
      ...(typeof value.token === "string" ? { token: value.token } : {}),
    };
  }
  if (value.type === "signal") {
    if (typeof value.to !== "string" || !isPeerId(value.to)) return null;
    const generation = parseGeneration(value.generation);
    if (generation === null) return null;
    const description = value.description === undefined ? undefined : parseDescription(value.description);
    const candidate = value.candidate === undefined ? undefined : parseCandidate(value.candidate);
    if (value.description !== undefined && !description) return null;
    if (value.candidate !== undefined && !candidate) return null;
    if (!description && !candidate) return null;
    return {
      type: "signal",
      to: value.to,
      generation,
      ...(description ? { description } : {}),
      ...(candidate ? { candidate } : {}),
    };
  }
  if (value.type === "sharer-status") {
    if (typeof value.live !== "boolean") return null;
    return { type: "sharer-status", live: value.live };
  }
  if (value.type === "reconnect-media") return { type: "reconnect-media" };
  return null;
}

function parseStopReason(value: unknown): StopReason | null {
  if (value === "host" || value === "expired") return value;
  return null;
}

export function parseServerMessage(value: unknown): ServerMessage | null {
  if (!isRecord(value) || typeof value.type !== "string") return null;
  if (value.type === "joined") {
    if (typeof value.peerId !== "string" || !isPeerId(value.peerId)) return null;
    if (typeof value.sessionId !== "string" || !isSessionId(value.sessionId)) return null;
    const role = parseRole(value.role);
    if (!role) return null;
    if (typeof value.stopped !== "boolean" || typeof value.sharerOnline !== "boolean" || typeof value.live !== "boolean") return null;
    if (value.stopReason !== null && parseStopReason(value.stopReason) === null) return null;
    if (!Array.isArray(value.viewerIds) || value.viewerIds.length > 32 || !value.viewerIds.every((id) => typeof id === "string" && isPeerId(id))) {
      return null;
    }
    if (typeof value.viewerCount !== "number") return null;
    return {
      type: "joined",
      peerId: value.peerId,
      sessionId: value.sessionId,
      role,
      stopped: value.stopped,
      stopReason: parseStopReason(value.stopReason),
      sharerOnline: value.sharerOnline,
      live: value.live,
      viewerIds: value.viewerIds,
      viewerCount: value.viewerCount,
    };
  }
  if (value.type === "viewer-joined" || value.type === "viewer-left") {
    if (typeof value.viewerId !== "string" || !isPeerId(value.viewerId)) return null;
    if (typeof value.viewerCount !== "number") return null;
    return value.type === "viewer-joined"
      ? { type: "viewer-joined", viewerId: value.viewerId, viewerCount: value.viewerCount }
      : { type: "viewer-left", viewerId: value.viewerId, viewerCount: value.viewerCount };
  }
  if (value.type === "sharer-status") {
    if (typeof value.online !== "boolean" || typeof value.live !== "boolean" || typeof value.viewerCount !== "number") return null;
    return { type: "sharer-status", online: value.online, live: value.live, viewerCount: value.viewerCount };
  }
  if (value.type === "replaced") return { type: "replaced" };
  if (value.type === "session-stopped") {
    const reason = parseStopReason(value.reason);
    if (!reason) return null;
    return { type: "session-stopped", reason };
  }
  if (value.type === "signal") {
    if (typeof value.from !== "string" || !isPeerId(value.from)) return null;
    const generation = parseGeneration(value.generation);
    if (generation === null) return null;
    const description = value.description === undefined ? undefined : parseDescription(value.description);
    const candidate = value.candidate === undefined ? undefined : parseCandidate(value.candidate);
    if (value.description !== undefined && !description) return null;
    if (value.candidate !== undefined && !candidate) return null;
    if (!description && !candidate) return null;
    return {
      type: "signal",
      from: value.from,
      generation,
      ...(description ? { description } : {}),
      ...(candidate ? { candidate } : {}),
    };
  }
  if (value.type === "reconnect-media") {
    if (typeof value.viewerId !== "string" || !isPeerId(value.viewerId)) return null;
    return { type: "reconnect-media", viewerId: value.viewerId };
  }
  if (value.type === "error") {
    if (typeof value.code !== "string" || typeof value.message !== "string") return null;
    return { type: "error", code: value.code, message: value.message };
  }
  return null;
}
