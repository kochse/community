import { Component, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import { ThreadRow } from "../ui/thread-row";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-bookmarks-page",
  imports: [RouterLink, ThreadRow],
  template: `
    <nav class="crumbs"><a routerLink="/">boards</a> / bookmarks</nav>
    <h1>{{ t("bookmarks.title") }}</h1>
    @if (!auth.user() && !auth.loading()) {
      <p class="muted">
        <a class="button" routerLink="/signin">{{ t("app.signIn") }}</a>
      </p>
    } @else if (list.isLoading() && !list.hasValue()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else {
      <ul class="list">
        @for (th of list.value() ?? []; track th.id) {
          <li><app-thread-row [thread]="th" [signedIn]="true" /></li>
        } @empty {
          <li class="muted">{{ t("bookmarks.empty") }}</li>
        }
      </ul>
    }
  `,
})
export class BookmarksPage {
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  protected readonly list = inject(Api).bookmarks();

  constructor() {
    pageTitle(() => this.t("bookmarks.title"));
  }
}
