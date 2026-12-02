import { Component, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { Auth } from "../auth.service";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";

@Component({
  selector: "app-notifications-page",
  imports: [RouterLink, TimeAgoPipe, Avatar],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>
    <div class="page-head">
      <h1>Notifications</h1>
      @if (auth.unreadNotifications()) {
        <button type="button" class="secondary" (click)="markAllRead()">Mark all read</button>
      }
    </div>

    @if (!auth.user() && !auth.loading()) {
      <p class="muted">
        <button type="button" (click)="auth.signInWithGoogle()">Sign in with Google</button>
        to see your notifications.
      </p>
    } @else if (list.isLoading() && !list.hasValue()) {
      <p class="muted">Loading…</p>
    } @else if (list.error()) {
      <p class="error">Could not load notifications.</p>
    } @else {
      <ul class="list">
        @for (n of list.value() ?? []; track n.id) {
          <li>
            <a
              class="row"
              [class.unread]="!n.readAt"
              [routerLink]="['/t', n.threadId]"
              [fragment]="n.postId ? 'p-' + n.postId : undefined"
            >
              <app-avatar [name]="n.actorName ?? '?'" [image]="n.actorImage" />
              <div class="row-main">
                @if (!n.readAt) {
                  <span class="dot" aria-label="Unread"></span>
                }
                <strong>{{ n.actorName ?? "Someone" }}</strong>
                {{ n.kind === "mention" ? "mentioned you in" : "replied to" }}
                <strong>{{ n.threadTitle }}</strong>
                <div class="muted">{{ n.createdAt | timeAgo }}</div>
              </div>
            </a>
          </li>
        } @empty {
          <li class="muted">
            Nothing yet. You'll hear about replies to your threads and mentions.
          </li>
        }
      </ul>
    }
  `,
})
export class NotificationsPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly list = this.#api.notifications();

  protected async markAllRead() {
    await this.#api.markNotificationsRead();
    this.list.reload();
    this.auth.refreshMe();
  }
}
