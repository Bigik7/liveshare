import { execFile, spawn, type ChildProcess } from "node:child_process";
import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const RELEASE = "https://github.com/cloudflare/cloudflared/releases/latest/download";
const URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

export interface CloudflaredAsset {
  name: string;
  archive: boolean;
}

/** Official cloudflared build for this OS. Quick tunnels need no account. */
export function cloudflaredAsset(platform = process.platform, arch = process.arch): CloudflaredAsset | null {
  if (platform === "linux" && arch === "x64") return { name: "cloudflared-linux-amd64", archive: false };
  if (platform === "linux" && arch === "arm64") return { name: "cloudflared-linux-arm64", archive: false };
  if (platform === "darwin" && arch === "x64") return { name: "cloudflared-darwin-amd64.tgz", archive: true };
  if (platform === "darwin" && arch === "arm64") return { name: "cloudflared-darwin-arm64.tgz", archive: true };
  if (platform === "win32" && (arch === "x64" || arch === "arm64")) return { name: "cloudflared-windows-amd64.exe", archive: false };
  return null;
}

export function parseTunnelUrl(text: string): string | null {
  return text.match(URL_PATTERN)?.[0] ?? null;
}

/**
 * One Cloudflare quick tunnel for the life of the server.
 * The address changes every time the tunnel starts. No login, no config file.
 */
export class PublicTunnel {
  private origin: string | null = null;
  private child: ChildProcess | null = null;
  private pending: Promise<string> | null = null;

  constructor(private readonly port: number) {}

  /** The public address, once the tunnel has printed it. Null while it is still starting. */
  current(): string | null {
    return this.origin;
  }

  ensure(): Promise<string> {
    if (this.origin && this.child && this.child.exitCode === null && !this.child.killed) return Promise.resolve(this.origin);
    if (!this.pending) {
      this.pending = this.start().finally(() => {
        this.pending = null;
      });
    }
    return this.pending;
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.origin = null;
    if (!child) return;
    try {
      child.kill();
    } catch {
      // The process had already exited.
    }
  }

  private async start(): Promise<string> {
    this.stop();
    const binary = await cloudflaredBinary();
    const child = spawn(binary, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${this.port}`], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    const origin = await new Promise<string>((resolve, reject) => {
      let log = "";
      let settled = false;
      const finish = (run: () => void) => {
        if (settled) return;
        settled = true;
        run();
      };
      const remember = (chunk: Buffer | string) => {
        log = (log + chunk.toString()).slice(-16_000);
        const found = parseTunnelUrl(log);
        if (!found) return;
        this.origin = found;
        finish(() => resolve(found));
      };
      child.stdout?.on("data", remember);
      child.stderr?.on("data", remember);
      child.once("error", (error) => finish(() => reject(new Error(`Couldn't start the public link. ${error.message}`))));
      child.once("exit", (code) => {
        finish(() => reject(new Error(publicFailure(log, code))));
      });
      const timer = setTimeout(() => {
        finish(() => {
          try {
            child.kill();
          } catch {
            // already gone
          }
          reject(new Error("The public link did not come up. Check that this computer can reach the internet, then try Anywhere again."));
        });
      }, 45_000);
      timer.unref?.();
    });
    child.on("exit", () => {
      if (this.child === child) {
        this.child = null;
        this.origin = null;
      }
    });
    console.info(`[liveshare] public link ${origin}`);
    return origin;
  }
}

function publicFailure(log: string, code: number | null): string {
  const line = log
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .at(-1);
  if (line) return `The public link stopped. ${line}`;
  return `The public link stopped${code === null ? "" : ` (${code})`}. Check that this computer can reach the internet.`;
}

async function cloudflaredBinary(): Promise<string> {
  const onPath = await which(process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
  if (onPath) return onPath;
  const asset = cloudflaredAsset();
  if (!asset) throw new Error("Anywhere links need Cloudflare Tunnel, and this system has no build for it. Install cloudflared and try again.");
  const dir = join(homedir(), ".cache", "liveshare");
  await mkdir(dir, { recursive: true });
  const binaryName = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
  const binary = join(dir, binaryName);
  if (await exists(binary)) return binary;
  const url = `${RELEASE}/${asset.name}`;
  console.info(`[liveshare] downloading Cloudflare Tunnel once from ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error("Couldn't download Cloudflare Tunnel. Check that this computer can reach the internet, then try Anywhere again.");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (asset.archive) {
    const archive = join(dir, asset.name);
    await writeFile(archive, bytes);
    await run("tar", ["-xzf", archive, "-C", dir]);
    await rm(archive, { force: true });
  } else {
    await writeFile(binary, bytes);
  }
  if (process.platform !== "win32") await chmod(binary, 0o755);
  if (!(await exists(binary))) throw new Error("Cloudflare Tunnel downloaded, but the program was not in the archive.");
  return binary;
}

function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

function which(command: string): Promise<string | null> {
  const finder = process.platform === "win32" ? "where" : "which";
  return new Promise((resolve) => {
    execFile(finder, [command], (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }
      const line = stdout
        .toString()
        .split(/\r?\n/)
        .map((item) => item.trim())
        .find(Boolean);
      resolve(line ?? null);
    });
  });
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, (error) => (error ? reject(error) : resolve()));
  });
}
