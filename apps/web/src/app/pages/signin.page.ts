import { Component, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { errorMessage } from "../api.service";
import { Auth, isPasskeyCancelled } from "../auth.service";
import { I18n } from "../i18n";
import { Nav } from "../nav.service";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-signin-page",
  imports: [FormsModule, RouterLink],
  template: `
    <nav class="crumbs"><a routerLink="/">boards</a> / sign-in</nav>
    <h1>{{ t("signin.title") }}</h1>
    @if (auth.user()) {
      <p>
        {{ t("signin.already") }} <a [routerLink]="nav.returnTo()">{{ t("signin.continue") }}</a>
      </p>
    } @else {
      <section class="card signin">
        <div class="actions signin-providers">
          <button type="button" (click)="auth.signInWith('google', nav.returnTo())">
            {{ t("signin.google") }}
          </button>
          @if (auth.config()?.githubAuth) {
            <button
              type="button"
              class="secondary"
              (click)="auth.signInWith('github', nav.returnTo())"
            >
              {{ t("signin.github") }}
            </button>
          }
          @if (auth.supportsPasskeys) {
            <button
              type="button"
              class="secondary"
              [disabled]="passkeyBusy()"
              (click)="signInPasskey()"
            >
              {{ passkeyBusy() ? t("signin.passkeyBusy") : t("signin.passkey") }}
            </button>
          }
        </div>
        @if (auth.config()?.magicLinkAuth) {
          <form class="form" (ngSubmit)="sendLink()">
            <label
              >{{ t("signin.email") }}
              <input type="email" name="email" [(ngModel)]="email" required autocomplete="email" />
            </label>
            <button type="submit" class="secondary" [disabled]="busy() || !email.includes('@')">
              {{ t("signin.sendLink") }}
            </button>
            @if (sent()) {
              <p class="muted" role="status">{{ t("signin.linkSent", { email: sentTo() }) }}</p>
            }
          </form>
        }
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <p class="muted">{{ t("signin.note") }}</p>
      </section>
    }
  `,
})
export class SigninPage {
  protected readonly auth = inject(Auth);
  protected readonly nav = inject(Nav);
  readonly #router = inject(Router);
  protected readonly t = inject(I18n).t;
  protected email = "";
  protected readonly busy = signal(false);
  protected readonly passkeyBusy = signal(false);
  protected readonly sent = signal(false);
  protected readonly sentTo = signal("");
  protected readonly error = signal("");

  constructor() {
    pageTitle(() => this.t("signin.title"));
  }

  protected async signInPasskey() {
    this.passkeyBusy.set(true);
    this.error.set("");
    try {
      await this.auth.signInWithPasskey();
      await this.#router.navigateByUrl(this.nav.returnTo());
    } catch (err) {
      this.error.set(isPasskeyCancelled(err) ? this.t("passkeys.cancelled") : errorMessage(err));
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  protected async sendLink() {
    this.busy.set(true);
    this.error.set("");
    try {
      await this.auth.sendSignInLink(this.email.trim(), this.nav.returnTo());
      this.sentTo.set(this.email.trim());
      this.sent.set(true);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
