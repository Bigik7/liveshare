import { networkInterfaces } from "node:os";

/** IPv4 addresses on this machine that another device on the same network can use. */
export function lanIpv4(): string[] {
  const hosts: string[] = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      const family = entry.family as string | number;
      const isIpv4 = family === "IPv4" || family === 4;
      if (isIpv4 && !entry.internal) hosts.push(entry.address);
    }
  }
  return hosts;
}

export function lanUrls(port: number): string[] {
  return lanIpv4().map((host) => `http://${host}:${port}`);
}
