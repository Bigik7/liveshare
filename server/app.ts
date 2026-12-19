import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { WebSocketServer } from "ws";
import { MAX_VIEWERS, SESSION_TTL_MS } from "../shared/limits.ts";
import { handleApi } from "./api.ts";
import type { LinkBuilder } from "./origins.ts";
import { attachSignaling } from "./signaling.ts";
import { SessionStore } from "./store.ts";

export interface LiveShare {
  store: SessionStore;
  handleRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  attach(server: Server): WebSocketServer;
  close(): void;
}

export function createLiveShare(options?: { ttlMs?: number; maxViewers?: number; links?: LinkBuilder }): LiveShare {
  const store = new SessionStore({
    ttlMs: options?.ttlMs ?? SESSION_TTL_MS,
    maxViewers: options?.maxViewers ?? MAX_VIEWERS,
  });
  const sockets: WebSocketServer[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;

  return {
    store,
    handleRequest(req, res) {
      return handleApi(req, res, store, options?.links);
    },
    attach(server) {
      const wss = attachSignaling(server, store);
      sockets.push(wss);
      if (!timer) {
        timer = setInterval(() => store.expireDue(Date.now()), 60_000);
        timer.unref?.();
      }
      return wss;
    },
    close() {
      if (timer) clearInterval(timer);
      timer = null;
      for (const wss of sockets) {
        for (const client of wss.clients) client.terminate();
        wss.close();
      }
      sockets.length = 0;
    },
  };
}
