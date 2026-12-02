import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import type { Board } from "../models";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-boards-page",
  imports: [RouterLink, FormsModule],
  template: `
    <div class="page-head">
      <h1>{{ t("boards.title") }}</h1>
      @if (auth.isAdmin() && boards.hasValue()) {
        <button type="button" class="secondary" (click)="managing.set(!managing())">
          {{ managing() ? t("common.cancel") : t("boards.manage") }}
        </button>
      }
    </div>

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
          @if (createError()) {
            <p class="error">{{ createError() }}</p>
          }
          <button type="submit" [disabled]="busy()">{{ t("boards.createButton") }}</button>
        </form>
      </details>
    }
  `,
})
export class BoardsPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  readonly #router = inject(Router);
  protected readonly boards = this.#api.boards();

  protected name = "";
  protected slug = "";
  protected description = "";
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly createError = signal("");

  protected readonly managing = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected editName = "";
  protected editDescription = "";

  constructor() {
    pageTitle(() => this.t("boards.title"));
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
    this.editing.set(board.slug);
  }

  protected saveEdit(board: Board) {
    return this.#act(async () => {
      const updated = await this.#api.updateBoard(board.slug, {
        name: this.editName.trim(),
        description: this.editDescription.trim(),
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
      });
      await this.#router.navigate(["/b", board.slug]);
    } catch (err) {
      this.createError.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
