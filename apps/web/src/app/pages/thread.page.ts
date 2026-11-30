import { Component, inject, input, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { TimeAgoPipe } from "../time-ago.pipe";

@Component({
  selector: "app-thread-page",
  imports: [RouterLink, FormsModule, TimeAgoPipe],
  template: `
    @if (data.isLoading() && !data.hasValue()) {
      <p class="muted">Loading…</p>
    } @else if (data.error()) {
      <nav class="crumbs"><a routerLink="/">Boards</a></nav>
      <p class="error">Thread not found.</p>
    } @else if (data.value(); as d) {
      <nav class="crumbs">
        <a routerLink="/">Boards</a> / <a [routerLink]="['/b', d.board.slug]">{{ d.board.name }}</a>
      </nav>
      <h1>{{ d.thread.title }}</h1>

      <ol class="posts">
        @for (p of d.posts; track p.id; let i = $index) {
          <li class="card post">
            <header class="muted post-header">
              @if (p.authorImage) {
                <img class="avatar" [src]="p.authorImage" alt="" referrerpolicy="no-referrer" />
              } @else {
                <span class="avatar placeholder">{{ p.author.charAt(0).toUpperCase() }}</span>
              }
              <span>
                <strong>{{ p.author }}</strong> · {{ p.createdAt | timeAgo }} · #{{ i + 1 }}
              </span>
            </header>
            <p class="body">{{ p.body }}</p>
          </li>
        }
      </ol>

      <section class="card">
        <h2>Reply</h2>
        @if (auth.user()) {
          <form (ngSubmit)="reply()" class="form">
            <label
              >Message <textarea name="body" [(ngModel)]="body" required rows="4"></textarea>
            </label>
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button type="submit" [disabled]="busy()">Post reply</button>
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
export class ThreadPage {
  protected readonly api = inject(Api);
  protected readonly auth = inject(Auth);
  readonly id = input.required<string>();
  protected readonly data = this.api.thread(this.id);

  protected body = "";
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected async reply() {
    this.busy.set(true);
    this.error.set("");
    try {
      await this.api.createPost(this.id(), {
        body: this.body.trim(),
      });
      this.body = "";
      this.data.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
