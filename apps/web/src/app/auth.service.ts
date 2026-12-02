import { HttpClient, httpResource } from "@angular/common/http";
import { DestroyRef, Injectable, computed, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { ClientConfig, Me } from "./models";

export interface User {
  id: string;
  name: string;
  email: string;
  image?: string | null;
}

interface Session {
  user: User;
  session: { id: string; expiresAt: string };
}

/** Thin client over Better Auth's endpoints at /api/auth. */
@Injectable({ providedIn: "root" })
export class Auth {
  readonly #http = inject(HttpClient);

  readonly #session = httpResource<Session | null>(() => "/api/auth/get-session");

  readonly user = computed(() => (this.#session.hasValue() ? this.#session.value()?.user : null));
  readonly loading = this.#session.isLoading;

  /** Role and unread count for the signed-in user. */
  readonly #me = httpResource<Me | null>(() => (this.user() ? "/api/me" : undefined));
  readonly role = computed(() => (this.#me.hasValue() ? (this.#me.value()?.role ?? null) : null));
  readonly isModerator = computed(() => this.role() === "moderator" || this.role() === "admin");
  readonly isAdmin = computed(() => this.role() === "admin");
  readonly me = computed(() => (this.#me.hasValue() ? this.#me.value() : null));
  readonly ban = computed(() => this.me()?.ban ?? null);
  /** New members must pass Turnstile (when configured) before their first post. */
  readonly needsVerification = computed(
    () => !!this.config()?.turnstileSiteKey && this.me()?.postCount === 0,
  );

  readonly #config = httpResource<ClientConfig>(() => "/api/config");
  readonly config = computed(() => (this.#config.hasValue() ? this.#config.value() : null));

  readonly unreadMessages = computed(() => this.me()?.unreadMessages ?? 0);

  readonly unreadNotifications = computed(() =>
    this.#me.hasValue() ? (this.#me.value()?.unreadNotifications ?? 0) : 0,
  );

  constructor() {
    // Keep the notification count fresh.
    const timer = setInterval(() => {
      if (this.user() && document.visibilityState === "visible") this.#me.reload();
    }, 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  refreshMe() {
    this.#me.reload();
  }

  /** Signs in with Google or GitHub, coming back to `returnTo` (default: this page). */
  async signInWith(provider: "google" | "github", returnTo = location.href) {
    const res = await firstValueFrom(
      this.#http.post<{ url?: string }>("/api/auth/sign-in/social", {
        provider,
        callbackURL: new URL(returnTo, location.origin).href,
      }),
    );
    if (res.url) location.href = res.url;
  }

  signInWithGoogle() {
    return this.signInWith("google");
  }

  signInWithGithub() {
    return this.signInWith("github");
  }

  /** Emails a one-time sign-in link (when the server can send email). */
  async sendSignInLink(email: string, returnTo = "/") {
    await firstValueFrom(
      this.#http.post("/api/auth/sign-in/magic-link", {
        email,
        callbackURL: new URL(returnTo, location.origin).href,
      }),
    );
  }

  /** After the account was deleted server-side: forget the session. */
  forgetSession() {
    this.#session.reload();
  }

  async signOut() {
    await firstValueFrom(this.#http.post("/api/auth/sign-out", {}));
    this.#session.reload();
  }

  async updateName(name: string) {
    await firstValueFrom(this.#http.post("/api/auth/update-user", { name }));
    this.#session.reload();
  }

  /** Uploads an image (sent as the raw request body) and makes it the profile picture. */
  async uploadAvatar(image: Blob) {
    await firstValueFrom(
      this.#http.post<{ image: string }>("/api/profile/avatar", image, {
        headers: { "Content-Type": image.type },
      }),
    );
    this.#session.reload();
  }
}
