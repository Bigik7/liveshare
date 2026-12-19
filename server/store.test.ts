import assert from "node:assert/strict";
import test from "node:test";
import type { Role, ServerMessage } from "../shared/protocol.ts";
import { SessionStore, type Peer } from "./store.ts";

function fake(id: string, role: Role): Peer & { messages: ServerMessage[] } {
  const messages: ServerMessage[] = [];
  return { id, role, messages, send: (message) => messages.push(message) };
}

function ids(prefix: string): string {
  return `${prefix}23456789`.slice(0, 12);
}

test("share token is required and the latest sharer replaces the previous one", () => {
  const store = new SessionStore();
  const created = store.create(1_000);
  const first = fake(ids("sharerone"), "sharer");
  const second = fake(ids("sharertwo"), "sharer");
  assert.equal(store.connect({ sessionId: created.id, token: created.shareToken, peer: first }).ok, true);
  store.setLive(first.id, true);
  assert.equal(store.status(created.id)?.live, true);

  const denied = store.connect({ sessionId: created.id, token: "a".repeat(22), peer: second });
  assert.equal(denied.ok, false);
  assert.equal(store.status(created.id)?.live, true);

  assert.equal(store.connect({ sessionId: created.id, token: created.shareToken, peer: second }).ok, true);
  assert.equal(first.messages.some((message) => message.type === "replaced"), true);
  assert.equal(store.status(created.id)?.sharerOnline, true);
  assert.equal(store.status(created.id)?.live, false);
});

test("two viewers on the same session each receive only their own offer", () => {
  const store = new SessionStore();
  const created = store.create();
  const sharer = fake(ids("sharermulti"), "sharer");
  const first = fake(ids("viewerone01"), "viewer");
  const second = fake(ids("viewertwo01"), "viewer");
  store.connect({ sessionId: created.id, token: created.shareToken, peer: sharer });
  store.connect({ sessionId: created.id, peer: first });
  store.connect({ sessionId: created.id, peer: second });
  assert.equal(store.status(created.id)?.viewerCount, 2);
  assert.equal(sharer.messages.filter((message) => message.type === "viewer-joined").length, 2);
  store.relay(sharer.id, { to: first.id, generation: 1, description: { type: "offer", sdp: "one" } });
  store.relay(sharer.id, { to: second.id, generation: 1, description: { type: "offer", sdp: "two" } });
  const sdp = (messages: ServerMessage[], value: string) =>
    messages.some((message) => message.type === "signal" && message.description?.sdp === value);
  assert.equal(sdp(first.messages, "one"), true);
  assert.equal(sdp(first.messages, "two"), false);
  assert.equal(sdp(second.messages, "two"), true);
  assert.equal(sdp(second.messages, "one"), false);
});

test("viewers are capped, signaled, and cleared when the sharer leaves", () => {
  const store = new SessionStore({ maxViewers: 1 });
  const created = store.create();
  const sharer = fake(ids("shareralpha"), "sharer");
  const viewer = fake(ids("vieweralpha"), "viewer");
  const extra = fake(ids("viewerbravo"), "viewer");
  store.connect({ sessionId: created.id, token: created.shareToken, peer: sharer });
  store.connect({ sessionId: created.id, peer: viewer });
  const full = store.connect({ sessionId: created.id, peer: extra });
  assert.equal(full.ok, false);
  if (!full.ok) assert.equal(full.code, "full");
  assert.equal(sharer.messages.some((message) => message.type === "viewer-joined"), true);

  store.relay(sharer.id, {
    to: viewer.id,
    generation: 1,
    description: { type: "offer", sdp: "v=0" },
  });
  assert.equal(viewer.messages.some((message) => message.type === "signal"), true);

  const other = store.create();
  const outsider = fake(ids("viewerother"), "viewer");
  store.connect({ sessionId: other.id, peer: outsider });
  store.relay(sharer.id, { to: outsider.id, generation: 1, candidate: { candidate: "a", sdpMid: null, sdpMLineIndex: null } });
  assert.equal(outsider.messages.some((message) => message.type === "signal"), false);

  store.disconnect(sharer.id);
  assert.equal(store.status(created.id)?.sharerOnline, false);
  assert.equal(viewer.messages.some((message) => message.type === "sharer-status" && message.online === false), true);
});

test("stop is idempotent and blocks a new sharer", () => {
  const store = new SessionStore();
  const created = store.create(5_000);
  const sharer = fake(ids("sharerstop1"), "sharer");
  const viewer = fake(ids("viewerstop1"), "viewer");
  store.connect({ sessionId: created.id, token: created.shareToken, peer: sharer });
  store.connect({ sessionId: created.id, peer: viewer });
  assert.equal(store.stop(created.id, "b".repeat(22)).ok, false);
  assert.equal(store.stop(created.id, created.stopToken, 5_000).ok, true);
  assert.equal(store.stop(created.id, created.stopToken, 5_000).ok, true);
  assert.equal(viewer.messages.some((message) => message.type === "session-stopped"), true);
  const again = store.connect({ sessionId: created.id, token: created.shareToken, peer: fake(ids("sharerstop2"), "sharer") });
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.code, "stopped");
  const lateViewer = fake(ids("viewerstop2"), "viewer");
  const joined = store.connect({ sessionId: created.id, peer: lateViewer });
  assert.equal(joined.ok, true);
  assert.equal(store.status(created.id)?.viewerCount, 0);
});

test("sessions expire and are then purged", () => {
  const store = new SessionStore({ ttlMs: 1_000 });
  const created = store.create(1_000);
  const viewer = fake(ids("viewerexpire"), "viewer");
  store.connect({ sessionId: created.id, peer: viewer });
  store.expireDue(1_999);
  assert.equal(store.status(created.id)?.stopped, false);
  store.expireDue(2_000);
  assert.equal(store.status(created.id)?.stopReason, "expired");
  assert.equal(viewer.messages.at(-1)?.type, "session-stopped");
  store.expireDue(2_000 + 60 * 60 * 1000);
  assert.equal(store.status(created.id), null);
});
