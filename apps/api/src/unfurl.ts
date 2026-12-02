/**
 * Lightweight GitHub URL unfurling (repositories, issues, pull requests).
 * Strictly allowlisted to `github.com` URLs to prevent SSRF.
 */

export interface GitHubPreview {
  kind: "repo" | "issue" | "pull";
  url: string;
  owner: string;
  repo: string;
  title: string;
  description: string;
  language: string | null;
  stars: number | null;
  state: string | null;
  number: number | null;
}

const SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;

export type ParsedGitHubUrl =
  | { kind: "repo"; owner: string; repo: string; canonical: string }
  | { kind: "issue" | "pull"; owner: string; repo: string; number: number; canonical: string };

/** Parses a public github.com repo, issue, or PR URL; returns `null` for anything else. */
export const parseGitHubUrl = (raw: string): ParsedGitHubUrl | null => {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com") return null;

  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length < 2) return null;
  const [owner, rawRepo, third, fourth] = parts as [
    string,
    string,
    string | undefined,
    string | undefined,
  ];
  const repo = rawRepo.replace(/\.git$/, "");
  if (!SEGMENT.test(owner) || !SEGMENT.test(repo)) return null;

  if (parts.length === 2) {
    return { kind: "repo", owner, repo, canonical: `https://github.com/${owner}/${repo}` };
  }
  if (parts.length === 4 && (third === "issues" || third === "pull") && /^\d+$/.test(fourth!)) {
    const number = Number(fourth);
    if (!Number.isSafeInteger(number) || number <= 0) return null;
    const kind = third === "pull" ? "pull" : "issue";
    return {
      kind,
      owner,
      repo,
      number,
      canonical: `https://github.com/${owner}/${repo}/${third}/${number}`,
    };
  }
  return null;
};

/** Fetches public metadata from GitHub's REST API for a parsed GitHub URL. */
export const unfurlGitHub = async (
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubPreview | null> => {
  const target = parseGitHubUrl(rawUrl);
  if (!target) return null;

  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "community-forum-unfurl",
  };

  if (target.kind === "repo") {
    const res = await fetchImpl(
      `https://api.github.com/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`,
      { headers },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      full_name?: string;
      description?: string | null;
      language?: string | null;
      stargazers_count?: number;
      html_url?: string;
    };
    return {
      kind: "repo",
      url: data.html_url ?? target.canonical,
      owner: target.owner,
      repo: target.repo,
      title: data.full_name ?? `${target.owner}/${target.repo}`,
      description: (data.description ?? "").slice(0, 240),
      language: data.language ?? null,
      stars: typeof data.stargazers_count === "number" ? data.stargazers_count : null,
      state: null,
      number: null,
    };
  }

  const endpoint = target.kind === "pull" ? "pulls" : "issues";
  const res = await fetchImpl(
    `https://api.github.com/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/${endpoint}/${target.number}`,
    { headers },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    title?: string;
    body?: string | null;
    state?: string;
    merged?: boolean;
    html_url?: string;
  };
  return {
    kind: target.kind,
    url: data.html_url ?? target.canonical,
    owner: target.owner,
    repo: target.repo,
    title: data.title ?? `${target.owner}/${target.repo}#${target.number}`,
    description: (data.body ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
    language: null,
    stars: null,
    state: data.merged ? "merged" : (data.state ?? null),
    number: target.number,
  };
};
