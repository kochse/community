import { Component, computed, inject, input } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { I18n } from "../i18n";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { pageTitle } from "../ui/title";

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
    <nav class="crumbs">
      <a routerLink="/">{{ t("common.boards") }}</a>
    </nav>
    <h1>{{ t("search.title") }}</h1>

    <div class="filters">
      <select
        [value]="board() ?? ''"
        (change)="setFilter({ board: $any($event.target).value || null })"
        [attr.aria-label]="t('search.allBoards')"
      >
        <option value="">{{ t("search.allBoards") }}</option>
        @for (b of boards.value() ?? []; track b.id) {
          <option [value]="b.slug" [selected]="b.slug === board()">{{ b.name }}</option>
        }
      </select>
      @if (tags.value()?.length) {
        <select
          [value]="tag() ?? ''"
          (change)="setFilter({ tag: $any($event.target).value || null })"
          [attr.aria-label]="t('search.allTags')"
        >
          <option value="">{{ t("search.allTags") }}</option>
          @for (tg of tags.value() ?? []; track tg.tag) {
            <option [value]="tg.tag" [selected]="tg.tag === tag()">#{{ tg.tag }}</option>
          }
        </select>
      }
      <label class="check">
        <input
          type="checkbox"
          [checked]="solved() === 'true'"
          (change)="setFilter({ solved: $any($event.target).checked ? 'true' : null })"
        />
        {{ t("search.solvedOnly") }}
      </label>
      @if (author()) {
        <span class="chip">
          {{ t("search.byAuthor", { name: authorName() || author()! }) }}
          <button
            type="button"
            class="link"
            [attr.aria-label]="t('search.clearAuthor')"
            (click)="setFilter({ author: null, authorName: null })"
          >
            ✕
          </button>
        </span>
      }
    </div>

    @if (!q().trim()) {
      <p class="muted">{{ t("search.prompt") }}</p>
    } @else if (results.isLoading()) {
      <p class="muted">{{ t("search.searching") }}</p>
    } @else if (results.error()) {
      <p class="error">{{ t("search.failed") }}</p>
    } @else {
      <p class="muted">{{ t("search.results", { n: items().length }) }} · “{{ q() }}”</p>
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
                  {{ r.author }} · {{ t("common.in", { board: r.boardName }) }} ·
                  {{ r.createdAt | timeAgo }}
                </div>
              </div>
            </a>
          </li>
        } @empty {
          <li class="muted">{{ t("search.empty") }}</li>
        }
      </ul>
    }
  `,
})
export class SearchPage {
  readonly #api = inject(Api);
  readonly #router = inject(Router);
  protected readonly t = inject(I18n).t;
  // Query parameters.
  readonly q = input("");
  readonly board = input<string>();
  readonly author = input<string>();
  readonly authorName = input<string>();
  readonly solved = input<string>();
  readonly tag = input<string>();

  protected readonly boards = this.#api.boards();
  protected readonly tags = this.#api.tags();
  protected readonly results = this.#api.search(
    computed(() => ({
      q: this.q(),
      board: this.board(),
      author: this.author(),
      solved: this.solved() === "true",
      tag: this.tag(),
    })),
  );
  protected readonly items = computed(() =>
    (this.results.value() ?? []).map((r) => ({ ...r, parts: highlight(r.excerpt) })),
  );

  constructor() {
    pageTitle(() => (this.q() ? `${this.t("search.title")}: ${this.q()}` : this.t("search.title")));
  }

  protected setFilter(change: Record<string, string | null>) {
    void this.#router.navigate([], { queryParams: change, queryParamsHandling: "merge" });
  }
}
