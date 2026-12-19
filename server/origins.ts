import { isIP } from "node:net";
import { buildLinks, type ShareLinks } from "../shared/links.ts";
import { lanIpv4 } from "./lan.ts";
import type { PublicTunnel } from "./tunnel.ts";

export type Reach = "lan" | "public";

export class ReachError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReachError";
  }
}

/** The address the phone actually connected to, when it is a usable IPv4. */
export function chooseLanHost(localAddress: string | undefined, hosts: readonly string[]): string | null {
  const direct = usableIpv4(localAddress);
  if (direct) return direct;
  return hosts.find((host) => isIP(host) === 4) ?? null;
}

export function httpsOrigin(host: string, port: number): string {
  const formatted = isIP(host) === 6 ? `[${host}]` : host;
  return `https://${formatted}:${port}`;
}

export function usableIpv4(address: string | undefined): string | null {
  if (!address) return null;
  const stripped = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
  if (stripped === "127.0.0.1" || stripped === "0.0.0.0") return null;
  if (isIP(stripped) !== 4) return null;
  return stripped;
}

export interface LinkBuilder {
  originFor(reach: Reach, localAddress: string | undefined): Promise<string>;
  publicOrigin?: () => string | null;
}

export function sessionLinks(origin: string, id: string, shareToken: string, stopToken: string): ShareLinks {
  return buildLinks(origin, id, shareToken, stopToken);
}

/**
 * Same-Wi-Fi links use the LAN HTTPS port. Anywhere links use the public tunnel.
 * The phone still talks to the plain HTTP port; only the links handed to the other person change.
 */
export class Origins implements LinkBuilder {
  constructor(
    private readonly httpsPort: number,
    private readonly tunnel: PublicTunnel,
    private readonly httpsReady: () => boolean,
  ) {}

  async originFor(reach: Reach, localAddress: string | undefined): Promise<string> {
    if (reach === "public") return this.tunnel.ensure();
    if (!this.httpsReady()) {
      throw new ReachError("Same Wi-Fi links need the local secure port, and it did not start. Check that port 43124 is free.");
    }
    const host = chooseLanHost(localAddress, lanIpv4());
    if (!host) throw new ReachError("This computer has no Wi-Fi address yet. Connect it, then try Same Wi-Fi again.");
    return httpsOrigin(host, this.httpsPort);
  }

  publicOrigin(): string | null {
    return this.tunnel.current();
  }
}
