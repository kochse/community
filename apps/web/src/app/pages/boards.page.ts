import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";

@Component({
  selector: "app-boards-page",
  imports: [RouterLink, FormsModule],
  template: `
    <h1>Boards</h1>

    @if (boards.isLoading()) {
      <p class="muted">Loading…</p>
    } @else if (boards.error()) {
      <p class="error">Could not load boards.</p>
    } @else {
      <ul class="list">
        @for (b of boards.value() ?? []; track b.id) {
          <li>
            <a [routerLink]="['/b', b.slug]" class="row">
              <div>
                <strong>{{ b.name }}</strong>
                <div class="muted">{{ b.description }}</div>
              </div>
              <span class="pill">{{ b.threadCount }} threads</span>
            </a>
          </li>
        } @empty {
          <li class="muted">No boards yet.</li>
        }
      </ul>
    }

    <details class="card">
      <summary>Create a board</summary>
      @if (auth.user()) {
        <form (ngSubmit)="create()" class="form">
          <label>Name <input name="name" [(ngModel)]="name" required maxlength="80" /></label>
          <label
            >Slug
            <input
              name="slug"
              [(ngModel)]="slug"
              required
              pattern="[a-z0-9][a-z0-9-]{1,39}"
              placeholder="my-board"
            />
          </label>
          <label>Description <input name="description" [(ngModel)]="description" /></label>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <button type="submit" [disabled]="busy()">Create board</button>
        </form>
      } @else {
        <p class="muted">
          <button type="button" (click)="auth.signInWithGoogle()">Sign in with Google</button>
          to create a board.
        </p>
      }
    </details>
  `,
})
export class BoardsPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  readonly #router = inject(Router);
  protected readonly boards = this.#api.boards();

  protected name = "";
  protected slug = "";
  protected description = "";
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected async create() {
    this.busy.set(true);
    this.error.set("");
    try {
      const board = await this.#api.createBoard({
        name: this.name.trim(),
        slug: this.slug.trim(),
        description: this.description.trim(),
      });
      await this.#router.navigate(["/b", board.slug]);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
