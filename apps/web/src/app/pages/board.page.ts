import { Component, effect, inject, input, signal, untracked, viewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import type { Board, TagCount, Thread } from "../models";
import { Nav } from "../nav.service";
import { Composer } from "../ui/composer";
import { ThreadRow } from "../ui/thread-row";
import { pageTitle } from "../ui/title";
import { Turnstile } from "../ui/turnstile";
import { parseTags } from "../ui/tags";

@Component({
  selector: "app-board-page",
  imports: [RouterLink, FormsModule, ThreadRow, Composer, Turnstile],
  template: `
    @if (loadError()) {
      <nav class="crumbs"><a routerLink="/">boards</a></nav>
      <p class="error">{{ loadError() }}</p>
    } @else if (!board()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else {
      @let b = board()!;
      <nav class="crumbs"><a routerLink="/">boards</a> / {{ b.slug }}</nav>
      <div class="page-head">
        <h1># {{ b.name }}</h1>
        <div class="actions">
          <a
            class="secondary-link"
            [href]="'/b/' + b.slug + '/feed.xml'"
            target="_blank"
            rel="noopener"
          >
            {{ t("board.rss") }}
          </a>
          @if (auth.user()) {
            <button type="button" class="secondary" (click)="markRead()">
              {{ t("board.markRead") }}
            </button>
            <a class="button" href="#new-thread">{{ t("board.newThread") }}</a>
          }
        </div>
      </div>
      <p class="muted">{{ b.description }}</p>

      @if (tags().length) {
        <div class="chips" role="group" [attr.aria-label]="t('tags.filter')">
          @for (tg of tags(); track tg.tag) {
            <a
              class="tag"
              [class.active]="tag() === tg.tag"
              [attr.aria-current]="tag() === tg.tag ? 'true' : null"
              [routerLink]="[]"
              [queryParams]="{ tag: tag() === tg.tag ? null : tg.tag }"
              >#{{ tg.tag }} <span aria-hidden="true">{{ tg.count }}</span></a
            >
          }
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
            <li class="muted">{{ tag() ? t("board.noneTagged") : t("board.empty") }}</li>
          }
        }
      </ul>
      @if (nextCursor()) {
        <button type="button" class="secondary" (click)="loadMore()" [disabled]="loadingMore()">
          {{ loadingMore() ? t("common.loading") : t("board.loadMore") }}
        </button>
      }

      <section class="card" id="new-thread" aria-labelledby="new-thread-title">
        <h2 id="new-thread-title">{{ t("board.newThread") }}</h2>
        @if (auth.user()) {
          <form (ngSubmit)="create()" class="form">
            <label
              >{{ t("board.threadTitle") }}
              <input name="title" [(ngModel)]="title" required maxlength="200" />
            </label>
            <app-composer [(value)]="body" [draftKey]="'thread:' + slug()" />
            <label
              >{{ t("tags.label") }}
              <input name="tags" [(ngModel)]="tagText" [placeholder]="t('tags.placeholder')" />
            </label>

            @if (pollOn()) {
              <fieldset class="poll-editor">
                <legend class="muted">{{ t("poll.title") }}</legend>
                <label
                  >{{ t("poll.question") }}
                  <input name="pollQuestion" [(ngModel)]="pollQuestion" maxlength="200" />
                </label>
                @for (o of pollOptions(); track $index; let i = $index) {
                  <div class="option-row">
                    <label class="sr-only" [attr.for]="'opt-' + i">{{
                      t("poll.option", { n: i + 1 })
                    }}</label>
                    <input
                      [id]="'opt-' + i"
                      [name]="'opt-' + i"
                      [ngModel]="o"
                      (ngModelChange)="setOption(i, $event)"
                      [placeholder]="t('poll.option', { n: i + 1 })"
                      maxlength="120"
                    />
                    @if (pollOptions().length > 2) {
                      <button
                        type="button"
                        class="secondary"
                        [attr.aria-label]="t('poll.removeOption', { n: i + 1 })"
                        (click)="removeOption(i)"
                      >
                        ✕
                      </button>
                    }
                  </div>
                }
                <div class="actions">
                  @if (pollOptions().length < 10) {
                    <button type="button" class="secondary" (click)="addOption()">
                      {{ t("poll.addOption") }}
                    </button>
                  }
                  <label class="check">
                    <input type="checkbox" name="pollMultiple" [(ngModel)]="pollMultiple" />
                    {{ t("poll.allowMultiple") }}
                  </label>
                  <button type="button" class="link" (click)="pollOn.set(false)">
                    {{ t("poll.remove") }}
                  </button>
                </div>
              </fieldset>
            } @else {
              <button type="button" class="link" (click)="pollOn.set(true)">
                + {{ t("poll.add") }}
              </button>
            }

            @if (auth.needsVerification()) {
              <p class="muted">{{ t("composer.verify") }}</p>
              <app-turnstile [siteKey]="auth.config()!.turnstileSiteKey!" [(token)]="token" />
            }
            @if (error()) {
              <p class="error" role="alert">{{ error() }}</p>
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
            <a class="button" routerLink="/signin">{{ t("app.signIn") }}</a>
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
  readonly #nav = inject(Nav);
  readonly slug = input.required<string>();
  /** Query parameter: only threads with this tag. */
  readonly tag = input<string>();

  protected readonly board = signal<Board | null>(null);
  protected readonly pinned = signal<Thread[]>([]);
  protected readonly threads = signal<Thread[]>([]);
  protected readonly tags = signal<TagCount[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loadError = signal("");
  protected readonly loadingMore = signal(false);

  protected title = "";
  protected tagText = "";
  protected readonly body = signal("");
  protected readonly token = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly pollOn = signal(false);
  protected pollQuestion = "";
  protected readonly pollOptions = signal(["", ""]);
  protected pollMultiple = false;
  private readonly turnstile = viewChild(Turnstile);

  constructor() {
    pageTitle(() => this.board()?.name);
    // Reload when the board or tag changes, or the user signs in/out (read state depends on it).
    effect(() => {
      const slug = this.slug();
      const tag = this.tag();
      this.auth.user();
      untracked(() => void this.#load(slug, tag));
    });
  }

  async #load(slug: string, tag?: string) {
    this.loadError.set("");
    try {
      const page = await this.#api.board(slug, null, tag);
      this.board.set(page.board);
      this.#nav.board.set(page.board.slug);
      this.pinned.set(page.pinned);
      this.threads.set(page.threads);
      this.tags.set(page.tags);
      this.nextCursor.set(page.nextCursor);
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

  protected async markRead() {
    await this.#api.markBoardRead(this.slug());
    this.auth.refreshMe();
    await this.#load(this.slug(), this.tag());
  }

  protected async loadMore() {
    this.loadingMore.set(true);
    try {
      const page = await this.#api.board(this.slug(), this.nextCursor(), this.tag());
      this.threads.update((list) => [...list, ...page.threads]);
      this.nextCursor.set(page.nextCursor);
    } catch (err) {
      this.loadError.set(errorMessage(err));
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected setOption(i: number, value: string) {
    this.pollOptions.update((list) => list.map((o, j) => (j === i ? value : o)));
  }

  protected addOption() {
    this.pollOptions.update((list) => [...list, ""]);
  }

  protected removeOption(i: number) {
    this.pollOptions.update((list) => list.filter((_, j) => j !== i));
  }

  protected async create() {
    this.busy.set(true);
    this.error.set("");
    try {
      const thread = await this.#api.createThread(this.slug(), {
        title: this.title.trim(),
        body: this.body().trim(),
        turnstileToken: this.token() || undefined,
        tags: parseTags(this.tagText),
        poll: this.pollOn()
          ? {
              question: this.pollQuestion.trim(),
              options: this.pollOptions()
                .map((o) => o.trim())
                .filter(Boolean),
              multiple: this.pollMultiple,
            }
          : undefined,
      });
      this.body.set("");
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
