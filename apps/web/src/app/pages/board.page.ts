import { Component, effect, inject, input, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import type { Board, Thread } from "../models";
import { Composer } from "../ui/composer";
import { ThreadRow } from "../ui/thread-row";

@Component({
  selector: "app-board-page",
  imports: [RouterLink, FormsModule, ThreadRow, Composer],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>

    @if (loadError()) {
      <p class="error">{{ loadError() }}</p>
    } @else if (!board()) {
      <p class="muted">Loading…</p>
    } @else {
      @let b = board()!;
      <h1>{{ b.name }}</h1>
      <p class="muted">{{ b.description }}</p>

      <ul class="list">
        @for (t of pinned(); track t.id) {
          <li><app-thread-row [thread]="t" [signedIn]="!!auth.user()" /></li>
        }
        @for (t of threads(); track t.id) {
          <li><app-thread-row [thread]="t" [signedIn]="!!auth.user()" /></li>
        } @empty {
          @if (!pinned().length) {
            <li class="muted">No threads yet — start the first one.</li>
          }
        }
      </ul>
      @if (nextCursor()) {
        <button type="button" class="secondary" (click)="loadMore()" [disabled]="loadingMore()">
          {{ loadingMore() ? "Loading…" : "Load more threads" }}
        </button>
      }

      <section class="card">
        <h2>New thread</h2>
        @if (auth.user()) {
          <form (ngSubmit)="create()" class="form">
            <label>Title <input name="title" [(ngModel)]="title" required maxlength="200" /></label>
            <app-composer [(value)]="body" />
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button type="submit" [disabled]="busy() || !title.trim() || !body().trim()">
              Post thread
            </button>
          </form>
        } @else {
          <p class="muted">
            <button type="button" (click)="auth.signInWithGoogle()">Sign in with Google</button>
            to post.
          </p>
        }
      </section>
    }
  `,
})
export class BoardPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  readonly #router = inject(Router);
  readonly slug = input.required<string>();

  protected readonly board = signal<Board | null>(null);
  protected readonly pinned = signal<Thread[]>([]);
  protected readonly threads = signal<Thread[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loadError = signal("");
  protected readonly loadingMore = signal(false);

  protected title = "";
  protected readonly body = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  constructor() {
    // Reload when the board changes or the user signs in/out (read state depends on it).
    effect(() => {
      const slug = this.slug();
      this.auth.user();
      void this.#load(slug);
    });
  }

  async #load(slug: string) {
    this.loadError.set("");
    try {
      const page = await this.#api.board(slug);
      this.board.set(page.board);
      this.pinned.set(page.pinned);
      this.threads.set(page.threads);
      this.nextCursor.set(page.nextCursor);
    } catch (err) {
      this.loadError.set(errorMessage(err));
    }
  }

  protected async loadMore() {
    this.loadingMore.set(true);
    try {
      const page = await this.#api.board(this.slug(), this.nextCursor());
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
      const thread = await this.#api.createThread(this.slug(), {
        title: this.title.trim(),
        body: this.body().trim(),
      });
      await this.#router.navigate(["/t", thread.id]);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
