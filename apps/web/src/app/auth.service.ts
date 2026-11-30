import { HttpClient, httpResource } from "@angular/common/http";
import { Injectable, computed, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";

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

  async signInWithGoogle() {
    const res = await firstValueFrom(
      this.#http.post<{ url?: string }>("/api/auth/sign-in/social", {
        provider: "google",
        callbackURL: location.href,
      }),
    );
    if (res.url) location.href = res.url;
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
