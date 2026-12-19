import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface PublishedService {
  stop: (callback?: () => void) => void;
  on: (event: "error", listener: (error: Error) => void) => void;
}

interface BonjourInstance {
  publish: (opts: {
    name: string;
    type: string;
    port: number;
    protocol: "tcp";
    txt?: Record<string, string>;
    disableIPv6?: boolean;
  }) => PublishedService;
  destroy: () => void;
}

const Bonjour = require("bonjour-service") as new () => BonjourInstance;

/** The phone discovers this. Type `_liveshare._tcp`, no address typed in. */
export function advertise(port: number, httpsPort: number): () => void {
  try {
    const bonjour = new Bonjour();
    const service = bonjour.publish({
      name: "LiveShare",
      type: "liveshare",
      port,
      protocol: "tcp",
      disableIPv6: true,
      txt: { v: "1", https: String(httpsPort) },
    });
    service.on("error", (error) => {
      console.warn(`[liveshare] local discovery failed: ${error.message}`);
    });
    console.info(`[liveshare] discoverable on this Wi-Fi as LiveShare`);
    return () => {
      service.stop();
      bonjour.destroy();
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    console.warn(`[liveshare] local discovery is off: ${message}`);
    return () => {};
  }
}
