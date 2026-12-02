import { HttpClient, httpResource } from "@angular/common/http";
import { DestroyRef, Injectable, computed, inject } from "@angular/core";
import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  WebAuthnError,
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { firstValueFrom } from "rxjs";
import type { ClientConfig, Me } from "./models";

export interface User {
  id: string;
  name: string;
  email: string;
  image?: string | null;
}

export interface Passkey {
  id: string;
  name?: string | null;
  credentialID: string;
  deviceType: string;
  backedUp: boolean;
  transports?: string | null;
  createdAt?: string | null;
  aaguid?: string | null;
}

export const isPasskeyCancelled = (err: unknown): boolean =>
  (err instanceof WebAuthnError && err.code === "ERROR_CEREMONY_ABORTED") ||
  (err instanceof DOMException && err.name === "NotAllowedError");

export const isPasskeyAlreadyRegistered = (err: unknown): boolean =>
  err instanceof WebAuthnError && err.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED";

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

  readonly supportsPasskeys = typeof window !== "undefined" && browserSupportsWebAuthn();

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

  /** Signs in using a WebAuthn passkey (Touch ID, YubiKey, password manager). */
  async signInWithPasskey() {
    const options = await firstValueFrom(
      this.#http.get<PublicKeyCredentialRequestOptionsJSON>(
        "/api/auth/passkey/generate-authenticate-options",
      ),
    );
    const res = await startAuthentication({ optionsJSON: options });
    const { clientExtensionResults: _ext, ...response } = res;
    await firstValueFrom(this.#http.post("/api/auth/passkey/verify-authentication", { response }));
    this.#session.reload();
  }

  /** Lists all passkeys registered on the signed-in account. */
  listPasskeys() {
    return firstValueFrom(this.#http.get<Passkey[]>("/api/auth/passkey/list-user-passkeys"));
  }

  /** Registers a new passkey on the signed-in account. */
  async addPasskey(name?: string) {
    const trimmed = name?.trim() || undefined;
    const options = await firstValueFrom(
      this.#http.get<PublicKeyCredentialCreationOptionsJSON>(
        "/api/auth/passkey/generate-register-options",
        trimmed ? { params: { name: trimmed } } : {},
      ),
    );
    const res = await startRegistration({ optionsJSON: options });
    const { clientExtensionResults: _ext, ...response } = res;
    return firstValueFrom(
      this.#http.post<Passkey>("/api/auth/passkey/verify-registration", {
        response,
        ...(trimmed ? { name: trimmed } : {}),
      }),
    );
  }

  /** Renames one of the signed-in user's passkeys. */
  async renamePasskey(id: string, name: string) {
    const res = await firstValueFrom(
      this.#http.post<{ passkey: Passkey }>("/api/auth/passkey/update-passkey", {
        id,
        name: name.trim(),
      }),
    );
    return res.passkey;
  }

  /** Removes one of the signed-in user's passkeys. */
  async deletePasskey(id: string) {
    await firstValueFrom(
      this.#http.post<{ status: boolean }>("/api/auth/passkey/delete-passkey", { id }),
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
