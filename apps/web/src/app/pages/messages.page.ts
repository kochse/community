import { Component, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-messages-page",
  imports: [RouterLink, TimeAgoPipe, Avatar],
  template: `
    <nav class="crumbs"><a routerLink="/">boards</a> / messages</nav>
    <h1>{{ t("messages.title") }}</h1>

    @if (!auth.user() && !auth.loading()) {
      <p class="muted">
        <button type="button" (click)="auth.signInWithGoogle()">{{ t("app.signIn") }}</button>
        {{ t("messages.signIn") }}
      </p>
    } @else if (list.isLoading() && !list.hasValue()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else if (list.error()) {
      <p class="error">{{ t("common.error") }}</p>
    } @else {
      <ul class="list">
        @for (c of list.value() ?? []; track c.id) {
          <li>
            <a class="row" [class.unread]="c.unread" [routerLink]="['/messages', c.id]">
              <app-avatar [name]="c.other?.name ?? '?'" [image]="c.other?.image" />
              <div class="row-main">
                <div class="thread-title">
                  @if (c.unread) {
                    <span class="dot"></span><span class="sr-only">{{ t("messages.unread") }}</span>
                  }
                  <strong>{{ c.other?.name ?? t("messages.deletedUser") }}</strong>
                  @if (c.other) {
                    <span class="muted mono">&#64;{{ c.other.handle }}</span>
                  }
                </div>
                <div class="excerpt">{{ c.lastMessage }}</div>
              </div>
              <span class="pill">{{ c.lastMessageAt | timeAgo }}</span>
            </a>
          </li>
        } @empty {
          <li class="muted">{{ t("messages.empty") }}</li>
        }
      </ul>
    }
  `,
})
export class MessagesPage {
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  protected readonly list = inject(Api).conversations();

  constructor() {
    pageTitle(() => this.t("messages.title"));
  }
}
