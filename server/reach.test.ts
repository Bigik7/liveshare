import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createLiveShare } from "./app.ts";
import { localCertificate } from "./certificate.ts";
import { chooseLanHost, httpsOrigin } from "./origins.ts";
import { cloudflaredAsset, parseTunnelUrl } from "./tunnel.ts";

test("same-Wi-Fi host prefers the address the phone connected to", () => {
  assert.equal(chooseLanHost("::ffff:10.0.0.5", ["192.168.1.20"]), "10.0.0.5");
  assert.equal(chooseLanHost("127.0.0.1", ["192.168.1.20"]), "192.168.1.20");
  assert.equal(chooseLanHost(undefined, []), null);
  assert.equal(httpsOrigin("192.168.1.20", 43124), "https://192.168.1.20:43124");
});

test("public tunnel log line yields the https address", () => {
  assert.equal(
    parseTunnelUrl("INF | https://amber-cloud-1234.trycloudflare.com |\n"),
    "https://amber-cloud-1234.trycloudflare.com",
  );
  assert.equal(parseTunnelUrl("still starting"), null);
  assert.equal(cloudflaredAsset("linux", "x64")?.name, "cloudflared-linux-amd64");
  assert.equal(cloudflaredAsset("darwin", "arm64")?.archive, true);
  assert.equal(cloudflaredAsset("freebsd", "x64"), null);
});

test("the local certificate names the Wi-Fi address", async () => {
  const pem = await localCertificate(["192.0.2.10"]);
  const cert = new X509Certificate(pem.cert);
  assert.match(cert.subjectAltName ?? "", /IP Address:192\.0\.2\.10/);
  assert.match(cert.subjectAltName ?? "", /DNS:localhost/);
});

test("creating a session bakes the chosen reach into the links", async () => {
  const live = createLiveShare({
    links: {
      async originFor(reach) {
        if (reach === "public") return "https://demo.trycloudflare.com";
        return "https://10.1.2.3:43124";
      },
    },
  });
  const server = createServer((req, res) => {
    void live.handleRequest(req, res);
  });
  live.attach(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const lan = await post(base, { reach: "lan" });
    assert.equal(lan.origin, "https://10.1.2.3:43124");
    assert.equal(lan.links.share, `https://10.1.2.3:43124/s/${lan.id}?t=${lan.shareToken}`);
    assert.equal(lan.links.watch, `https://10.1.2.3:43124/v/${lan.id}`);
    assert.equal(lan.links.stop, `https://10.1.2.3:43124/x/${lan.id}?t=${lan.stopToken}`);

    const anywhere = await post(base, { reach: "public" });
    assert.equal(anywhere.links.share.startsWith("https://demo.trycloudflare.com/s/"), true);

    const bad = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reach: "vpn" }),
    });
    assert.equal(bad.status, 400);

    const plain = await fetch(`${base}/api/sessions`, { method: "POST" });
    const created = (await plain.json()) as { id: string; links?: unknown };
    assert.equal(plain.status, 201);
    assert.equal(created.links, undefined);
    assert.equal(typeof created.id, "string");
  } finally {
    live.close();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

async function post(base: string, body: unknown): Promise<{
  id: string;
  shareToken: string;
  stopToken: string;
  origin: string;
  links: { share: string; watch: string; stop: string };
}> {
  const response = await fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 201);
  return response.json() as Promise<{
    id: string;
    shareToken: string;
    stopToken: string;
    origin: string;
    links: { share: string; watch: string; stop: string };
  }>;
}
