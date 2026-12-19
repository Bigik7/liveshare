import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".map": "application/json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

export async function serveStatic(req: IncomingMessage, res: ServerResponse, root: string): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.end("Method not allowed");
    return;
  }
  const url = new URL(req.url ?? "/", "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.includes("\0")) {
    res.statusCode = 400;
    res.end();
    return;
  }
  const rootPath = resolve(root);
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let filePath = resolve(rootPath, relative);
  if (filePath !== rootPath && !filePath.startsWith(rootPath + sep)) {
    res.statusCode = 403;
    res.end();
    return;
  }
  try {
    let info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = resolve(filePath, "index.html");
      info = await stat(filePath);
    }
    if (!info.isFile()) throw new Error("not a file");
    sendFile(req, res, filePath, pathname.startsWith("/assets/"));
  } catch {
    const hasExtension = pathname.split("/").pop()?.includes(".") ?? false;
    if (hasExtension) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    try {
      sendFile(req, res, resolve(rootPath, "index.html"), false);
    } catch {
      res.statusCode = 404;
      res.end("Not found");
    }
  }
}

function sendFile(req: IncomingMessage, res: ServerResponse, filePath: string, immutable: boolean): void {
  const type = TYPES[extname(filePath)] ?? "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-store",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}
