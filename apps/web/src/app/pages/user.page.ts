import { Component, inject, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { ThreadRow } from "../ui/thread-row";

@Component({
  selector: "app-user-page",
  imports: [RouterLink, TimeAgoPipe, Avatar, ThreadRow],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>

    @if (profile.isLoading() && !profile.hasValue()) {
      <p class="muted">Loading…</p>
    } @else if (profile.error()) {
      <p class="error">User not found.</p>
    } @else if (profile.value(); as p) {
      <header class="profile-header">
        <app-avatar [name]="p.user.name" [image]="p.user.image" size="lg" />
        <div class="profile-title">
          <h1>
            {{ p.user.name }}
            @if (p.user.role !== "member") {
              <span class="tag role">{{ p.user.role }}</span>
            }
          </h1>
          <p class="muted">
            &#64;{{ p.user.handle }} · joined {{ p.user.createdAt | timeAgo }} ·
            {{ p.threadCount }} threads · {{ p.postCount }} posts
          </p>
          @if (auth.user()?.id === p.user.id) {
            <p><a routerLink="/profile">Edit your profile</a></p>
          }
        </div>
      </header>

      @if (auth.isAdmin() && p.user.role !== "admin") {
        <section class="card">
          <h2>Role</h2>
          <p class="muted">
            Moderators can pin, lock, edit and delete any post, and handle reports.
          </p>
          <button
            type="button"
            [disabled]="busy()"
            (click)="setRole(p.user.id, p.user.role === 'moderator' ? 'member' : 'moderator')"
          >
            {{ p.user.role === "moderator" ? "Remove moderator" : "Make moderator" }}
          </button>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
        </section>
      }

      <h2>Recent threads</h2>
      <ul class="list">
        @for (t of p.threads; track t.id) {
          <li><app-thread-row [thread]="t" [signedIn]="!!auth.user()" /></li>
        } @empty {
          <li class="muted">No threads yet.</li>
        }
      </ul>

      <h2>Recent posts</h2>
      <ul class="list">
        @for (post of p.posts; track post.postId) {
          <li>
            <a class="row" [routerLink]="['/t', post.threadId]" [fragment]="'p-' + post.postId">
              <div class="row-main">
                <strong>{{ post.threadTitle }}</strong>
                <div class="excerpt">{{ post.excerpt }}</div>
                <div class="muted">in {{ post.boardName }} · {{ post.createdAt | timeAgo }}</div>
              </div>
            </a>
          </li>
        } @empty {
          <li class="muted">No posts yet.</li>
        }
      </ul>
    }
  `,
})
export class UserPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  readonly id = input.required<string>();
  protected readonly profile = this.#api.user(this.id);
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected async setRole(userId: string, role: "member" | "moderator") {
    this.busy.set(true);
    this.error.set("");
    try {
      await this.#api.setRole(userId, role);
      this.profile.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
