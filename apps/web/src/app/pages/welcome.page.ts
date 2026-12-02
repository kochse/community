import { Component, effect, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import { Nav } from "../nav.service";
import { pageTitle } from "../ui/title";

/** The welcome step for new members: confirm the rules, pick a name and handle. */
@Component({
  selector: "app-welcome-page",
  imports: [FormsModule],
  template: `
    <h1>{{ t("welcome.title") }}</h1>
    <p class="muted">{{ t("welcome.intro") }}</p>
    <section class="card" aria-labelledby="rules-title">
      <h2 id="rules-title">{{ t("welcome.rulesTitle") }}</h2>
      <ol class="rules">
        <li>{{ t("welcome.rule1") }}</li>
        <li>{{ t("welcome.rule2") }}</li>
        <li>{{ t("welcome.rule3") }}</li>
        <li>{{ t("welcome.rule4") }}</li>
      </ol>
    </section>
    @if (auth.me(); as me) {
      <form class="card form" (ngSubmit)="finish()">
        <label
          >{{ t("profile.name") }}
          <input name="name" [(ngModel)]="name" required maxlength="80" autocomplete="name" />
        </label>
        <label
          >{{ t("profile.handle") }}
          <span class="handle-field">
            <span aria-hidden="true">&#64;</span>
            <input name="handle" [(ngModel)]="handle" pattern="[A-Za-z0-9_]{3,30}" maxlength="30" />
          </span>
          <span class="muted">{{ t("profile.handleHint") }}</span>
        </label>
        @if (auth.config()?.emailEnabled) {
          <label class="check">
            <input type="checkbox" name="digest" [(ngModel)]="digest" />
            {{ t("settings.emailDigest") }}
          </label>
        }
        <label class="check">
          <input type="checkbox" name="accept" [(ngModel)]="accept" required />
          {{ t("welcome.accept") }}
        </label>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <button type="submit" [disabled]="busy() || !accept || !name.trim()">
          {{ t("welcome.start") }}
        </button>
      </form>
    }
  `,
})
export class WelcomePage {
  readonly #api = inject(Api);
  readonly #router = inject(Router);
  readonly #nav = inject(Nav);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  protected name = "";
  protected handle = "";
  protected digest = false;
  protected accept = false;
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  constructor() {
    pageTitle(() => this.t("welcome.title"));
    let filled = false;
    effect(() => {
      const me = this.auth.me();
      if (!me || filled) return;
      filled = true;
      this.name = me.name;
      this.handle = me.handle;
      if (me.onboarded) void this.#router.navigateByUrl(this.#nav.returnTo());
    });
  }

  protected async finish() {
    this.busy.set(true);
    this.error.set("");
    try {
      await this.#api.onboard({
        acceptRules: true,
        name: this.name.trim(),
        handle: this.handle.trim() || undefined,
        emailDigest: this.digest,
      });
      this.auth.refreshMe();
      this.auth.forgetSession(); // the name may have changed
      await this.#router.navigateByUrl(this.#nav.returnTo());
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
