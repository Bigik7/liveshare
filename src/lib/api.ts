import { defaultIceServers, type IceServerConfig } from "../../shared/ice.ts";
import type { PublicSession } from "../../shared/protocol.ts";

export interface CreatedSession {
  id: string;
  shareToken: string;
  stopToken: string;
  reach?: "lan" | "public";
  origin?: string;
  links?: { share: string; watch: string; stop: string };
}

export type ShareAccess =
  | { ok: true; stopped: boolean; live: boolean; sharerOnline: boolean }
  | { ok: false; code: string; message: string };

let iceCache: RTCIceServer[] | null = null;

export function signalingUrl(): string {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${location.host}/ws`;
}

export async function createSession(reach: "lan" | "public"): Promise<CreatedSession> {
  return request<CreatedSession>("/api/sessions", {
    method: "POST",
    body: JSON.stringify({ reach }),
  });
}

export async function fetchConfig(): Promise<{ publicOrigin: string | null }> {
  return request<{ publicOrigin: string | null }>("/api/config");
}

export async function fetchSession(id: string): Promise<PublicSession> {
  return request<PublicSession>(`/api/sessions/${id}`);
}

export async function stopSession(id: string, token: string): Promise<void> {
  await request(`/api/sessions/${id}/stop`, {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export async function checkShareAccess(id: string, token: string): Promise<ShareAccess> {
  try {
    return await request<Extract<ShareAccess, { ok: true }>>(`/api/sessions/${id}/access`, {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  } catch (error) {
    const known = error as Error & { code?: string };
    return {
      ok: false,
      code: known.code ?? "network",
      message: known.message || "Couldn't check this share link.",
    };
  }
}

export async function loadIceServers(): Promise<RTCIceServer[]> {
  if (iceCache) return iceCache;
  try {
    const body = await request<{ iceServers: IceServerConfig[] }>("/api/config");
    iceCache = body.iceServers.map((server) => ({
      urls: server.urls,
      username: server.username || undefined,
      credential: server.credential || undefined,
    }));
    return iceCache;
  } catch (error) {
    console.warn("LiveShare could not load ICE config, using public STUN only.", error);
    return defaultIceServers().map((server) => ({ urls: server.urls }));
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: init?.body
      ? { "content-type": "application/json", ...(init.headers ?? {}) }
      : init?.headers,
  });
  const body = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
  if (!response.ok) {
    const error = new Error(body?.message || `Request failed (${response.status})`) as Error & { code?: string };
    error.code = body?.code;
    throw error;
  }
  return body as T;
}
