import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { parseClientMessage, type ClientMessage, type ServerMessage } from "../shared/protocol.ts";
import type { SessionStore } from "./store.ts";

type LiveSocket = WebSocket & { isAlive?: boolean; peerId?: string };

/**
 * WebSocket transport for the session store. One path, /ws, so it can share
 * the HTTP port with Vite's dev server without taking over HMR upgrades.
 */
export function attachSignaling(server: Server, store: SessionStore): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const sockets = new Map<string, LiveSocket>();

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const socket = client as LiveSocket;
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 20_000);
  heartbeat.unref?.();

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") return;
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", (ws) => {
    const socket = ws as LiveSocket;
    socket.isAlive = true;
    socket.on("pong", () => {
      socket.isAlive = true;
    });
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, "binary");
        return;
      }
      const text = typeof data === "string" ? data : data.toString();
      if (text.length > 100_000) {
        socket.close(1009, "too large");
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        send(socket, { type: "error", code: "bad-message", message: "That message wasn't valid JSON." });
        return;
      }
      const message = parseClientMessage(parsed);
      if (!message) {
        send(socket, { type: "error", code: "bad-message", message: "That message didn't match the LiveShare protocol." });
        return;
      }
      handleMessage(socket, message);
    });
    socket.on("close", () => {
      if (!socket.peerId) return;
      if (sockets.get(socket.peerId) !== socket) return;
      sockets.delete(socket.peerId);
      store.disconnect(socket.peerId);
    });
  });

  function handleMessage(socket: LiveSocket, message: ClientMessage): void {
    if (message.type === "join") {
      const result = store.connect({
        sessionId: message.sessionId,
        token: message.token,
        peer: {
          id: message.peerId,
          role: message.role,
          send: (outgoing) => send(socket, outgoing),
        },
      });
      if (!result.ok) {
        send(socket, { type: "error", code: result.code, message: result.message });
        return;
      }
      if (result.replacedPeerId && result.replacedPeerId !== message.peerId) {
        const previousSharer = sockets.get(result.replacedPeerId);
        sockets.delete(result.replacedPeerId);
        previousSharer?.close(4000, "replaced");
      }
      const previous = sockets.get(message.peerId);
      if (previous && previous !== socket) previous.close(4000, "replaced");
      sockets.set(message.peerId, socket);
      socket.peerId = message.peerId;
      return;
    }
    if (!socket.peerId) {
      send(socket, { type: "error", code: "not-joined", message: "Join a session before sending that." });
      return;
    }
    if (message.type === "signal") {
      store.relay(socket.peerId, message);
      return;
    }
    if (message.type === "sharer-status") {
      store.setLive(socket.peerId, message.live);
      return;
    }
    store.requestReconnect(socket.peerId);
  }

  return wss;
}

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}
