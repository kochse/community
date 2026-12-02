import { Component, effect, inject, input, signal, untracked, viewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import type { Board, Thread } from "../models";
import { Composer } from "../ui/composer";
import { ThreadRow } from "../ui/thread-row";
import { pageTitle } from "../ui/title";
import { Turnstile } from "../ui/turnstile";

const parseTags = (raw: string) =>
  [
    ...new Set(
      raw
        .split(/[,\s]+/)
        .map((s) =>
          s
            .trim()
            .toLowerCase()
            .replace(/^#/, "")
            .replace(/[^a-z0-9-]/g, ""),
        )
        .filter((s) => /^[a-z0-9][a-z0-9-]{0,29}$/.test(s)),
    ),
  ].slice(0, 5);

@Component({
  selector: "app-board-page",
  imports: [RouterLink, FormsModule, ThreadRow, Composer, Turnstile],
  template: `
    <nav class="crumbs">
      <a routerLink="/">{{ t("common.boards") }}</a>
    </nav>

    @if (loadError()) {
      <p class="error">{{ loadError() }}</p>
    } @else if (!board()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else {
      @let b = board()!;
      <div class="page-head">
        <h1>{{ b.name }}</h1>
        <a
          class="secondary-link"
          [href]="'/b/' + b.slug + '/feed.xml'"
          target="_blank"
          rel="noopener"
        >
          {{ t("board.rss") }}
        </a>
      </div>
      <p class="muted">{{ b.description }}</p>

      @if (tag()) {
        <div class="filters">
          <span class="chip">
            {{ t("feed.tagFilter", { tag: tag()! }) }}
            <button
              type="button"
              class="link"
              [attr.aria-label]="t('feed.clearTag')"
              (click)="clearTag()"
            >
              ✕
            </button>
          </span>
        </div>
      }

      <ul class="list">
        @for (th of pinned(); track th.id) {
          <li><app-thread-row [thread]="th" [signedIn]="!!auth.user()" /></li>
        }
        @for (th of threads(); track th.id) {
          <li><app-thread-row [thread]="th" [signedIn]="!!auth.user()" /></li>
        } @empty {
          @if (!pinned().length) {
            <li class="muted">{{ t("board.empty") }}</li>
          }
        }
      </ul>
      @if (nextCursor()) {
        <button type="button" class="secondary" (click)="loadMore()" [disabled]="loadingMore()">
          {{ loadingMore() ? t("common.loading") : t("board.loadMore") }}
        </button>
      }

      <section class="card">
        <h2>{{ t("board.newThread") }}</h2>
        @if (auth.user()) {
          <form (ngSubmit)="create()" class="form">
            <label
              >{{ t("board.threadTitle") }}
              <input name="title" [(ngModel)]="title" required maxlength="200" />
            </label>
            <label
              >{{ t("board.tags") }}
              <input
                name="tags"
                [(ngModel)]="tagsInput"
                [placeholder]="t('board.tagsPlaceholder')"
                maxlength="160"
              />
            </label>
            <app-composer [(value)]="body" [draftKey]="'thread:' + slug()" />
            @if (auth.needsVerification()) {
              <p class="muted">{{ t("composer.verify") }}</p>
              <app-turnstile [siteKey]="auth.config()!.turnstileSiteKey!" [(token)]="token" />
            }
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button
              type="submit"
              [disabled]="
                busy() || !title.trim() || !body().trim() || (auth.needsVerification() && !token())
              "
            >
              {{ t("board.postThread") }}
            </button>
          </form>
        } @else {
          <p class="muted">
            <button type="button" (click)="auth.signInWithGoogle()">{{ t("app.signIn") }}</button>
            @if (auth.config()?.githubAuth) {
              <button type="button" class="secondary" (click)="auth.signInWithGithub()">
                {{ t("app.signInGithub") }}
              </button>
            }
            {{ t("board.signInToPost") }}
          </p>
        }
      </section>
    }
  `,
})
export class BoardPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  readonly #router = inject(Router);
  readonly slug = input.required<string>();
  readonly tag = input<string>();

  protected readonly board = signal<Board | null>(null);
  protected readonly pinned = signal<Thread[]>([]);
  protected readonly threads = signal<Thread[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loadError = signal("");
  protected readonly loadingMore = signal(false);

  protected title = "";
  protected tagsInput = "";
  protected readonly body = signal("");
  protected readonly token = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  private readonly turnstile = viewChild(Turnstile);

  constructor() {
    pageTitle(() => this.board()?.name);
    // Reload when the board, tag filter, or user changes (read state depends on it).
    effect(() => {
      const slug = this.slug();
      const tag = this.tag() ?? null;
      this.auth.user();
      untracked(() => void this.#load(slug, tag));
    });
  }

  async #load(slug: string, tag: string | null) {
    this.loadError.set("");
    try {
      const page = await this.#api.board(slug, null, tag);
      this.board.set(page.board);
      this.pinned.set(page.pinned);
      this.threads.set(page.threads);
      this.nextCursor.set(page.nextCursor);
      // Pre-fill the board's thread template if there's no draft yet.
      if (
        page.board.template &&
        !this.body().trim() &&
        !localStorage.getItem(`draft:thread:${slug}`)
      ) {
        this.body.set(page.board.template);
      }
    } catch (err) {
      this.loadError.set(errorMessage(err));
    }
  }

  protected clearTag() {
    void this.#router.navigate([], { queryParams: { tag: null }, queryParamsHandling: "merge" });
  }

  protected async loadMore() {
    this.loadingMore.set(true);
    try {
      const page = await this.#api.board(this.slug(), this.nextCursor(), this.tag() ?? null);
      this.threads.update((list) => [...list, ...page.threads]);
      this.nextCursor.set(page.nextCursor);
    } catch (err) {
      this.loadError.set(errorMessage(err));
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected async create() {
    this.busy.set(true);
    this.error.set("");
    try {
      const tags = parseTags(this.tagsInput);
      const thread = await this.#api.createThread(this.slug(), {
        title: this.title.trim(),
        body: this.body().trim(),
        tags: tags.length ? tags : undefined,
        turnstileToken: this.token() || undefined,
      });
      this.body.set("");
      this.tagsInput = "";
      this.auth.refreshMe();
      await this.#router.navigate(["/t", thread.id]);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.turnstile()?.reset();
    } finally {
      this.busy.set(false);
    }
  }
}
