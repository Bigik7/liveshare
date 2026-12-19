import { generate } from "selfsigned";

export interface LocalCertificate {
  key: string;
  cert: string;
}

/**
 * A certificate for the LAN addresses of this computer.
 * Browsers will not run screen capture on http://192.168.x.x, so same-Wi-Fi
 * links are https. The certificate is generated here, so the other person's
 * browser asks once before it trusts it. There is no public CA for a private IP.
 */
export async function localCertificate(hosts: readonly string[]): Promise<LocalCertificate> {
  const ips = [...new Set(hosts.filter((host) => host && host !== "0.0.0.0"))];
  if (!ips.includes("127.0.0.1")) ips.push("127.0.0.1");
  const pems = await generate([{ name: "commonName", value: "LiveShare" }], {
    algorithm: "sha256",
    keySize: 2048,
    notAfterDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
      { name: "extKeyUsage", serverAuth: true },
      {
        name: "subjectAltName",
        altNames: [
          { type: 2, value: "localhost" },
          ...ips.map((ip) => ({ type: 7 as const, ip })),
        ],
      },
    ],
  });
  return { key: pems.private, cert: pems.cert };
}
