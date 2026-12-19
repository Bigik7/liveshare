import assert from "node:assert/strict";
import test from "node:test";
import { parseClientMessage } from "./protocol.ts";

const sessionId = "abcd2345";
const peerId = "viewerpeer01";

test("parseClientMessage accepts a sharer join and a signal", () => {
  assert.deepEqual(
    parseClientMessage({ type: "join", sessionId, role: "sharer", peerId, token: "c".repeat(22) }),
    { type: "join", sessionId, role: "sharer", peerId, token: "c".repeat(22) },
  );
  const signal = parseClientMessage({
    type: "signal",
    to: peerId,
    generation: 2,
    description: { type: "offer", sdp: "v=0" },
  });
  assert.equal(signal?.type, "signal");
});

test("parseClientMessage rejects malformed messages", () => {
  assert.equal(parseClientMessage(null), null);
  assert.equal(parseClientMessage({ type: "join", sessionId: "bad", role: "sharer", peerId }), null);
  assert.equal(parseClientMessage({ type: "join", sessionId, role: "sharer", peerId, token: "short" }), null);
  assert.equal(parseClientMessage({ type: "signal", to: peerId, generation: 1 }), null);
  assert.equal(parseClientMessage({ type: "sharer-status", live: "yes" }), null);
  assert.deepEqual(parseClientMessage({ type: "reconnect-media" }), { type: "reconnect-media" });
});
