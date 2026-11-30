import { Component, inject, input, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { TimeAgoPipe } from "../time-ago.pipe";

@Component({
  selector: "app-board-page",
  imports: [RouterLink, FormsModule, TimeAgoPipe],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>

    @if (data.isLoading() && !data.hasValue()) {
      <p class="muted">Loading…</p>
    } @else if (data.error()) {
      <p class="error">Board not found.</p>
    } @else if (data.value(); as d) {
      <h1>{{ d.board.name }}</h1>
      <p class="muted">{{ d.board.description }}</p>

      <ul class="list">
        @for (t of d.threads; track t.id) {
          <li>
            <a [routerLink]="['/t', t.id]" class="row">
              @if (t.authorImage) {
                <img class="avatar" [src]="t.authorImage" alt="" referrerpolicy="no-referrer" />
              } @else {
                <span class="avatar placeholder">{{ t.author.charAt(0).toUpperCase() }}</span>
              }
              <div class="row-main">
                <strong>{{ t.title }}</strong>
                <div class="muted">by {{ t.author }} · last post {{ t.lastPostAt | timeAgo }}</div>
              </div>
              <span class="pill">{{ t.postCount }} posts</span>
            </a>
          </li>
        } @empty {
          <li class="muted">No threads yet — start the first one.</li>
        }
      </ul>

      <section class="card">
        <h2>New thread</h2>
        @if (auth.user()) {
          <form (ngSubmit)="create()" class="form">
            <label>Title <input name="title" [(ngModel)]="title" required maxlength="200" /></label>
            <label
              >Message <textarea name="body" [(ngModel)]="body" required rows="5"></textarea>
            </label>
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button type="submit" [disabled]="busy()">Post thread 123456</button>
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
  protected readonly api = inject(Api);
  protected readonly auth = inject(Auth);
  readonly #router = inject(Router);
  readonly slug = input.required<string>();
  protected readonly data = this.api.board(this.slug);

  protected title = "";
  protected body = "";
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected async create() {
    this.busy.set(true);
    this.error.set("");
    try {
      const thread = await this.api.createThread(this.slug(), {
        title: this.title.trim(),
        body: this.body.trim(),
      });
      await this.#router.navigate(["/t", thread.id]);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
