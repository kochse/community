// Open Graph / Twitter meta tags for shared links (threads, boards, profiles), so link previews
// in chat apps and search results show real titles instead of the bare SPA shell.

export interface PageMeta {
  title: string;
  description: string;
  url: string;
  image?: string | null;
}

type ApiFetch = (path: string) => Promise<Response>;

const SITE = "Community";

const escapeAttr = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** Markdown → short plain text for a description. */
export const plainText = (markdown: string, max = 200) => {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_>#~|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

const absolute = (origin: string, url: string | null | undefined) =>
  url ? new URL(url, origin).toString() : null;

/** Looks up what a path shows; `null` for paths without a preview. */
export async function metaFor(url: URL, api: ApiFetch): Promise<PageMeta | null> {
  const match = /^\/(t|b|u)\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) return null;
  const [, kind, raw] = match;
  const id = encodeURIComponent(decodeURIComponent(raw!));
  const page = `${url.origin}${url.pathname}`;
  const get = async <T>(path: string) => {
    const res = await api(path);
    return res.ok ? ((await res.json()) as T) : null;
  };

  if (kind === "t") {
    const data = await get<{
      board: { name: string };
      thread: { title: string; author: string; authorImage: string | null };
      posts: { body: string }[];
    }>(`/api/threads/${id}`);
    if (!data) return null;
    return {
      title: data.thread.title,
      description:
        plainText(data.posts[0]?.body ?? "") || `${data.thread.author} in ${data.board.name}`,
      url: page,
      image: absolute(url.origin, data.thread.authorImage),
    };
  }
  if (kind === "b") {
    const data = await get<{ board: { name: string; description: string; threadCount: number } }>(
      `/api/boards/${id}`,
    );
    if (!data) return null;
    return {
      title: data.board.name,
      description: data.board.description || `${data.board.threadCount} threads`,
      url: page,
    };
  }
  const data = await get<{
    user: { name: string; handle: string; image: string | null };
    threadCount: number;
    postCount: number;
  }>(`/api/users/${id}`);
  if (!data) return null;
  return {
    title: data.user.name,
    description: `@${data.user.handle} · ${data.threadCount} threads · ${data.postCount} posts`,
    url: page,
    image: absolute(url.origin, data.user.image),
  };
}

/** Sets the document title and adds meta tags to the SPA's index.html. */
export function injectMeta(html: string, meta: PageMeta): string {
  const title = `${meta.title} · ${SITE}`;
  const tags = [
    ["og:type", "article"],
    ["og:site_name", SITE],
    ["og:title", meta.title],
    ["og:description", meta.description],
    ["og:url", meta.url],
    ...(meta.image ? [["og:image", meta.image]] : []),
  ]
    .map(
      ([property, content]) => `<meta property="${property}" content="${escapeAttr(content!)}" />`,
    )
    .concat(
      `<meta name="description" content="${escapeAttr(meta.description)}" />`,
      `<meta name="twitter:card" content="summary" />`,
      `<link rel="canonical" href="${escapeAttr(meta.url)}" />`,
    )
    .join("\n    ");
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeAttr(title)}</title>`)
    .replace("</head>", `    ${tags}\n  </head>`);
}
