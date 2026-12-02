/**
 * Outgoing chat webhooks (Discord or Slack "incoming webhook" URLs): new-thread announcements
 * and error alerts. The payload carries both `content` (Discord) and `text` (Slack).
 */

export const postToWebhook = async (url: string, text: string, fetchImpl: typeof fetch = fetch) => {
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: text.slice(0, 1900), text: text.slice(0, 3000) }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
};

/** Discord and Slack render `<` and `@everyone`; keep user text plain. */
const plain = (s: string) =>
  s
    .replace(/[<>]/g, "")
    .replace(/@(everyone|here|channel)/gi, "@​$1")
    .slice(0, 200);

export const announcement = (thread: {
  title: string;
  board: string;
  author: string;
  tags: readonly string[];
  url: string;
}) =>
  `New thread in #${plain(thread.board)} by ${plain(thread.author)}: **${plain(thread.title)}**` +
  (thread.tags.length ? ` ${thread.tags.map((t) => `#${plain(t)}`).join(" ")}` : "") +
  `\n${thread.url}`;

/**
 * Error alerts, throttled per kind of error so a failing deploy can't flood the channel:
 * at most one alert per key every `windowMs` (per Worker isolate).
 */
export const makeAlerter = (
  url: string | null,
  { windowMs = 5 * 60_000, now = Date.now, fetchImpl = fetch as typeof fetch } = {},
) => {
  const lastSent = new Map<string, number>();
  return async (key: string, detail: string) => {
    console.error(`[alert] ${key}: ${detail}`);
    if (!url) return false;
    const at = now();
    if (at - (lastSent.get(key) ?? -Infinity) < windowMs) return false;
    lastSent.set(key, at);
    return postToWebhook(
      url,
      `⚠️ Community: ${key}\n\`\`\`\n${detail.slice(0, 1500)}\n\`\`\``,
      fetchImpl,
    );
  };
};
