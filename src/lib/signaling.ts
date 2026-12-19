import { parseServerMessage, type ClientMessage, type ServerMessage } from "../../shared/protocol.ts";

export type LinkState = "connecting" | "open" | "reconnecting" | "closed";

/**
 * One socket with automatic rejoin. The hello message is sent on every open,
 * including after a drop, so the server can rebind the same peer id.
 */
export class Signaling {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private closedByUser = false;
  private retryTimer: number | undefined;
  private messageHandler: (message: ServerMessage) => void = () => {};
  private linkHandler: (state: LinkState) => void = () => {};

  constructor(
    private readonly url: string,
    private readonly hello: () => ClientMessage,
  ) {}

  start(): void {
    this.closedByUser = false;
    this.connect("connecting");
  }

  stop(): void {
    this.closedByUser = true;
    window.clearTimeout(this.retryTimer);
    this.ws?.close(1000, "bye");
    this.ws = null;
    this.linkHandler("closed");
  }

  send(message: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  onMessage(handler: (message: ServerMessage) => void): void {
    this.messageHandler = handler;
  }

  onLink(handler: (state: LinkState) => void): void {
    this.linkHandler = handler;
  }

  private connect(state: LinkState): void {
    this.linkHandler(state);
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.linkHandler("open");
      ws.send(JSON.stringify(this.hello()));
    });
    ws.addEventListener("message", (event) => {
      if (this.ws !== ws) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const message = parseServerMessage(parsed);
      if (message) this.messageHandler(message);
    });
    ws.addEventListener("close", (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closedByUser || event.code === 4000) {
        this.linkHandler("closed");
        return;
      }
      this.schedule();
    });
  }

  private schedule(): void {
    const delay = Math.min(500 * 2 ** this.attempt, 8_000);
    this.attempt += 1;
    this.linkHandler("reconnecting");
    this.retryTimer = window.setTimeout(() => {
      if (!this.closedByUser) this.connect("reconnecting");
    }, delay);
  }
}
