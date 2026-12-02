import { Component, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink, RouterOutlet } from "@angular/router";
import { Auth } from "./auth.service";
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
          placeholder="Search posts…"
          aria-label="Search posts"
        />
      </form>
      <div class="account">
        @if (auth.user(); as user) {
          @if (auth.isModerator()) {
            <a routerLink="/mod" class="icon-link" title="Moderation">🛡</a>
          }
          <a
            routerLink="/notifications"
            class="icon-link bell"
            [attr.aria-label]="'Notifications, ' + auth.unreadNotifications() + ' unread'"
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
          <button type="button" class="link" (click)="auth.signOut()">Sign out</button>
        } @else if (!auth.loading()) {
          <button type="button" (click)="auth.signInWithGoogle()">Sign in with Google</button>
        }
      </div>
    </header>
    <main class="container">
      <router-outlet />
    </main>
  `,
})
export class App {
  protected readonly auth = inject(Auth);
  readonly #router = inject(Router);
  protected query = "";

  protected search() {
    const q = this.query.trim();
    if (q) void this.#router.navigate(["/search"], { queryParams: { q } });
  }
}
