import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  model,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { Api } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import { ThemeService } from "../theme.service";

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  group: "boards" | "actions";
  run: () => void;
}

/** Keyboard-first command palette (Cmd/Ctrl+K) for jumping to boards, pages, search, and theme. */
@Component({
  selector: "app-command-palette",
  imports: [FormsModule],
  template: `
    @if (open()) {
      <div class="palette-backdrop" (click)="close()">
        <div
          class="palette card"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="t('app.commandPalette')"
          (click)="$event.stopPropagation()"
        >
          <input
            #inputEl
            type="search"
            class="palette-input"
            [ngModel]="query()"
            (ngModelChange)="onQuery($event)"
            [placeholder]="t('palette.placeholder')"
            (keydown)="onKey($event)"
          />
          <ul class="palette-list" role="listbox">
            @for (item of items(); track item.id; let i = $index) {
              <li
                role="option"
                [attr.aria-selected]="i === selected()"
                [class.selected]="i === selected()"
                (mouseenter)="selected.set(i)"
                (click)="execute(item)"
              >
                <span>{{ item.label }}</span>
                @if (item.hint) {
                  <span class="muted">{{ item.hint }}</span>
                }
              </li>
            } @empty {
              <li class="muted palette-empty">{{ t("palette.empty") }}</li>
            }
          </ul>
        </div>
      </div>
    }
  `,
})
export class CommandPalette {
  readonly #api = inject(Api);
  readonly #auth = inject(Auth);
  readonly #router = inject(Router);
  readonly #theme = inject(ThemeService);
  protected readonly t = inject(I18n).t;

  readonly open = model(false);
  protected readonly query = signal("");
  protected readonly selected = signal(0);
  private readonly inputEl = viewChild<ElementRef<HTMLInputElement>>("inputEl");

  readonly #boards = this.#api.boards();

  protected readonly items = computed<PaletteItem[]>(() => {
    const q = this.query().trim();
    const ql = q.toLowerCase();
    const list: PaletteItem[] = [];

    if (q) {
      list.push({
        id: "search-query",
        label: this.t("palette.searchFor", { q }),
        hint: "↵",
        group: "actions",
        run: () => void this.#router.navigate(["/search"], { queryParams: { q } }),
      });
    }

    for (const b of this.#boards.value() ?? []) {
      if (!ql || b.name.toLowerCase().includes(ql) || b.slug.toLowerCase().includes(ql)) {
        list.push({
          id: `board:${b.slug}`,
          label: b.name,
          hint: `/b/${b.slug}`,
          group: "boards",
          run: () => void this.#router.navigate(["/b", b.slug]),
        });
      }
    }

    const actions: PaletteItem[] = [
      {
        id: "action:home",
        label: this.t("palette.home"),
        hint: "/",
        group: "actions",
        run: () => void this.#router.navigate(["/"]),
      },
      {
        id: "action:search",
        label: this.t("palette.search"),
        hint: "/search",
        group: "actions",
        run: () => void this.#router.navigate(["/search"]),
      },
      {
        id: "action:theme",
        label: this.t("palette.toggleTheme"),
        hint: this.#theme.theme(),
        group: "actions",
        run: () => this.#theme.cycle(),
      },
    ];
    if (this.#auth.user()) {
      actions.push(
        {
          id: "action:notifications",
          label: this.t("palette.notifications"),
          hint: "/notifications",
          group: "actions",
          run: () => void this.#router.navigate(["/notifications"]),
        },
        {
          id: "action:profile",
          label: this.t("palette.profile"),
          hint: "/profile",
          group: "actions",
          run: () => void this.#router.navigate(["/profile"]),
        },
      );
    }
    if (this.#auth.isModerator()) {
      actions.push({
        id: "action:mod",
        label: this.t("palette.moderation"),
        hint: "/mod",
        group: "actions",
        run: () => void this.#router.navigate(["/mod"]),
      });
    }

    for (const a of actions) {
      if (!ql || a.label.toLowerCase().includes(ql)) list.push(a);
    }
    return list;
  });

  constructor() {
    effect(() => {
      if (this.open()) {
        this.query.set("");
        this.selected.set(0);
        setTimeout(() => this.inputEl()?.nativeElement.focus());
      }
    });
  }

  protected onQuery(value: string) {
    this.query.set(value);
    this.selected.set(0);
  }

  protected onKey(event: KeyboardEvent) {
    const list = this.items();
    if (event.key === "Escape") {
      event.preventDefault();
      this.close();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (list.length) this.selected.set((this.selected() + 1) % list.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (list.length) this.selected.set((this.selected() - 1 + list.length) % list.length);
    } else if (event.key === "Enter") {
      const item = list[this.selected()];
      if (item) {
        event.preventDefault();
        this.execute(item);
      }
    }
  }

  protected execute(item: PaletteItem) {
    this.close();
    item.run();
  }

  protected close() {
    this.open.set(false);
  }
}
