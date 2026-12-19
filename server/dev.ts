import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { DEFAULT_HTTPS_PORT, DEFAULT_PORT } from "../shared/limits.ts";
import { advertise } from "./advertise.ts";
import { createLiveShare } from "./app.ts";
import { localCertificate } from "./certificate.ts";
import { loadEnvFile } from "./env.ts";
import { lanIpv4, lanUrls } from "./lan.ts";
import { Origins } from "./origins.ts";
import { PublicTunnel } from "./tunnel.ts";

loadEnvFile();

const port = Number(process.env.PORT) || DEFAULT_PORT;
const httpsPort = Number(process.env.HTTPS_PORT) || DEFAULT_HTTPS_PORT;
const tunnel = new PublicTunnel(port);
let httpsUp = false;
const live = createLiveShare({ links: new Origins(httpsPort, tunnel, () => httpsUp) });
const server = createServer();
const vite: ViteDevServer = await createViteServer({
  appType: "spa",
  server: {
    middlewareMode: true,
    allowedHosts: true,
    hmr: { server, overlay: false },
  },
});

const handle: (req: IncomingMessage, res: ServerResponse) => void = (req, res) => {
  void (async () => {
    try {
      if (await live.handleRequest(req, res)) return;
      vite.middlewares(req, res, () => {
        if (!res.headersSent) {
          res.statusCode = 404;
          res.end("Not found");
        }
      });
    } catch (error) {
      console.error(error);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("error");
      }
    }
  })();
};

server.on("request", handle);

live.attach(server);
const httpsServer = createHttpsServer(await localCertificate(lanIpv4()), handle);
live.attach(httpsServer);

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use.`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(port, "0.0.0.0", () => {
  console.log(`LiveShare ready at http://127.0.0.1:${port}`);
  for (const url of lanUrls(port)) console.log(`On your LAN: ${url}`);
  console.log("The phone finds this server on the Wi-Fi by itself.");
});

httpsServer.on("error", (error: NodeJS.ErrnoException) => {
  httpsUp = false;
  if (error.code === "EADDRINUSE") console.error(`The same-Wi-Fi https port ${httpsPort} is already in use. Anywhere links still work.`);
  else console.error(error);
});
httpsServer.listen(httpsPort, "0.0.0.0", () => {
  httpsUp = true;
  for (const host of lanIpv4()) console.log(`Same Wi-Fi links: https://${host}:${httpsPort}`);
});

const stopAdvertise = advertise(port, httpsPort);
void tunnel.ensure().then((origin) => {
  console.log(`Anywhere: ${origin}`);
  console.log("Paste that address once in the phone app. After that, Anywhere works off this Wi-Fi.");
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "tunnel failed";
  console.error(`[liveshare] public address: ${message}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopAdvertise();
    tunnel.stop();
    live.close();
    void vite.close();
    httpsServer.close();
    server.close(() => process.exit(0));
  });
}
