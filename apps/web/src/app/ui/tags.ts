/** "a, b #c" → ["a", "b", "c"] (lower-cased; the server validates them). */
export const parseTags = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((tag) => tag.replace(/^#/, "").trim().toLowerCase())
    .filter(Boolean);
