import { t } from "../i18n";
import type { LiveEvent } from "../models";

export interface LiveConnection {
  /** Closes the WebSocket and cancels reconnection/typing timers. */
  close: () => void;
  /** Signals that the local user is actively typing (throttled, auto-stops after 4 s). */
  notifyTyping: () => void;
  /** Signals immediately that the local user stopped typing (e.g. on submit or clear). */
  stopTyping: () => void;
}

const TYPING_THROTTLE_MS = 2_500;
const TYPING_STOP_MS = 4_000;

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
): LiveConnection {
  let socket: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let lastTypingSent = 0;
  let isTyping = false;
  let attempts = 0;
  let closed = false;

  const sendTyping = (typing: boolean) => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "typing", typing }));
    }
  };

  const stopTyping = () => {
    clearTimeout(stopTimer);
    stopTimer = undefined;
    if (!isTyping) return;
    isTyping = false;
    lastTypingSent = 0;
    sendTyping(false);
  };

  const notifyTyping = () => {
    const now = Date.now();
    if (!isTyping || now - lastTypingSent >= TYPING_THROTTLE_MS) {
      isTyping = true;
      lastTypingSent = now;
      sendTyping(true);
    }
    clearTimeout(stopTimer);
    stopTimer = setTimeout(stopTyping, TYPING_STOP_MS);
  };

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

  return {
    close: () => {
      closed = true;
      stopTyping();
      clearTimeout(retry);
      clearInterval(ping);
      socket?.close();
    },
    notifyTyping,
    stopTyping,
  };
}

/** Formats a list of typing member names into a localized sentence (empty string if none). */
export function formatTyping(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return t("live.typingOne", { name: names[0]! });
  if (names.length === 2) return t("live.typingTwo", { a: names[0]!, b: names[1]! });
  return t("live.typingMany", { a: names[0]!, b: names[1]!, n: names.length - 2 });
}
