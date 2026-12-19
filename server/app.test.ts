import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type { ServerMessage } from "../shared/protocol.ts";
import { createLiveShare } from "./app.ts";

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

function waitFor(ws: WebSocket, predicate: (message: ServerMessage) => boolean): Promise<ServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timed out waiting for a signaling message"));
    }, 2_000);
    const onMessage = (event: MessageEvent) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.removeEventListener("message", onMessage);
    };
    ws.addEventListener("message", onMessage);
  });
}

async function openSocket(port: number): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await once(ws, "open");
  return ws;
}

test("HTTP and websocket signaling share one session", async () => {
  const live = createLiveShare();
  const server = createServer((req, res) => {
    void live.handleRequest(req, res).then((handled) => {
      if (!handled && !res.headersSent) {
        res.statusCode = 404;
        res.end();
      }
    });
  });
  live.attach(server);
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;
  try {
    const health = await fetch(`${base}/api/health`).then((response) => response.json() as Promise<{ ok: boolean }>);
    assert.equal(health.ok, true);
    const config = await fetch(`${base}/api/config`).then((response) => response.json() as Promise<{ iceServers: { urls: string[] }[] }>);
    assert.ok(Array.isArray(config.iceServers[0]?.urls));

    const created = await fetch(`${base}/api/sessions`, { method: "POST" }).then(
      (response) => response.json() as Promise<{ id: string; shareToken: string; stopToken: string }>,
    );
    const getStop = await fetch(`${base}/api/sessions/${created.id}/stop`);
    assert.equal(getStop.status, 405);
    const listed = await fetch(`${base}/api/sessions/${created.id}`).then((response) => response.json() as Promise<{ stopped: boolean }>);
    assert.equal(listed.stopped, false);

    const viewer = await openSocket(port);
    const viewerJoined = waitFor(viewer, (message) => message.type === "joined");
    viewer.send(JSON.stringify({ type: "join", sessionId: created.id, role: "viewer", peerId: "viewerpeer01" }));
    const viewerHello = await viewerJoined;
    assert.equal(viewerHello.type, "joined");

    const sharer = await openSocket(port);
    const denied = waitFor(sharer, (message) => message.type === "error");
    sharer.send(JSON.stringify({
      type: "join",
      sessionId: created.id,
      role: "sharer",
      peerId: "sharerpeer01",
      token: "c".repeat(22),
    }));
    const deniedMessage = await denied;
    assert.equal(deniedMessage.type, "error");
    if (deniedMessage.type === "error") assert.equal(deniedMessage.code, "bad-token");

    const sharerOk = waitFor(sharer, (message) => message.type === "joined");
    const viewerSawSharer = waitFor(viewer, (message) => message.type === "sharer-status" && message.online);
    sharer.send(JSON.stringify({
      type: "join",
      sessionId: created.id,
      role: "sharer",
      peerId: "sharerpeer01",
      token: created.shareToken,
    }));
    const joined = await sharerOk;
    assert.equal(joined.type, "joined");
    if (joined.type === "joined") assert.deepEqual(joined.viewerIds, ["viewerpeer01"]);
    await viewerSawSharer;

    const viewerSignal = waitFor(viewer, (message) => message.type === "signal");
    sharer.send(JSON.stringify({
      type: "signal",
      to: "viewerpeer01",
      generation: 1,
      description: { type: "offer", sdp: "v=0" },
    }));
    const signal = await viewerSignal;
    assert.equal(signal.type, "signal");

    const ended = waitFor(viewer, (message) => message.type === "session-stopped");
    const stopped = await fetch(`${base}/api/sessions/${created.id}/stop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: created.stopToken }),
    });
    assert.equal(stopped.status, 200);
    assert.equal((await ended).type, "session-stopped");

    const blocked = waitFor(sharer, (message) => message.type === "error" && message.code === "stopped");
    sharer.send(JSON.stringify({
      type: "join",
      sessionId: created.id,
      role: "sharer",
      peerId: "sharerpeer02",
      token: created.shareToken,
    }));
    assert.equal((await blocked).type, "error");
    viewer.close();
    sharer.close();
  } finally {
    live.close();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
