import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createLiveShare } from "./app.ts";

test("a capture replaces older ones and a stop deletes them", async () => {
  const live = createLiveShare();
  const server = createServer((req, res) => {
    void live.handleRequest(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const created = await fetch(`${base}/api/sessions`, { method: "POST" }).then(
      (response) => response.json() as Promise<{ id: string; shareToken: string; stopToken: string }>,
    );
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    for (let index = 0; index < 4; index += 1) {
      const saved = await fetch(`${base}/api/sessions/${created.id}/frames?t=${created.shareToken}`, {
        method: "POST",
        headers: { "content-type": "image/jpeg" },
        body: jpeg,
      });
      assert.equal(saved.status, 201);
    }
    const frame = await fetch(`${base}/api/sessions/${created.id}/frame`);
    assert.equal(frame.status, 200);
    assert.equal(frame.headers.get("content-type"), "image/jpeg");
    assert.equal(frame.headers.get("x-frame-seq"), "4");
    assert.deepEqual(Buffer.from(await frame.arrayBuffer()), jpeg);

    const stopped = await fetch(`${base}/api/sessions/${created.id}/stop`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: created.stopToken }),
    });
    assert.equal(stopped.status, 200);
    const gone = await fetch(`${base}/api/sessions/${created.id}/frame`);
    assert.equal(gone.status, 404);
    const rejected = await fetch(`${base}/api/sessions/${created.id}/frames?t=${created.shareToken}`, {
      method: "POST",
      headers: { "content-type": "image/jpeg" },
      body: jpeg,
    });
    assert.equal(rejected.status, 409);
  } finally {
    live.close();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
