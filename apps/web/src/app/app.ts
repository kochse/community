import { Component, ElementRef, effect, inject, signal, viewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink, RouterOutlet } from "@angular/router";
import { Api } from "./api.service";
import { Auth } from "./auth.service";
import { I18n, LANGS, type Lang } from "./i18n";
import { Nav } from "./nav.service";
import { Theme, type ThemeChoice } from "./theme.service";
import { Avatar } from "./ui/avatar";
import { CommandPalette } from "./ui/command-palette";
import { Icon } from "./ui/icon";

@Component({
  selector: "app-root",
  imports: [RouterOutlet, RouterLink, FormsModule, Avatar, Icon, CommandPalette],
  host: { "(document:keydown)": "shortcut($event)" },
  template: `
    <a class="sr-only" href="#main">{{ t("app.skip") }}</a>
    <header class="top">
      <div class="top-inner">
        <a routerLink="/" class="brand" [attr.aria-label]="t('app.home')">
          <span class="brand-mark" aria-hidden="true">&gt;_</span>
          <span class="brand-text">community</span>
        </a>
        <form class="search" role="search" (ngSubmit)="search()">
          <app-icon name="search" [size]="16" />
          <label class="sr-only" for="site-search">{{ t("app.search") }}</label>
          <input
            #searchBox
            id="site-search"
            type="search"
            name="q"
            [(ngModel)]="query"
            [placeholder]="t('app.search')"
          />
          <kbd aria-hidden="true">/</kbd>
        </form>
        <button
          type="button"
          class="kbd-btn"
          [title]="t('app.commandPalette')"
          (click)="paletteOpen.set(true)"
        >
          <span class="sr-only">{{ t("app.commandPalette") }} </span>⌘K
        </button>
        <span class="spacer"></span>
        <div class="account">
          <button
            type="button"
            class="icon-button"
            [attr.aria-label]="theme.effective() === 'dark' ? t('app.toLight') : t('app.toDark')"
            [title]="theme.effective() === 'dark' ? t('app.toLight') : t('app.toDark')"
            (click)="theme.toggle()"
          >
            <app-icon [name]="theme.effective() === 'dark' ? 'sun' : 'moon'" />
          </button>
          @if (auth.user(); as user) {
            @if (auth.isModerator()) {
              <a routerLink="/mod" class="icon-button" [attr.aria-label]="t('app.moderation')">
                <app-icon name="shield" />
              </a>
            }
            <a
              routerLink="/messages"
              class="icon-button"
              [attr.aria-label]="t('app.messages', { n: auth.unreadMessages() })"
            >
              <app-icon name="message" />
              @if (auth.unreadMessages()) {
                <span class="badge" aria-hidden="true">{{ auth.unreadMessages() }}</span>
              }
            </a>
            <a
              routerLink="/notifications"
              class="icon-button"
              [attr.aria-label]="t('app.notifications', { n: auth.unreadNotifications() })"
            >
              <app-icon name="bell" />
              @if (auth.unreadNotifications()) {
                <span class="badge" aria-hidden="true">{{ auth.unreadNotifications() }}</span>
              }
            </a>
            <a routerLink="/profile" class="account-link" [title]="t('app.profile')">
              <app-avatar [name]="user.name" [image]="user.image" />
              <span class="account-name">{{ user.name }}</span>
            </a>
          } @else if (!auth.loading()) {
            <a class="button" routerLink="/signin">{{ t("app.signIn") }}</a>
          }
        </div>
      </div>
    </header>
    @if (auth.ban(); as ban) {
      <p class="banner" role="status">
        {{ t("app.banned", { until: ban.until ? i18n.date(ban.until) : "", reason: ban.reason }) }}
      </p>
    }
    <div class="shell">
      <aside class="sidebar" [attr.aria-label]="t('common.boards')">
        <p class="sidebar-label" aria-hidden="true">// boards</p>
        <nav [attr.aria-label]="t('common.boards')">
          @for (b of boards.value() ?? []; track b.id) {
            <a
              [routerLink]="['/b', b.slug]"
              [class.active]="nav.board() === b.slug"
              [attr.aria-current]="nav.board() === b.slug ? 'page' : null"
            >
              <span># {{ b.slug }}</span>
              <span class="count">{{ b.threadCount }}</span>
            </a>
          }
        </nav>
        @if (auth.user()) {
          <p class="sidebar-label" aria-hidden="true">// {{ t("app.you") }}</p>
          <nav [attr.aria-label]="t('app.you')">
            <a routerLink="/notifications"
              ><span>{{ t("notifications.title") }}</span
              ><span class="count">{{ auth.unreadNotifications() || "" }}</span></a
            >
            <a routerLink="/messages"
              ><span>{{ t("messages.title") }}</span
              ><span class="count">{{ auth.unreadMessages() || "" }}</span></a
            >
            <a routerLink="/bookmarks"
              ><span>{{ t("bookmarks.title") }}</span></a
            >
            <a routerLink="/profile"
              ><span>{{ t("profile.title") }}</span></a
            >
          </nav>
        }
      </aside>
      <main id="main" class="content">
        <router-outlet />
      </main>
    </div>
    <footer class="footer">
      <label>
        {{ t("app.theme") }}
        <select [ngModel]="theme.choice()" (ngModelChange)="setTheme($event)" name="theme">
          <option value="system">{{ t("app.themeSystem") }}</option>
          <option value="dark">{{ t("app.themeDark") }}</option>
          <option value="light">{{ t("app.themeLight") }}</option>
        </select>
      </label>
      <label>
        {{ t("app.language") }}
        <select [ngModel]="i18n.lang()" (ngModelChange)="setLang($event)" name="lang">
          @for (l of langs; track l.code) {
            <option [value]="l.code">{{ l.label }}</option>
          }
        </select>
      </label>
      <a href="/feed.xml" class="footer-link" target="_blank" rel="noopener">{{ t("app.rss") }}</a>
      <a href="/api/docs" class="footer-link" target="_blank" rel="noopener">{{
        t("app.apiDocs")
      }}</a>
    </footer>
    <app-command-palette [(open)]="paletteOpen" [boards]="boards.value() ?? []" />
  `,
})
export class App {
  protected readonly auth = inject(Auth);
  protected readonly i18n = inject(I18n);
  protected readonly theme = inject(Theme);
  protected readonly nav = inject(Nav);
  protected readonly t = this.i18n.t;
  protected readonly langs = LANGS;
  protected readonly boards = inject(Api).boards();
  readonly #router = inject(Router);
  private readonly searchBox = viewChild.required<ElementRef<HTMLInputElement>>("searchBox");
  protected query = "";
  protected readonly paletteOpen = signal(false);

  constructor() {
    // New members confirm the house rules first.
    effect(() => {
      const me = this.auth.me();
      if (me && !me.onboarded && !location.pathname.startsWith("/welcome")) {
        // The first navigation may not have finished yet: remember the address bar's page.
        if (!location.pathname.startsWith("/signin")) {
          this.nav.returnTo.set(location.pathname + location.search);
        }
        void this.#router.navigate(["/welcome"]);
      }
    });
  }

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

  /** "Cmd/Ctrl+K" opens the command palette; "/" focuses the search box. */
  protected shortcut(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      this.paletteOpen.update((v) => !v);
      return;
    }
    const target = event.target as HTMLElement;
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (target.closest("input, textarea, select, [contenteditable]")) return;
    event.preventDefault();
    this.searchBox().nativeElement.focus();
  }

  protected setLang(lang: Lang) {
    this.i18n.setLang(lang);
  }

  protected setTheme(choice: ThemeChoice) {
    this.theme.set(choice);
  }
}
