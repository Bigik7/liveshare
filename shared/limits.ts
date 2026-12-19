export const DEFAULT_PORT = 43123;
/** HTTPS port for same-Wi-Fi share links. Browsers refuse screen capture on an http:// LAN address. */
export const DEFAULT_HTTPS_PORT = 43124;
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const MAX_VIEWERS = 16;
export const PROTOCOL_VERSION = 1;
/** Snapshot mode keeps this many JPEGs per session, newest last. */
export const MAX_STORED_FRAMES = 3;
export const MAX_FRAME_BYTES = 1_500_000;
export const SNAPSHOT_INTERVALS_MS = [1000, 2000, 5000, 10000] as const;
export const DEFAULT_SNAPSHOT_MS = 2000;
