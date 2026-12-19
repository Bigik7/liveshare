import { defaultIceServers, type IceServerConfig } from "../shared/ice.ts";

export function iceServersFromEnv(): IceServerConfig[] {
  const servers = defaultIceServers();
  const turn = process.env.TURN_URL?.trim();
  if (!turn) return servers;
  const urls = turn.split(",").map((part) => part.trim()).filter(Boolean);
  if (urls.length === 0) return servers;
  servers.push({
    urls,
    username: process.env.TURN_USERNAME ?? "",
    credential: process.env.TURN_CREDENTIAL ?? "",
  });
  return servers;
}
