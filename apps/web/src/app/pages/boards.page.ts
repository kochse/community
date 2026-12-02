import { Component, effect, inject, input, signal, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import type { Board, FeedFilter, FeedThread } from "../models";
import { ThreadRow } from "../ui/thread-row";
import { pageTitle } from "../ui/title";

type HomeTab = "boards" | FeedFilter;

@Component({
  selector: "app-boards-page",
  imports: [RouterLink, FormsModule, ThreadRow],
  template: `
    <div class="page-head">
      <h1>{{ t("boards.title") }}</h1>
      <div class="actions">
        @if (activeTab() === "boards" && auth.isAdmin() && boards.hasValue()) {
          <button type="button" class="secondary" (click)="managing.set(!managing())">
            {{ managing() ? t("common.cancel") : t("boards.manage") }}
          </button>
        }
      </div>
    </div>

    <div class="home-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        [attr.aria-selected]="activeTab() === 'boards'"
        [class.active]="activeTab() === 'boards'"
        (click)="selectTab('boards')"
      >
        {{ t("feed.boards") }}
      </button>
      <button
        type="button"
        role="tab"
        [attr.aria-selected]="activeTab() === 'active'"
        [class.active]="activeTab() === 'active'"
        (click)="selectTab('active')"
      >
        {{ t("feed.active") }}
      </button>
      <button
        type="button"
        role="tab"
        [attr.aria-selected]="activeTab() === 'unsolved'"
        [class.active]="activeTab() === 'unsolved'"
        (click)="selectTab('unsolved')"
      >
        {{ t("feed.unsolved") }}
      </button>
      @if (auth.user()) {
        <button
          type="button"
          role="tab"
          [attr.aria-selected]="activeTab() === 'following'"
          [class.active]="activeTab() === 'following'"
          (click)="selectTab('following')"
        >
          {{ t("feed.following") }}
        </button>
      }
    </div>

    @if (activeTag()) {
      <div class="filters">
        <span class="chip">
          {{ t("feed.tagFilter", { tag: activeTag()! }) }}
          <button
            type="button"
            class="link"
            [attr.aria-label]="t('feed.clearTag')"
            (click)="selectTag(null)"
          >
            ✕
          </button>
        </span>
      </div>
    } @else if (popularTags.value()?.length) {
      <div class="tag-bar">
        @for (tg of popularTags.value()!.slice(0, 12); track tg.tag) {
          <button type="button" class="tag topic" (click)="selectTag(tg.tag)">
            #{{ tg.tag }} <span class="muted">{{ tg.count }}</span>
          </button>
        }
      </div>
    }

    @if (activeTab() === "boards") {
      @if (boards.isLoading() && !boards.hasValue()) {
        <p class="muted">{{ t("common.loading") }}</p>
      } @else if (boards.error()) {
        <p class="error">{{ t("boards.loadError") }}</p>
      } @else {
        @if (error()) {
          <p class="error">{{ error() }}</p>
        }
        <ul class="list">
          @for (b of boards.value() ?? []; track b.id; let first = $first; let last = $last) {
            <li>
              @if (managing()) {
                @if (editing() === b.slug) {
                  <form class="form board-edit" (ngSubmit)="saveEdit(b)">
                    <label
                      >{{ t("boards.name") }}
                      <input name="name" [(ngModel)]="editName" required maxlength="80" />
                    </label>
                    <label
                      >{{ t("boards.description") }}
                      <input name="description" [(ngModel)]="editDescription" />
                    </label>
                    <label
                      >{{ t("board.template") }}
                      <textarea
                        name="template"
                        rows="3"
                        [(ngModel)]="editTemplate"
                        [placeholder]="t('board.templatePlaceholder')"
                      ></textarea>
                    </label>
                    <div class="actions">
                      <button type="submit" [disabled]="!editName.trim()">
                        {{ t("common.save") }}
                      </button>
                      <button type="button" class="secondary" (click)="editing.set(null)">
                        {{ t("common.cancel") }}
                      </button>
                    </div>
                  </form>
                } @else {
                  <div class="row">
                    <div class="row-main">
                      <strong>{{ b.name }}</strong>
                      <div class="muted">{{ b.description }}</div>
                    </div>
                    <div class="actions board-tools">
                      <button
                        type="button"
                        class="link"
                        [disabled]="first || busy()"
                        [attr.aria-label]="t('boards.moveUp')"
                        (click)="move(b, -1)"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="link"
                        [disabled]="last || busy()"
                        [attr.aria-label]="t('boards.moveDown')"
                        (click)="move(b, 1)"
                      >
                        ↓
                      </button>
                      <button type="button" class="link" (click)="startEdit(b)">
                        {{ t("common.edit") }}
                      </button>
                      <button type="button" class="link danger" (click)="remove(b)">
                        {{ t("common.delete") }}
                      </button>
                    </div>
                  </div>
                }
              } @else {
                <a [routerLink]="['/b', b.slug]" class="row">
                  <div>
                    <strong>{{ b.name }}</strong>
                    <div class="muted">{{ b.description }}</div>
                  </div>
                  <span class="pill">{{ t("common.threads", { n: b.threadCount }) }}</span>
                </a>
              }
            </li>
          } @empty {
            <li class="muted">{{ t("boards.empty") }}</li>
          }
        </ul>
      }

      @if (auth.isAdmin()) {
        <details class="card">
          <summary>{{ t("boards.create") }}</summary>
          <form (ngSubmit)="create()" class="form">
            <label
              >{{ t("boards.name") }}
              <input name="name" [(ngModel)]="name" required maxlength="80" />
            </label>
            <label
              >{{ t("boards.slug") }}
              <input
                name="slug"
                [(ngModel)]="slug"
                required
                pattern="[a-z0-9][a-z0-9-]{1,39}"
                placeholder="my-board"
              />
            </label>
            <label
              >{{ t("boards.description") }} <input name="description" [(ngModel)]="description"
            /></label>
            <label
              >{{ t("board.template") }}
              <textarea
                name="template"
                rows="3"
                [(ngModel)]="template"
                [placeholder]="t('board.templatePlaceholder')"
              ></textarea>
            </label>
            @if (createError()) {
              <p class="error">{{ createError() }}</p>
            }
            <button type="submit" [disabled]="busy()">{{ t("boards.createButton") }}</button>
          </form>
        </details>
      }
    } @else {
      @if (feedError()) {
        <p class="error">{{ feedError() }}</p>
      } @else if (feedLoading() && !feedItems().length) {
        <p class="muted">{{ t("common.loading") }}</p>
      } @else {
        <ul class="list">
          @for (item of feedItems(); track item.thread.id) {
            <li>
              <app-thread-row
                [thread]="item.thread"
                [boardName]="item.boardName"
                [signedIn]="!!auth.user()"
              />
            </li>
          } @empty {
            <li class="muted">{{ t("feed.empty") }}</li>
          }
        </ul>
        @if (feedCursor()) {
          <button
            type="button"
            class="secondary"
            (click)="loadMoreFeed()"
            [disabled]="loadingMoreFeed()"
          >
            {{ loadingMoreFeed() ? t("common.loading") : t("board.loadMore") }}
          </button>
        }
      }
    }
  `,
})
export class BoardsPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  readonly #router = inject(Router);
  protected readonly boards = this.#api.boards();
  protected readonly popularTags = this.#api.tags();

  // Optional query params (?tab=active|unsolved|following&tag=...)
  readonly tab = input<string>();
  readonly tag = input<string>();

  protected readonly activeTab = signal<HomeTab>("boards");
  protected readonly activeTag = signal<string | null>(null);
  protected readonly feedItems = signal<FeedThread[]>([]);
  protected readonly feedCursor = signal<string | null>(null);
  protected readonly feedLoading = signal(false);
  protected readonly loadingMoreFeed = signal(false);
  protected readonly feedError = signal("");

  protected name = "";
  protected slug = "";
  protected description = "";
  protected template = "";
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly createError = signal("");

  protected readonly managing = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected editName = "";
  protected editDescription = "";
  protected editTemplate = "";

  constructor() {
    pageTitle(() => this.t("boards.title"));
    effect(() => {
      const qTab = this.tab();
      const qTag = this.tag() ?? null;
      this.activeTag.set(qTag);
      if (qTab === "active" || qTab === "unsolved" || qTab === "following") {
        this.activeTab.set(qTab);
      } else if (qTag) {
        this.activeTab.set("active");
      } else {
        this.activeTab.set("boards");
      }
    });
    effect(() => {
      const currentTab = this.activeTab();
      const currentTag = this.activeTag();
      this.auth.user();
      if (currentTab === "boards") return;
      untracked(() => void this.#loadFeed(currentTab, currentTag));
    });
  }

  protected selectTab(tab: HomeTab) {
    this.managing.set(false);
    void this.#router.navigate([], {
      queryParams: {
        tab: tab === "boards" ? null : tab,
        tag: tab === "boards" ? null : this.activeTag(),
      },
      queryParamsHandling: "merge",
    });
  }

  protected selectTag(tag: string | null) {
    const tab = this.activeTab() === "boards" && tag ? "active" : this.activeTab();
    void this.#router.navigate([], {
      queryParams: { tab: tab === "boards" ? null : tab, tag },
      queryParamsHandling: "merge",
    });
  }

  async #loadFeed(filter: FeedFilter, tag: string | null) {
    this.feedLoading.set(true);
    this.feedError.set("");
    try {
      const page = await this.#api.feed({ filter, tag });
      this.feedItems.set(page.items);
      this.feedCursor.set(page.nextCursor);
    } catch (err) {
      this.feedError.set(errorMessage(err));
    } finally {
      this.feedLoading.set(false);
    }
  }

  protected async loadMoreFeed() {
    const tab = this.activeTab();
    if (tab === "boards") return;
    this.loadingMoreFeed.set(true);
    try {
      const page = await this.#api.feed({
        filter: tab,
        tag: this.activeTag(),
        cursor: this.feedCursor(),
      });
      this.feedItems.update((list) => [...list, ...page.items]);
      this.feedCursor.set(page.nextCursor);
    } catch (err) {
      this.feedError.set(errorMessage(err));
    } finally {
      this.loadingMoreFeed.set(false);
    }
  }

  async #act(action: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set("");
    try {
      await action();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected move(board: Board, step: -1 | 1) {
    const slugs = (this.boards.value() ?? []).map((b) => b.slug);
    const i = slugs.indexOf(board.slug);
    [slugs[i], slugs[i + step]] = [slugs[i + step]!, slugs[i]!];
    return this.#act(async () => this.boards.set(await this.#api.reorderBoards(slugs)));
  }

  protected startEdit(board: Board) {
    this.editName = board.name;
    this.editDescription = board.description;
    this.editTemplate = board.template;
    this.editing.set(board.slug);
  }

  protected saveEdit(board: Board) {
    return this.#act(async () => {
      const updated = await this.#api.updateBoard(board.slug, {
        name: this.editName.trim(),
        description: this.editDescription.trim(),
        template: this.editTemplate,
      });
      this.boards.update((list) => list?.map((b) => (b.id === updated.id ? updated : b)));
      this.editing.set(null);
    });
  }

  protected remove(board: Board) {
    if (!confirm(this.t("boards.confirmDelete", { name: board.name, n: board.threadCount })))
      return;
    return this.#act(async () => {
      await this.#api.deleteBoard(board.slug);
      this.boards.update((list) => list?.filter((b) => b.id !== board.id));
    });
  }

  protected async create() {
    this.busy.set(true);
    this.createError.set("");
    try {
      const board = await this.#api.createBoard({
        name: this.name.trim(),
        slug: this.slug.trim(),
        description: this.description.trim(),
        template: this.template || undefined,
      });
      await this.#router.navigate(["/b", board.slug]);
    } catch (err) {
      this.createError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
