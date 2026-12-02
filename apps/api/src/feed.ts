/**
 * RSS 2.0 feed renderer for global and per-board thread feeds.
 */

export interface FeedItem {
  id: string;
  title: string;
  author: string;
  boardName: string;
  tags: readonly string[];
  excerpt: string;
  createdAt: string;
}

const escapeXml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

export const renderRss = (options: {
  title: string;
  description: string;
  siteUrl: string;
  feedUrl: string;
  linkUrl: string;
  items: readonly FeedItem[];
}) => {
  const base = options.siteUrl.replace(/\/$/, "");
  const itemsXml = options.items
    .map((item) => {
      const link = `${base}/t/${encodeURIComponent(item.id)}`;
      const pubDate = new Date(item.createdAt).toUTCString();
      const categories = [item.boardName, ...item.tags]
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(item.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${pubDate}</pubDate>`,
        `      <author>${escapeXml(item.author)}</author>`,
        `      <description>${escapeXml(item.excerpt)}</description>`,
        categories,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(options.title)}</title>
    <link>${escapeXml(options.linkUrl)}</link>
    <description>${escapeXml(options.description)}</description>
    <atom:link href="${escapeXml(options.feedUrl)}" rel="self" type="application/rss+xml"/>
${itemsXml}
  </channel>
</rss>
`;
};
