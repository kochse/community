import {
  Component,
  ElementRef,
  effect,
  inject,
  input,
  model,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Api, errorMessage } from "../api.service";
import { I18n } from "../i18n";
import type { PublicUser } from "../models";
import { Icon } from "./icon";
import { Markdown } from "./markdown";

const MAX_IMAGE_SIDE = 1600;

/** Scales large images down and re-encodes them as WebP. GIFs are kept (they may be animated). */
async function prepareImage(file: File): Promise<Blob> {
  if (file.type === "image/gif") return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not read image."))),
      "image/webp",
      0.85,
    ),
  );
}

/** The `@partial` being typed right before the caret, if any. */
const MENTION_AT_CARET = /(?:^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_.-]{0,40})$/u;

/**
 * Markdown editor for posts: write/preview tabs, image upload (button or paste) and
 * `@mention` autocomplete.
 */
@Component({
  selector: "app-composer",
  imports: [FormsModule, Markdown, Icon],
  template: `
    <div class="composer">
      <div class="composer-bar">
        <div class="composer-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            class="tab"
            [class.active]="!preview()"
            [attr.aria-selected]="!preview()"
            (click)="preview.set(false)"
          >
            {{ t("composer.write") }}
          </button>
          <button
            type="button"
            role="tab"
            class="tab"
            [class.active]="preview()"
            [attr.aria-selected]="preview()"
            (click)="preview.set(true)"
          >
            {{ t("composer.preview") }}
          </button>
        </div>
        <span class="spacer"></span>
        <label class="tool" [class.disabled]="uploading()">
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            (change)="pickImage($event)"
            [disabled]="uploading()"
          />
          <app-icon name="image" [size]="16" />
          <span>{{ uploading() ? t("composer.uploading") : t("composer.image") }}</span>
        </label>
      </div>

      @if (preview()) {
        <div class="composer-preview">
          @if (value().trim()) {
            <app-markdown [text]="value()" />
          } @else {
            <p class="muted">{{ t("composer.nothing") }}</p>
          }
        </div>
      } @else {
        <div class="composer-input">
          <textarea
            #area
            [name]="name()"
            [ngModel]="value()"
            (ngModelChange)="value.set($event)"
            (input)="detectMention()"
            (click)="detectMention()"
            (keydown)="onKeydown($event)"
            (paste)="onPaste($event)"
            (blur)="closeSuggestionsSoon()"
            [rows]="rows()"
            [attr.aria-label]="label()"
            [placeholder]="placeholder()"
            required
            maxlength="10000"
          ></textarea>
          @if (suggestions().length) {
            <ul class="suggestions" role="listbox">
              @for (u of suggestions(); track u.id; let i = $index) {
                <li
                  role="option"
                  [attr.aria-selected]="i === active()"
                  [class.active]="i === active()"
                  (mousedown)="$event.preventDefault(); insertMention(u)"
                >
                  <strong>{{ u.name }}</strong> <span class="muted">&#64;{{ u.handle }}</span>
                </li>
              }
            </ul>
          }
        </div>
      }
      <div class="composer-foot">
        <span>
          @if (restored()) {
            <span class="tag">{{ t("composer.draft") }}</span>
          }
          {{ t("composer.hint") }}
        </span>
        @if (submitLabel()) {
          <span class="actions">
            <span aria-hidden="true">{{ t("composer.sendShortcut") }}</span>
            <button type="submit" [disabled]="busy() || !value().trim()">
              {{ submitLabel() }}
            </button>
          </span>
        }
      </div>
      @if (uploadError()) {
        <p class="error">{{ uploadError() }}</p>
      }
    </div>
  `,
})
export class Composer {
  readonly #api = inject(Api);
  readonly value = model.required<string>();
  readonly name = input("body");
  readonly rows = input(5);
  readonly label = input(inject(I18n).t("composer.message"));
  /** When set, the composer shows its own submit button for the surrounding form. */
  readonly submitLabel = input("");
  readonly busy = input(false);
  /** When set, unsent text is kept in localStorage under this key. */
  readonly draftKey = input<string>();
  readonly placeholder = input("");

  protected readonly t = inject(I18n).t;
  protected readonly preview = signal(false);
  protected readonly restored = signal(false);
  protected readonly uploading = signal(false);
  protected readonly uploadError = signal("");
  protected readonly suggestions = signal<PublicUser[]>([]);
  protected readonly active = signal(0);
  private readonly area = viewChild<ElementRef<HTMLTextAreaElement>>("area");
  #mentionQuery = "";
  #debounce: ReturnType<typeof setTimeout> | undefined;
  #saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // Restore a draft once, then keep it in sync (an empty value — e.g. after sending — clears it).
    let restoredFor: string | undefined;
    effect(() => {
      const key = this.draftKey();
      const value = this.value();
      if (!key) return;
      const storageKey = `draft:${key}`;
      if (restoredFor !== key) {
        restoredFor = key;
        const draft = localStorage.getItem(storageKey);
        if (draft && !value.trim()) {
          untracked(() => {
            this.value.set(draft);
            this.restored.set(true);
          });
          return;
        }
      }
      clearTimeout(this.#saveTimer);
      if (!value.trim()) {
        localStorage.removeItem(storageKey);
        untracked(() => this.restored.set(false));
        return;
      }
      this.#saveTimer = setTimeout(() => localStorage.setItem(storageKey, value), 400);
    });
  }

  /** Focuses the text area and puts the caret at the end. */
  focus() {
    this.preview.set(false);
    setTimeout(() => {
      const area = this.area()?.nativeElement;
      area?.focus();
      area?.setSelectionRange(area.value.length, area.value.length);
    });
  }

  /** Replaces the current selection with `text` and moves the caret after it. */
  #insert(text: string, replaceBefore = 0) {
    const area = this.area()?.nativeElement;
    const current = this.value();
    const start = (area?.selectionStart ?? current.length) - replaceBefore;
    const end = area?.selectionEnd ?? current.length;
    this.value.set(current.slice(0, start) + text + current.slice(end));
    const caret = start + text.length;
    queueMicrotask(() => {
      area?.focus();
      area?.setSelectionRange(caret, caret);
    });
  }

  protected pickImage(event: Event) {
    const picker = event.target as HTMLInputElement;
    const file = picker.files?.[0];
    picker.value = "";
    if (file) void this.#upload(file);
  }

  protected onPaste(event: ClipboardEvent) {
    const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    void this.#upload(file);
  }

  async #upload(file: File) {
    this.uploading.set(true);
    this.uploadError.set("");
    try {
      const url = await this.#api.uploadImage(await prepareImage(file));
      const alt = file.name.replace(/\.[^.]+$/, "").replace(/[[\]]/g, "") || "image";
      this.#insert(`![${alt}](${url})`);
    } catch (err) {
      this.uploadError.set(errorMessage(err));
    } finally {
      this.uploading.set(false);
    }
  }

  protected detectMention() {
    const area = this.area()?.nativeElement;
    if (!area || area.selectionStart !== area.selectionEnd) return this.#closeSuggestions();
    const match = MENTION_AT_CARET.exec(area.value.slice(0, area.selectionStart));
    if (!match || match[1]!.length < 1) return this.#closeSuggestions();
    const query = match[1]!;
    if (query === this.#mentionQuery) return;
    this.#mentionQuery = query;
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(async () => {
      try {
        const users = await this.#api.suggestUsers(query);
        if (this.#mentionQuery === query) {
          this.suggestions.set(users);
          this.active.set(0);
        }
      } catch {
        this.#closeSuggestions();
      }
    }, 150);
  }

  protected insertMention(user: PublicUser) {
    this.#insert(`@${user.handle} `, this.#mentionQuery.length + 1);
    this.#closeSuggestions();
  }

  protected onKeydown(event: KeyboardEvent) {
    // Ctrl/⌘ + Enter sends the surrounding form.
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      (event.target as HTMLElement).closest("form")?.requestSubmit();
      return;
    }
    const list = this.suggestions();
    if (!list.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      this.active.set((this.active() + step + list.length) % list.length);
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      this.insertMention(list[this.active()]!);
    } else if (event.key === "Escape") {
      this.#closeSuggestions();
    }
  }

  protected closeSuggestionsSoon() {
    setTimeout(() => this.#closeSuggestions(), 100);
  }

  #closeSuggestions() {
    clearTimeout(this.#debounce);
    this.#mentionQuery = "";
    this.suggestions.set([]);
  }
}
