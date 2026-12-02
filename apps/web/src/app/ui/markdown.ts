import { Component, computed, inject, input } from "@angular/core";
import { Router } from "@angular/router";
import { Marked, type Tokens } from "marked";

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

interface MentionToken extends Tokens.Generic {
  type: "mention";
  handle: string;
}

/**
 * Markdown (GFM) for posts. Raw HTML is shown as text, links open in a new tab, `@handles`
 * are highlighted. Angular's sanitizer still runs over the output when it's bound to innerHTML.
 */
const md = new Marked({ gfm: true, breaks: true, async: false });
md.use({
  renderer: {
    html: ({ text }) => escapeHtml(text),
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const t = title ? ` title="${escapeHtml(title)}"` : "";
      // Links within the site stay in the app; others open in a new tab.
      if (href.startsWith("/") && !href.startsWith("//")) {
        return `<a href="${escapeHtml(href)}"${t}>${text}</a>`;
      }
      return `<a href="${escapeHtml(href)}"${t} target="_blank" rel="noopener noreferrer nofollow">${text}</a>`;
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
  template: `<div class="markdown" [innerHTML]="html()" (click)="navigate($event)"></div>`,
})
export class Markdown {
  readonly #router = inject(Router);

  /** Follows same-site links with the router instead of reloading the page. */
  protected navigate(event: MouseEvent) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const link = (event.target as HTMLElement).closest("a");
    const href = link?.getAttribute("href");
    if (!link || !href?.startsWith("/") || href.startsWith("//") || link.target) return;
    event.preventDefault();
    void this.#router.navigateByUrl(href);
  }

  readonly text = input.required<string>();
  protected readonly html = computed(() => renderMarkdown(this.text()));
}
