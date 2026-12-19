import type { IncomingMessage, ServerResponse } from "node:http";
import { isSessionId, isToken } from "../shared/ids.ts";
import { DEFAULT_SNAPSHOT_MS, MAX_FRAME_BYTES, MAX_VIEWERS, PROTOCOL_VERSION, SESSION_TTL_MS, SNAPSHOT_INTERVALS_MS } from "../shared/limits.ts";
import { iceServersFromEnv } from "./ice.ts";
import { sessionLinks, type LinkBuilder, type Reach } from "./origins.ts";
import type { FrameType, SessionStore } from "./store.ts";

export async function handleApi(req: IncomingMessage, res: ServerResponse, store: SessionStore, links?: LinkBuilder): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    return false;
  }
  if (!url.pathname.startsWith("/api/")) return false;
  try {
    await route(url, req, res, store, links);
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { code: "server", message: "Something went wrong." });
  }
  return true;
}

async function route(url: URL, req: IncomingMessage, res: ServerResponse, store: SessionStore, links?: LinkBuilder): Promise<void> {
  if (url.pathname === "/api/health") {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    sendJson(res, 200, { ok: true, protocol: PROTOCOL_VERSION });
    return;
  }
  if (url.pathname === "/api/config") {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    sendJson(res, 200, {
      iceServers: iceServersFromEnv(),
      sessionTtlMs: SESSION_TTL_MS,
      maxViewers: MAX_VIEWERS,
      publicOrigin: links?.publicOrigin?.() ?? null,
      snapshotIntervals: SNAPSHOT_INTERVALS_MS,
      defaultSnapshotMs: DEFAULT_SNAPSHOT_MS,
    });
    return;
  }
  if (url.pathname === "/api/sessions") {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const body = await readBody(req, res);
    if (body === undefined) return;
    const reach = reachFrom(body);
    if (reach === "bad") {
      sendJson(res, 400, { code: "bad-message", message: "Choose Same Wi-Fi or Anywhere." });
      return;
    }
    let origin: string | undefined;
    if (reach) {
      if (!links) {
        sendJson(res, 503, { code: "unreachable", message: "This server can't build that link yet." });
        return;
      }
      try {
        origin = await links.originFor(reach, req.socket.localAddress ?? undefined);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Couldn't build that link.";
        sendJson(res, 503, { code: "unreachable", message });
        return;
      }
    }
    const created = store.create();
    console.info(`[liveshare] created ${created.id}${reach ? ` ${reach}` : ""}`);
    if (!origin || !reach) {
      sendJson(res, 201, created);
      return;
    }
    const built = sessionLinks(origin, created.id, created.shareToken, created.stopToken);
    sendJson(res, 201, {
      ...created,
      reach,
      origin,
      links: { share: built.share, watch: built.watch, stop: built.stop },
    });
    return;
  }

  const framesMatch = url.pathname.match(/^\/api\/sessions\/([a-z0-9]+)\/frames$/);
  const frameMatch = url.pathname.match(/^\/api\/sessions\/([a-z0-9]+)\/frame$/);
  if (framesMatch?.[1] && isSessionId(framesMatch[1])) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    await postFrame(framesMatch[1], url, req, res, store);
    return;
  }
  if (frameMatch?.[1] && isSessionId(frameMatch[1])) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const latest = store.latestFrame(frameMatch[1]);
    if (!latest) {
      sendJson(res, 404, { code: "no-frame", message: "No capture yet." });
      return;
    }
    sendBytes(res, 200, latest.bytes, latest.contentType, {
      "x-captured-at": String(latest.capturedAt),
      "x-frame-seq": String(latest.seq),
    });
    return;
  }

  const sessionMatch = url.pathname.match(/^\/api\/sessions\/([a-z0-9]+)$/);
  const stopMatch = url.pathname.match(/^\/api\/sessions\/([a-z0-9]+)\/stop$/);
  const accessMatch = url.pathname.match(/^\/api\/sessions\/([a-z0-9]+)\/access$/);
  const id = sessionMatch?.[1] ?? stopMatch?.[1] ?? accessMatch?.[1];
  if (!id || !isSessionId(id)) {
    sendJson(res, 404, { code: "not-found", message: "Unknown API route." });
    return;
  }

  if (sessionMatch) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const status = store.status(id);
    if (!status) {
      sendJson(res, 404, { code: "not-found", message: "This session doesn't exist. It may have expired when the server restarted." });
      return;
    }
    sendJson(res, 200, status);
    return;
  }

  if (stopMatch) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const body = await readBody(req, res);
    if (body === undefined) return;
    const token = tokenFrom(body);
    if (!token) {
      sendJson(res, 403, { code: "bad-token", message: "This stop link isn't valid." });
      return;
    }
    const result = store.stop(id, token);
    if (!result.ok) {
      const status = result.code === "not-found" ? 404 : 403;
      const message = result.code === "not-found"
        ? "This session doesn't exist. It may have expired when the server restarted."
        : "This stop link isn't valid.";
      sendJson(res, status, { code: result.code, message });
      return;
    }
    console.info(`[liveshare] stopped ${id}`);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method !== "POST") return methodNotAllowed(res, "POST");
  const body = await readBody(req, res);
  if (body === undefined) return;
  const token = tokenFrom(body);
  if (!token) {
    sendJson(res, 403, { code: "bad-token", message: "This share link isn't valid." });
    return;
  }
  const auth = store.authorizeSharer(id, token);
  if (!auth.ok) {
    const status = auth.code === "not-found" ? 404 : 403;
    const message = auth.code === "not-found"
      ? "This session doesn't exist. It may have expired when the server restarted."
      : "This share link isn't valid.";
    sendJson(res, status, { code: auth.code, message });
    return;
  }
  sendJson(res, 200, { ok: true, stopped: auth.stopped, live: auth.live, sharerOnline: auth.sharerOnline });
}

function reachFrom(body: unknown): Reach | "bad" | null {
  if (!body || typeof body !== "object" || !("reach" in body)) return null;
  const reach = (body as { reach?: unknown }).reach;
  if (reach == null || reach === "") return null;
  if (reach === "lan" || reach === "public") return reach;
  return "bad";
}

async function postFrame(id: string, url: URL, req: IncomingMessage, res: ServerResponse, store: SessionStore): Promise<void> {
  const token = url.searchParams.get("t") ?? url.searchParams.get("token") ?? headerToken(req);
  if (!token || !isToken(token)) {
    sendJson(res, 403, { code: "bad-token", message: "This share link isn't valid." });
    return;
  }
  const contentType = frameType(req.headers["content-type"]);
  if (!contentType) {
    sendJson(res, 415, { code: "bad-message", message: "Send a JPEG, WebP, or PNG capture." });
    return;
  }
  let bytes: Buffer;
  try {
    bytes = await readRaw(req, MAX_FRAME_BYTES);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (code === "too-large") {
      sendJson(res, 413, { code: "too-large", message: "That capture is too large." });
      return;
    }
    sendJson(res, 400, { code: "bad-message", message: "The capture did not arrive." });
    return;
  }
  const saved = store.addFrame(id, token, bytes, contentType);
  if (!saved.ok) {
    const status = saved.code === "not-found" ? 404 : saved.code === "stopped" ? 409 : saved.code === "too-large" ? 413 : 403;
    const message = saved.code === "stopped"
      ? "This session has ended."
      : saved.code === "not-found"
        ? "This session doesn't exist. It may have expired when the server restarted."
        : saved.code === "too-large"
          ? "That capture is too large."
          : "This share link isn't valid.";
    sendJson(res, status, { code: saved.code, message });
    return;
  }
  sendJson(res, 201, { ok: true, seq: saved.seq, capturedAt: saved.capturedAt });
}

function frameType(header: string | undefined): FrameType | null {
  const value = header?.split(";")[0]?.trim().toLowerCase();
  if (value === "image/jpeg" || value === "image/webp" || value === "image/png") return value;
  return null;
}

function headerToken(req: IncomingMessage): string | null {
  const value = req.headers["x-liveshare-token"];
  return typeof value === "string" ? value : null;
}

function readRaw(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const fail = (error: Error) => {
      req.destroy();
      reject(error);
    };
    req.on("data", (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) {
        const error = new Error("too large") as Error & { code: string };
        error.code = "too-large";
        fail(error);
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendBytes(res: ServerResponse, status: number, body: Buffer, type: string, extra: Record<string, string>): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    "content-type": type,
    "content-length": body.length,
    "cache-control": "no-store",
    ...extra,
  });
  res.end(body);
}

function tokenFrom(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("token" in body)) return null;
  const token = (body as { token?: unknown }).token;
  if (typeof token !== "string" || !isToken(token)) return null;
  return token;
}

async function readBody(req: IncomingMessage, res: ServerResponse): Promise<unknown | undefined> {
  try {
    return await readJson(req);
  } catch {
    sendJson(res, 400, { code: "bad-message", message: "Expected a JSON body." });
    return undefined;
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 16_384) throw new Error("body too large");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function methodNotAllowed(res: ServerResponse, allow: string): void {
  if (!res.headersSent) res.setHeader("allow", allow);
  sendJson(res, 405, { code: "method", message: "Method not allowed." });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}
