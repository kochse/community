import type { LiveEvent } from "../models";

/**
 * Keeps a WebSocket to a live room open, reconnecting with backoff, and calls
 * `onEvent` for each event. `onReconnect` runs after a dropped connection comes back, since
 * events may have been missed meanwhile.
 */
export function connectLive(
  path: string,
  onEvent: (event: LiveEvent) => void,
  onReconnect: () => void,
  onStatus: (connected: boolean) => void,
): () => void {
  let socket: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let closed = false;

  const open = () => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}${path}`);
    socket = ws;
    ws.addEventListener("open", () => {
      onStatus(true);
      if (attempts > 0) onReconnect();
      attempts = 0;
      ping = setInterval(() => ws.send("ping"), 30_000);
    });
    ws.addEventListener("message", (message) => {
      if (message.data === "pong") return;
      try {
        onEvent(JSON.parse(message.data as string) as LiveEvent);
      } catch {
        // ignore malformed events
      }
    });
    ws.addEventListener("close", () => {
      clearInterval(ping);
      onStatus(false);
      if (closed) return;
      const delay = Math.min(30_000, 1000 * 2 ** attempts++);
      retry = setTimeout(open, delay);
    });
  };
  open();

  return () => {
    closed = true;
    clearTimeout(retry);
    clearInterval(ping);
    socket?.close();
  };
}
