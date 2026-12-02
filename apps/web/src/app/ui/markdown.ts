import { Component, computed, effect, inject, input, signal } from "@angular/core";
import { Router } from "@angular/router";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { Marked, type Tokens } from "marked";
import { Api } from "../api.service";
import { t } from "../i18n";
import type { GitHubPreview } from "../models";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", bash);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("css", css);
hljs.registerLanguage("diff", diff);
hljs.registerLanguage("dockerfile", dockerfile);
hljs.registerLanguage("go", go);
hljs.registerLanguage("java", java);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("rs", rust);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

interface MentionToken extends Tokens.Generic {
  type: "mention";
  handle: string;
}

const GITHUB_LINE =
  /^https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/(?:issues|pull)\/\d+)?\/?$/;

/** Extracts up to 3 standalone GitHub repo/issue/PR URLs from a markdown post. */
export const extractGitHubUrls = (text: string): string[] => {
  const urls = new Set<string>();
  let inFence = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && GITHUB_LINE.test(line)) {
      urls.add(line.replace(/\/$/, ""));
      if (urls.size >= 3) break;
    }
  }
  return [...urls];
};

/**
 * Markdown (GFM) for posts. Raw HTML is shown as text, links open in a new tab, `@handles`
 * are highlighted, and fenced code blocks get syntax highlighting and a copy button.
 * Angular's sanitizer still runs over the output when it's bound to innerHTML.
 */
const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  renderer: {
    html: ({ text }) => escapeHtml(text),
    code({ text, lang }) {
      const rawLang = (lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      const known = rawLang && hljs.getLanguage(rawLang);
      const highlighted = known
        ? hljs.highlight(text, { language: rawLang, ignoreIllegals: true }).value
        : escapeHtml(text);
      const label = escapeHtml(rawLang || "text");
      const copyLabel = escapeHtml(t("code.copy"));
      return `<div class="code-block"><div class="code-head"><span class="code-lang">${label}</span><span role="button" tabindex="0" class="code-copy">${copyLabel}</span></div><pre><code class="hljs${known ? ` language-${escapeHtml(rawLang)}` : ""}">${highlighted}</code></pre></div>`;
    },
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const tAttr = title ? ` title="${escapeHtml(title)}"` : "";
      // Links within the site stay in the app; others open in a new tab.
      if (href.startsWith("/") && !href.startsWith("//")) {
        return `<a href="${escapeHtml(href)}"${tAttr}>${text}</a>`;
      }
      return `<a href="${escapeHtml(href)}"${tAttr} target="_blank" rel="noopener noreferrer nofollow">${text}</a>`;
    },
    image: ({ href, title, text }) =>
      `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ""} loading="lazy">`,
  },
  extensions: [
    {
      name: "mention",
      level: "inline",
      start: (src: string) => {
        const i = src.search(/@[\p{L}\p{N}_]/u);
        return i < 0 ? undefined : i;
      },
      tokenizer(src: string): MentionToken | undefined {
        const m = /^@([\p{L}\p{N}_]+(?:[.-][\p{L}\p{N}_]+)*)/u.exec(src);
        if (!m || m[1]!.length < 2) return undefined;
        return { type: "mention", raw: m[0], handle: m[1]! };
      },
      renderer: (token) => {
        const handle = escapeHtml((token as MentionToken).handle);
        return `<a class="mention" href="/u/@${handle}">@${handle}</a>`;
      },
    },
  ],
});

export const renderMarkdown = (text: string) => md.parse(text) as string;

@Component({
  selector: "app-markdown",
  template: `
    <div
      class="markdown"
      [innerHTML]="html()"
      (click)="onClick($event)"
      (keydown)="onKey($event)"
    ></div>
    @if (previews().length) {
      <div class="gh-cards">
        @for (card of previews(); track card.url) {
          <a class="gh-card" [href]="card.url" target="_blank" rel="noopener noreferrer nofollow">
            <div class="gh-card-head">
              <span class="gh-badge">{{
                card.kind === "repo" ? "GitHub" : card.kind === "pull" ? "PR" : "Issue"
              }}</span>
              <strong>{{ card.title }}</strong>
              @if (card.state) {
                <span class="gh-state" [attr.data-state]="card.state">{{ card.state }}</span>
              }
            </div>
            @if (card.description) {
              <p class="gh-desc">{{ card.description }}</p>
            }
            <div class="gh-meta muted">
              <span
                >{{ card.owner }}/{{ card.repo }}
                @if (card.number) {
                  #{{ card.number }}
                }
              </span>
              @if (card.language) {
                <span>· {{ card.language }}</span>
              }
              @if (card.stars !== null) {
                <span>· ★ {{ card.stars }}</span>
              }
            </div>
          </a>
        }
      </div>
    }
  `,
})
export class Markdown {
  readonly #router = inject(Router);
  readonly #api = inject(Api);

  readonly text = input.required<string>();
  protected readonly html = computed(() => renderMarkdown(this.text()));
  protected readonly previews = signal<GitHubPreview[]>([]);

  constructor() {
    effect((onCleanup) => {
      const urls = extractGitHubUrls(this.text());
      if (urls.length === 0) {
        this.previews.set([]);
        return;
      }
      let cancelled = false;
      onCleanup(() => {
        cancelled = true;
      });
      void Promise.all(urls.map((u) => this.#api.unfurl(u))).then((results) => {
        if (cancelled) return;
        this.previews.set(results.filter((r): r is GitHubPreview => r !== null));
      });
    });
  }

  #copyFrom(copyBtn: HTMLElement) {
    const code = copyBtn.closest(".code-block")?.querySelector("pre code")?.textContent ?? "";
    void navigator.clipboard?.writeText(code).catch(() => {});
    const original = t("code.copy");
    copyBtn.textContent = t("code.copied");
    setTimeout(() => {
      copyBtn.textContent = original;
    }, 1500);
  }

  protected onKey(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== " ") return;
    const copyBtn = (event.target as HTMLElement).closest<HTMLElement>(".code-copy");
    if (!copyBtn) return;
    event.preventDefault();
    this.#copyFrom(copyBtn);
  }

  /** Handles code-block copy buttons and same-site link navigation. */
  protected onClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    const copyBtn = target.closest<HTMLElement>(".code-copy");
    if (copyBtn) {
      this.#copyFrom(copyBtn);
      return;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const link = target.closest("a");
    const href = link?.getAttribute("href");
    if (!link || !href?.startsWith("/") || href.startsWith("//") || link.target) return;
    event.preventDefault();
    void this.#router.navigateByUrl(href);
  }
}
