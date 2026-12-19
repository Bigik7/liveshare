export interface IceServerConfig {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * Public STUN only. A TURN server is appended by the signaling process when
 * TURN_URL is set, and browsers learn about it from GET /api/config so the
 * credential can change without rebuilding the client.
 */
export const PUBLIC_STUN_URLS = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:stun.cloudflare.com:3478",
];

export function defaultIceServers(): IceServerConfig[] {
  return [{ urls: [...PUBLIC_STUN_URLS] }];
}
