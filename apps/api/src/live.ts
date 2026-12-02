import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

export interface PresenceMember {
  id: string;
  name: string;
  image: string | null;
}

export interface TypingMember {
  id: string;
  name: string;
}

export interface PresenceEvent {
  type: "presence";
  /** Unique viewers in the room (signed-in users deduplicated across tabs + anonymous tabs). */
  viewers: number;
  /** Signed-in members currently viewing the room (up to 12). */
  members: PresenceMember[];
  /** Signed-in members currently typing. */
  typing: TypingMember[];
}

/**
 * Events pushed to everyone viewing a thread or conversation. Content events only say *what*
 * changed so clients refetch through the API; `presence` carries live viewer & typing state.
 */
export type LiveEvent =
  | { type: "post"; postId: string }
  | { type: "post-deleted"; postId: string }
  | { type: "thread" }
  | { type: "thread-deleted" }
  | { type: "message"; messageId: string }
  | PresenceEvent;

/** Per-socket metadata persisted across Cloudflare Durable Object hibernation. */
export interface PeerMeta {
  userId: string | null;
  name: string | null;
  image: string | null;
  /** Epoch ms until which this peer is considered typing (0 = not typing). */
  typingUntil: number;
}

export const TYPING_TTL_MS = 5_000;
const MAX_MEMBERS = 12;

/** Builds a deduplicated presence snapshot from all connected peers' attachments. */
export const buildPresence = (peers: readonly PeerMeta[], now = Date.now()): PresenceEvent => {
  const membersById = new Map<string, PresenceMember>();
  const typingById = new Map<string, TypingMember>();
  let anonymous = 0;

  for (const peer of peers) {
    if (peer.userId && peer.name) {
      if (!membersById.has(peer.userId)) {
        membersById.set(peer.userId, {
          id: peer.userId,
          name: peer.name,
          image: peer.image,
        });
      }
      if (peer.typingUntil > now && !typingById.has(peer.userId)) {
        typingById.set(peer.userId, { id: peer.userId, name: peer.name });
      }
    } else {
      anonymous += 1;
    }
  }

  return {
    type: "presence",
    viewers: membersById.size + anonymous,
    members: [...membersById.values()].slice(0, MAX_MEMBERS),
    typing: [...typingById.values()],
  };
};

/** Parses a client-to-server WebSocket typing message. */
export const parseTypingMessage = (raw: string): boolean | null => {
  if (!raw.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as { type?: unknown; typing?: unknown };
    if (parsed.type === "typing" && typeof parsed.typing === "boolean") {
      return parsed.typing;
    }
  } catch {
    // ignore malformed payloads
  }
  return null;
};

/** Extracts authenticated viewer metadata forwarded by the Api worker on upgrade headers. */
const metaFromRequest = (request: HttpServerRequest.HttpServerRequest): PeerMeta => {
  const userId = request.headers["x-live-user-id"] || null;
  const rawName = request.headers["x-live-user-name"] || "";
  let name: string | null = null;
  if (rawName) {
    try {
      name = decodeURIComponent(rawName);
    } catch {
      name = rawName;
    }
  }
  const image = request.headers["x-live-user-image"] || null;
  return { userId, name, image, typingUntil: 0 };
};

const readMeta = (socket: Cloudflare.WebSocket): PeerMeta => {
  const data = socket.deserializeAttachment<PeerMeta>();
  return data ?? { userId: null, name: null, image: null, typingUntil: 0 };
};

/**
 * One instance per thread (addressed by thread id) or conversation (`dm:<id>`). Holds the viewers'
 * WebSockets, using hibernation so idle connections cost nothing.
 */
export class ThreadRoom extends Cloudflare.DurableObject<ThreadRoom>()(
  "ThreadRoom",
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;

    const broadcastRaw = (event: LiveEvent, exclude?: Cloudflare.WebSocket) =>
      Effect.gen(function* () {
        const message = JSON.stringify(event);
        for (const peer of yield* state.getWebSockets()) {
          if (peer === exclude) continue;
          yield* peer.send(message).pipe(Effect.ignore);
        }
      });

    const broadcastPresence = (exclude?: Cloudflare.WebSocket) =>
      Effect.gen(function* () {
        const sockets = (yield* state.getWebSockets()).filter((s) => s !== exclude);
        const snapshot = buildPresence(sockets.map(readMeta));
        yield* broadcastRaw(snapshot, exclude);
      });

    return Effect.succeed({
      /** Accepts a viewer's WebSocket (the Api worker checks auth & access first). */
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const [response, socket] = yield* Cloudflare.upgrade();
        socket.serializeAttachment(metaFromRequest(request));
        yield* broadcastPresence();
        return response;
      }),

      broadcast: (event: LiveEvent) => broadcastRaw(event),

      // Clients send "ping" to keep proxies from closing idle connections,
      // or `{"type":"typing","typing":true|false}` for typing indicators.
      webSocketMessage: (socket: Cloudflare.WebSocket, message: string | ArrayBuffer) =>
        Effect.gen(function* () {
          if (typeof message !== "string") return;
          if (message === "ping") {
            yield* socket.send("pong").pipe(Effect.ignore);
            return;
          }
          const typing = parseTypingMessage(message);
          if (typing === null) return;
          const meta = readMeta(socket);
          if (!meta.userId || !meta.name) return;
          socket.serializeAttachment({
            ...meta,
            typingUntil: typing ? Date.now() + TYPING_TTL_MS : 0,
          });
          yield* broadcastPresence();
        }),

      // 1005/1006 are reserved: they describe a close but can't be sent.
      webSocketClose: (socket: Cloudflare.WebSocket, code: number, reason: string) =>
        Effect.gen(function* () {
          yield* socket
            .close(code === 1005 || code === 1006 ? 1000 : code, reason)
            .pipe(Effect.ignore);
          yield* broadcastPresence(socket);
        }),

      webSocketError: (socket: Cloudflare.WebSocket) =>
        Effect.gen(function* () {
          socket.serializeAttachment(null);
          yield* broadcastPresence(socket);
        }),
    });
  }),
) {}
