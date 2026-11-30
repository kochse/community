import { Component, inject } from "@angular/core";
import { RouterLink, RouterOutlet } from "@angular/router";
import { Auth } from "./auth.service";

@Component({
  selector: "app-root",
  imports: [RouterOutlet, RouterLink],
  template: `
    <header class="top">
      <a routerLink="/" class="brand">◆ Community</a>
      <div class="account">
        @if (auth.user(); as user) {
          <a routerLink="/profile" class="account-link">
            @if (user.image) {
              <img class="avatar" [src]="user.image" alt="" referrerpolicy="no-referrer" />
            } @else {
              <span class="avatar placeholder">{{ user.name.charAt(0).toUpperCase() }}</span>
            }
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
}
