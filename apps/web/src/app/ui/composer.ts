import { Component, ElementRef, inject, input, model, signal, viewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Api, errorMessage } from "../api.service";
import type { PublicUser } from "../models";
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
  imports: [FormsModule, Markdown],
  template: `
    <div class="composer">
      <div class="composer-bar" role="tablist">
        <button
          type="button"
          role="tab"
          class="tab"
          [class.active]="!preview()"
          [attr.aria-selected]="!preview()"
          (click)="preview.set(false)"
        >
          Write
        </button>
        <button
          type="button"
          role="tab"
          class="tab"
          [class.active]="preview()"
          [attr.aria-selected]="preview()"
          (click)="preview.set(true)"
        >
          Preview
        </button>
        <span class="spacer"></span>
        <label class="tool" [class.disabled]="uploading()">
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            (change)="pickImage($event)"
            [disabled]="uploading()"
          />
          <span>{{ uploading() ? "Uploading…" : "🖼 Image" }}</span>
        </label>
      </div>

      @if (preview()) {
        <div class="composer-preview">
          @if (value().trim()) {
            <app-markdown [text]="value()" />
          } @else {
            <p class="muted">Nothing to preview.</p>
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
      <p class="muted hint">
        Markdown supported: **bold**, _italic_, \`code\`, lists, links. Mention people with &#64;.
      </p>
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
  readonly label = input("Message");
  readonly placeholder = input("");

  protected readonly preview = signal(false);
  protected readonly uploading = signal(false);
  protected readonly uploadError = signal("");
  protected readonly suggestions = signal<PublicUser[]>([]);
  protected readonly active = signal(0);
  private readonly area = viewChild<ElementRef<HTMLTextAreaElement>>("area");
  #mentionQuery = "";
  #debounce: ReturnType<typeof setTimeout> | undefined;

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
