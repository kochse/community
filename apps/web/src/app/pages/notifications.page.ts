import { Component, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-notifications-page",
  imports: [RouterLink, TimeAgoPipe, Avatar],
  template: `
    <nav class="crumbs">
      <a routerLink="/">{{ t("common.boards") }}</a>
    </nav>
    <div class="page-head">
      <h1>{{ t("notifications.title") }}</h1>
      @if (auth.unreadNotifications()) {
        <button type="button" class="secondary" (click)="markAllRead()">
          {{ t("notifications.markAll") }}
        </button>
      }
    </div>

    @if (!auth.user() && !auth.loading()) {
      <p class="muted">
        <button type="button" (click)="auth.signInWithGoogle()">{{ t("app.signIn") }}</button>
        {{ t("notifications.signIn") }}
      </p>
    } @else if (list.isLoading() && !list.hasValue()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else if (list.error()) {
      <p class="error">{{ t("notifications.loadError") }}</p>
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
                  <span class="dot"></span>
                }
                <strong>{{ n.actorName ?? t("notifications.someone") }}</strong>
                {{ n.kind === "mention" ? t("notifications.mention") : t("notifications.reply") }}
                <strong>{{ n.threadTitle }}</strong>
                <div class="muted">{{ n.createdAt | timeAgo }}</div>
              </div>
            </a>
          </li>
        } @empty {
          <li class="muted">{{ t("notifications.empty") }}</li>
        }
      </ul>
    }
  `,
})
export class NotificationsPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  protected readonly list = this.#api.notifications();

  constructor() {
    pageTitle(() => this.t("notifications.title"));
  }

  protected async markAllRead() {
    await this.#api.markNotificationsRead();
    this.list.reload();
    this.auth.refreshMe();
  }
}
