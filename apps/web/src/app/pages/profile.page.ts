import { Component, effect, inject, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import {
  Auth,
  type Passkey,
  isPasskeyAlreadyRegistered,
  isPasskeyCancelled,
} from "../auth.service";
import { I18n } from "../i18n";
import { Avatar } from "../ui/avatar";
import { pageTitle } from "../ui/title";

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

type PushState = "unsupported" | "denied" | "off" | "on";

const base64UrlToBytes = (text: string) => {
  const b64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

@Component({
  selector: "app-profile-page",
  imports: [RouterLink, FormsModule, Avatar],
  template: `
    <nav class="crumbs">
      <a routerLink="/">boards</a>
    </nav>

    @if (deleted()) {
      <h1>{{ t("profile.title") }}</h1>
      <p>{{ t("settings.deleted") }}</p>
    } @else if (auth.loading() && !auth.user()) {
      <h1>{{ t("profile.title") }}</h1>
      <p class="muted">{{ t("common.loading") }}</p>
    } @else if (auth.user(); as user) {
      <header class="profile-header">
        <div class="profile-picture">
          <app-avatar [name]="user.name" [image]="user.image" size="lg" />
          <label class="upload">
            <input
              type="file"
              accept="image/*"
              (change)="upload($event)"
              [disabled]="uploading()"
            />
            <span>{{ uploading() ? t("composer.uploading") : t("profile.changePicture") }}</span>
          </label>
        </div>
        <div class="profile-title">
          <h1>{{ user.name }}</h1>
          <p class="muted">{{ user.email }}</p>
          <p class="actions">
            <a [routerLink]="['/u', user.id]">{{ t("profile.viewPublic") }}</a>
            <button type="button" class="link" (click)="auth.signOut()">
              {{ t("app.signOut") }}
            </button>
          </p>
        </div>
      </header>
      @if (uploadError()) {
        <p class="error">{{ uploadError() }}</p>
      }

      <section class="card">
        <h2>{{ t("profile.edit") }}</h2>
        <form (ngSubmit)="save()" class="form">
          <label
            >{{ t("profile.name") }}
            <input name="name" [(ngModel)]="name" required maxlength="80" />
          </label>
          <label
            >{{ t("profile.handle") }}
            <span class="handle-field">
              <span aria-hidden="true">&#64;</span>
              <input
                name="handle"
                [(ngModel)]="handle"
                pattern="[A-Za-z0-9_]{3,30}"
                maxlength="30"
                autocomplete="off"
              />
            </span>
            <span class="muted">{{ t("profile.handleHint") }}</span>
          </label>
          @if (saveError()) {
            <p class="error">{{ saveError() }}</p>
          }
          <button
            type="submit"
            [disabled]="
              saving() ||
              !name.trim() ||
              (name.trim() === user.name && handle === auth.me()?.handle)
            "
          >
            {{ saved() ? t("common.saved") : t("common.save") }}
          </button>
        </form>
      </section>

      <section class="card">
        <h2>{{ t("passkeys.title") }}</h2>
        <p class="muted">{{ t("passkeys.hint") }}</p>
        @if (!auth.supportsPasskeys) {
          <p class="muted">{{ t("passkeys.unsupported") }}</p>
        } @else {
          @if (passkeys().length === 0) {
            <p class="muted">{{ t("passkeys.empty") }}</p>
          } @else {
            <ul class="list passkey-list">
              @for (pk of passkeys(); track pk.id) {
                <li class="row">
                  <span class="actions">
                    <strong>{{ pk.name || t("passkeys.defaultName") }}</strong>
                    <span class="badge-chip">
                      {{ pk.backedUp ? t("passkeys.synced") : t("passkeys.device") }}
                    </span>
                  </span>
                  <span class="actions">
                    <button
                      type="button"
                      class="link"
                      [disabled]="passkeyBusy()"
                      (click)="renamePasskey(pk)"
                    >
                      {{ t("passkeys.rename") }}
                    </button>
                    <button
                      type="button"
                      class="link danger"
                      [disabled]="passkeyBusy()"
                      (click)="deletePasskey(pk)"
                    >
                      {{ t("passkeys.delete") }}
                    </button>
                  </span>
                </li>
              }
            </ul>
          }
          <form class="form" (ngSubmit)="addPasskey()">
            <label
              >{{ t("passkeys.name") }}
              <input
                name="passkeyName"
                [(ngModel)]="passkeyName"
                maxlength="60"
                [placeholder]="t('passkeys.namePlaceholder')"
                autocomplete="off"
              />
            </label>
            @if (passkeyError()) {
              <p class="error" role="alert">{{ passkeyError() }}</p>
            }
            <button type="submit" class="secondary" [disabled]="passkeyBusy()">
              {{ passkeyBusy() ? t("passkeys.adding") : t("passkeys.add") }}
            </button>
          </form>
        }
      </section>

      @if (auth.config()?.emailEnabled || auth.config()?.vapidPublicKey) {
        <section class="card">
          <h2>{{ t("settings.notifications") }}</h2>
          @if (auth.config()?.emailEnabled) {
            <label class="check">
              <input
                type="checkbox"
                [checked]="auth.me()?.emailDigest"
                (change)="setDigest($any($event.target).checked)"
              />
              {{ t("settings.emailDigest") }}
            </label>
          }
          @if (auth.config()?.vapidPublicKey) {
            <div class="setting">
              <span>{{ t("settings.push") }}</span>
              @switch (push()) {
                @case ("unsupported") {
                  <span class="muted">{{ t("settings.pushUnsupported") }}</span>
                }
                @case ("denied") {
                  <span class="muted">{{ t("settings.pushDenied") }}</span>
                }
                @case ("on") {
                  <span class="muted">{{ t("settings.pushOn") }}</span>
                  <button type="button" class="secondary" (click)="disablePush()">
                    {{ t("settings.pushDisable") }}
                  </button>
                }
                @default {
                  <button type="button" (click)="enablePush()">
                    {{ t("settings.pushEnable") }}
                  </button>
                }
              }
            </div>
          }
          @if (settingsError()) {
            <p class="error">{{ settingsError() }}</p>
          }
        </section>
      }

      <section class="card">
        <h2>{{ t("settings.data") }}</h2>
        <button type="button" class="secondary" (click)="exportData()">
          {{ t("settings.export") }}
        </button>

        <details class="danger-zone">
          <summary>{{ t("settings.deleteTitle") }}</summary>
          <p class="muted">{{ t("settings.deleteHint") }}</p>
          <form class="form" (ngSubmit)="deleteAccount()">
            <label class="check">
              <input type="checkbox" name="deleteContent" [(ngModel)]="deleteContent" />
              {{ t("settings.deleteContent") }}
            </label>
            <label
              >{{ t("settings.deleteConfirm") }}
              <input name="confirm" [(ngModel)]="confirmText" autocomplete="off" />
            </label>
            @if (deleteError()) {
              <p class="error">{{ deleteError() }}</p>
            }
            <button type="submit" class="danger" [disabled]="confirmText !== 'DELETE' || saving()">
              {{ t("settings.deleteButton") }}
            </button>
          </form>
        </details>
      </section>
    } @else {
      <h1>{{ t("profile.title") }}</h1>
      <p class="muted">
        <a class="button" routerLink="/signin">{{ t("app.signIn") }}</a>
        {{ t("profile.signInToSee") }}
      </p>
    }
  `,
})
export class ProfilePage {
  protected readonly auth = inject(Auth);
  readonly #api = inject(Api);
  readonly #router = inject(Router);
  protected readonly t = inject(I18n).t;

  protected name = "";
  protected handle = "";
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly saveError = signal("");
  protected readonly uploading = signal(false);
  protected readonly uploadError = signal("");
  protected readonly settingsError = signal("");
  protected readonly push = signal<PushState>("off");
  protected deleteContent = false;
  protected confirmText = "";
  protected readonly deleteError = signal("");
  protected readonly deleted = signal(false);
  protected readonly passkeys = signal<Passkey[]>([]);
  protected readonly passkeyBusy = signal(false);
  protected readonly passkeyError = signal("");
  protected passkeyName = "";
  #loadedPasskeysFor: string | null = null;

  constructor() {
    pageTitle(() => this.t("profile.title"));
    effect(() => {
      const user = this.auth.user();
      if (user) {
        this.name = user.name;
        if (this.#loadedPasskeysFor !== user.id && this.auth.supportsPasskeys) {
          this.#loadedPasskeysFor = user.id;
          void this.#loadPasskeys();
        }
      } else {
        this.#loadedPasskeysFor = null;
        this.passkeys.set([]);
      }
      const handle = this.auth.me()?.handle;
      if (handle) this.handle = handle;
    });
    void this.#checkPush();
  }

  async #loadPasskeys() {
    try {
      this.passkeys.set(await this.auth.listPasskeys());
    } catch {
      // Passkey list stays empty if unavailable (e.g. session expired).
    }
  }

  protected async addPasskey() {
    this.passkeyBusy.set(true);
    this.passkeyError.set("");
    try {
      const created = await this.auth.addPasskey(this.passkeyName);
      this.passkeys.update((list) => [...list, created]);
      this.passkeyName = "";
    } catch (err) {
      if (isPasskeyCancelled(err)) this.passkeyError.set(this.t("passkeys.cancelled"));
      else if (isPasskeyAlreadyRegistered(err))
        this.passkeyError.set(this.t("passkeys.alreadyRegistered"));
      else this.passkeyError.set(errorMessage(err));
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  protected async renamePasskey(pk: Passkey) {
    const next = prompt(this.t("passkeys.renamePrompt"), pk.name ?? "")?.trim();
    if (!next || next === pk.name) return;
    this.passkeyBusy.set(true);
    this.passkeyError.set("");
    try {
      const updated = await this.auth.renamePasskey(pk.id, next);
      this.passkeys.update((list) => list.map((p) => (p.id === pk.id ? updated : p)));
    } catch (err) {
      this.passkeyError.set(errorMessage(err));
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  protected async deletePasskey(pk: Passkey) {
    if (!confirm(this.t("passkeys.confirmDelete"))) return;
    this.passkeyBusy.set(true);
    this.passkeyError.set("");
    try {
      await this.auth.deletePasskey(pk.id);
      this.passkeys.update((list) => list.filter((p) => p.id !== pk.id));
    } catch (err) {
      this.passkeyError.set(errorMessage(err));
    } finally {
      this.passkeyBusy.set(false);
    }
  }

  async #checkPush() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      return this.push.set("unsupported");
    }
    if (Notification.permission === "denied") return this.push.set("denied");
    const registration = await navigator.serviceWorker.getRegistration();
    const sub = await registration?.pushManager.getSubscription();
    this.push.set(sub ? "on" : "off");
  }

  protected async save() {
    this.saving.set(true);
    this.saved.set(false);
    this.saveError.set("");
    try {
      const user = this.auth.user()!;
      if (this.name.trim() !== user.name) await this.auth.updateName(this.name.trim());
      if (this.handle && this.handle !== this.auth.me()?.handle) {
        await this.#api.updateSettings({ handle: this.handle });
        this.auth.refreshMe();
      }
      this.saved.set(true);
    } catch (err) {
      this.saveError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async upload(event: Event) {
    const picker = event.target as HTMLInputElement;
    const file = picker.files?.[0];
    picker.value = "";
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

  protected async setDigest(on: boolean) {
    this.settingsError.set("");
    try {
      await this.#api.updateSettings({ emailDigest: on });
      this.auth.refreshMe();
    } catch (err) {
      this.settingsError.set(errorMessage(err));
    }
  }

  protected async enablePush() {
    this.settingsError.set("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted")
        return this.push.set(permission === "denied" ? "denied" : "off");
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(this.auth.config()!.vapidPublicKey!),
      });
      const json = sub.toJSON();
      await this.#api.savePushSubscription({
        endpoint: sub.endpoint,
        p256dh: json.keys?.["p256dh"] ?? "",
        auth: json.keys?.["auth"] ?? "",
      });
      this.push.set("on");
    } catch (err) {
      this.settingsError.set(errorMessage(err));
    }
  }

  protected async disablePush() {
    this.settingsError.set("");
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const sub = await registration?.pushManager.getSubscription();
      if (sub) {
        await this.#api.removePushSubscription(sub.endpoint);
        await sub.unsubscribe();
      }
      this.push.set("off");
    } catch (err) {
      this.settingsError.set(errorMessage(err));
    }
  }

  protected async exportData() {
    try {
      const data = await this.#api.exportAccount();
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `community-export-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      this.settingsError.set(errorMessage(err));
    }
  }

  protected async deleteAccount() {
    this.saving.set(true);
    this.deleteError.set("");
    try {
      await this.disablePush();
      await this.#api.deleteAccount(this.deleteContent);
      this.deleted.set(true);
      this.auth.forgetSession();
      setTimeout(() => void this.#router.navigate(["/"]), 2500);
    } catch (err) {
      this.deleteError.set(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
