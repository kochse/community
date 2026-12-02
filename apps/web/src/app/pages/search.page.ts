import { Component, computed, inject, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";

/** Splits an FTS snippet (matches wrapped in \u0002 … \u0003) into plain/highlighted parts. */
const highlight = (excerpt: string) =>
  excerpt
    .split("\u0002")
    .flatMap((chunk, i) => {
      if (i === 0) return [{ text: chunk, match: false }];
      const [match = "", rest = ""] = chunk.split("\u0003");
      return [
        { text: match, match: true },
        { text: rest, match: false },
      ];
    })
    .filter((part) => part.text);

@Component({
  selector: "app-search-page",
  imports: [RouterLink, TimeAgoPipe, Avatar],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>
    <h1>Search</h1>
    @if (!q().trim()) {
      <p class="muted">Type something into the search box above.</p>
    } @else if (results.isLoading()) {
      <p class="muted">Searching…</p>
    } @else if (results.error()) {
      <p class="error">Search failed.</p>
    } @else {
      <p class="muted">{{ items().length }} results for “{{ q() }}”</p>
      <ul class="list">
        @for (r of items(); track r.postId) {
          <li>
            <a class="row" [routerLink]="['/t', r.threadId]" [fragment]="'p-' + r.postId">
              <app-avatar [name]="r.author" [image]="r.authorImage" />
              <div class="row-main">
                <strong>{{ r.threadTitle }}</strong>
                <div class="excerpt">
                  @for (part of r.parts; track $index) {
                    @if (part.match) {
                      <mark>{{ part.text }}</mark>
                    } @else {
                      {{ part.text }}
                    }
                  }
                </div>
                <div class="muted">
                  {{ r.author }} in {{ r.boardName }} · {{ r.createdAt | timeAgo }}
                </div>
              </div>
            </a>
          </li>
        } @empty {
          <li class="muted">Nothing found.</li>
        }
      </ul>
    }
  `,
})
export class SearchPage {
  readonly #api = inject(Api);
  readonly q = input("");
  protected readonly results = this.#api.search(this.q);
  protected readonly items = computed(() =>
    (this.results.value() ?? []).map((r) => ({ ...r, parts: highlight(r.excerpt) })),
  );
}
