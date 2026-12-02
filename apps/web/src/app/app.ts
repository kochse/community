import { Component, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink, RouterOutlet } from "@angular/router";
import { Auth } from "./auth.service";
import { I18n, LANGS, type Lang } from "./i18n";
import { Avatar } from "./ui/avatar";

@Component({
  selector: "app-root",
  imports: [RouterOutlet, RouterLink, FormsModule, Avatar],
  template: `
    <header class="top">
      <a routerLink="/" class="brand">◆ Community</a>
      <form class="search" role="search" (ngSubmit)="search()">
        <input
          type="search"
          name="q"
          [(ngModel)]="query"
          [placeholder]="t('app.search')"
          [attr.aria-label]="t('app.search')"
        />
      </form>
      <div class="account">
        @if (auth.user(); as user) {
          @if (auth.isModerator()) {
            <a routerLink="/mod" class="icon-link" [title]="t('app.moderation')">🛡</a>
          }
          <a
            routerLink="/notifications"
            class="icon-link bell"
            [attr.aria-label]="t('app.notifications', { n: auth.unreadNotifications() })"
          >
            🔔
            @if (auth.unreadNotifications()) {
              <span class="badge">{{ auth.unreadNotifications() }}</span>
            }
          </a>
          <a routerLink="/profile" class="account-link">
            <app-avatar [name]="user.name" [image]="user.image" />
            <span class="account-name">{{ user.name }}</span>
          </a>
          <button type="button" class="link" (click)="auth.signOut()">
            {{ t("app.signOut") }}
          </button>
        } @else if (!auth.loading()) {
          <button type="button" (click)="auth.signInWithGoogle()">{{ t("app.signIn") }}</button>
        }
      </div>
    </header>
    @if (auth.ban(); as ban) {
      <p class="banner" role="status">
        {{ t("app.banned", { until: ban.until ? i18n.date(ban.until) : "", reason: ban.reason }) }}
      </p>
    }
    <main class="container">
      <router-outlet />
    </main>
    <footer class="footer container">
      <label>
        {{ t("app.language") }}
        <select [ngModel]="i18n.lang()" (ngModelChange)="setLang($event)" name="lang">
          @for (l of langs; track l.code) {
            <option [value]="l.code">{{ l.label }}</option>
          }
        </select>
      </label>
    </footer>
  `,
})
export class App {
  protected readonly auth = inject(Auth);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  protected readonly langs = LANGS;
  readonly #router = inject(Router);
  protected query = "";

  protected search() {
    const q = this.query.trim();
    if (!q) return;
    // On the search page, keep the active filters.
    const onSearch = this.#router.url.startsWith("/search");
    void this.#router.navigate(["/search"], {
      queryParams: { q },
      queryParamsHandling: onSearch ? "merge" : undefined,
    });
  }

  protected setLang(lang: Lang) {
    this.i18n.setLang(lang);
  }
}
