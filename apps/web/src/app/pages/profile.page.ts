import { Component, effect, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { errorMessage } from "../api.service";
import { Auth } from "../auth.service";

const AVATAR_SIZE = 256;

/** Center-crops and scales an image to a square WebP so uploads stay small. */
async function toSquareWebp(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  canvas
    .getContext("2d")!
    .drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      AVATAR_SIZE,
      AVATAR_SIZE,
    );
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not read image."))),
      "image/webp",
      0.9,
    ),
  );
}

@Component({
  selector: "app-profile-page",
  imports: [RouterLink, FormsModule],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>

    @if (auth.loading() && !auth.user()) {
      <h1>Profile</h1>
      <p class="muted">Loading…</p>
    } @else if (auth.user(); as user) {
      <header class="profile-header">
        <div class="profile-picture">
          @if (user.image) {
            <img
              class="avatar-lg"
              [src]="user.image"
              alt="Profile picture"
              referrerpolicy="no-referrer"
            />
          } @else {
            <div class="avatar-lg placeholder">{{ initial(user.name) }}</div>
          }
          <label class="upload">
            <input
              type="file"
              accept="image/*"
              (change)="upload($event)"
              [disabled]="uploading()"
            />
            <span>{{ uploading() ? "Uploading…" : "Change picture" }}</span>
          </label>
        </div>
        <div class="profile-title">
          <h1>{{ user.name }}</h1>
          <p class="muted">{{ user.email }}</p>
          <p><a [routerLink]="['/u', user.id]">View public profile</a></p>
        </div>
      </header>
      @if (uploadError()) {
        <p class="error">{{ uploadError() }}</p>
      }

      <section class="card">
        <h2>Edit profile</h2>
        <form (ngSubmit)="save()" class="form">
          <label>Name <input name="name" [(ngModel)]="name" required maxlength="80" /></label>
          @if (saveError()) {
            <p class="error">{{ saveError() }}</p>
          }
          <button type="submit" [disabled]="saving() || !name.trim() || name.trim() === user.name">
            {{ saved() ? "Saved" : "Save" }}
          </button>
        </form>
      </section>
    } @else {
      <h1>Profile</h1>
      <p class="muted">
        <button type="button" (click)="auth.signInWithGoogle()">Sign in with Google</button>
        to see your profile.
      </p>
    }
  `,
})
export class ProfilePage {
  protected readonly auth = inject(Auth);

  protected name = "";
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly saveError = signal("");
  protected readonly uploading = signal(false);
  protected readonly uploadError = signal("");

  constructor() {
    effect(() => {
      const user = this.auth.user();
      if (user) this.name = user.name;
    });
  }

  protected initial(name: string) {
    return name.trim().charAt(0).toUpperCase() || "?";
  }

  protected async save() {
    this.saving.set(true);
    this.saved.set(false);
    this.saveError.set("");
    try {
      await this.auth.updateName(this.name.trim());
      this.saved.set(true);
    } catch (err) {
      this.saveError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async upload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    this.uploading.set(true);
    this.uploadError.set("");
    try {
      await this.auth.uploadAvatar(await toSquareWebp(file));
    } catch (err) {
      this.uploadError.set(errorMessage(err));
    } finally {
      this.uploading.set(false);
    }
  }
}
