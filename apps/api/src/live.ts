import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

/**
 * Events pushed to everyone viewing a thread. They only say *what* changed; clients refetch
 * through the API, so each viewer gets data shaped for them (e.g. their own reactions).
 */
export type LiveEvent =
  | { type: "post"; postId: string }
  | { type: "post-deleted"; postId: string }
  | { type: "thread" }
  | { type: "thread-deleted" }
  | { type: "message"; messageId: string };

/**
 * One instance per thread (addressed by thread id) or conversation (`dm:<id>`). Holds the viewers' WebSockets, using
 * hibernation so idle connections cost nothing.
 */
export class ThreadRoom extends Cloudflare.DurableObject<ThreadRoom>()(
  "ThreadRoom",
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;

    return Effect.succeed({
      /** Accepts a viewer's WebSocket (the Api worker checks the request first). */
      fetch: Effect.gen(function* () {
        const [response] = yield* Cloudflare.upgrade();
        return response;
      }),

      broadcast: (event: LiveEvent) =>
        Effect.gen(function* () {
          const message = JSON.stringify(event);
          for (const peer of yield* state.getWebSockets()) {
            yield* peer.send(message);
          }
        }),

      // Clients send "ping" to keep proxies from closing idle connections.
      webSocketMessage: (socket: Cloudflare.WebSocket, message: string | ArrayBuffer) =>
        message === "ping" ? socket.send("pong") : Effect.void,

      // 1005/1006 are reserved: they describe a close but can't be sent.
      webSocketClose: (socket: Cloudflare.WebSocket, code: number, reason: string) =>
        socket.close(code === 1005 || code === 1006 ? 1000 : code, reason),
    });
  }),
) {}
