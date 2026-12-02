import { Injectable, computed, signal } from "@angular/core";

export type ThemeChoice = "system" | "light" | "dark";
const KEY = "theme";
const media = window.matchMedia("(prefers-color-scheme: light)");

/** Light/dark theme: follows the system unless the user picked one (saved in localStorage). */
@Injectable({ providedIn: "root" })
export class Theme {
  readonly choice = signal<ThemeChoice>(
    ((): ThemeChoice => {
      const saved = localStorage.getItem(KEY);
      return saved === "light" || saved === "dark" ? saved : "system";
    })(),
  );
  readonly #systemLight = signal(media.matches);
  /** The theme actually shown. */
  readonly effective = computed(() => {
    const choice = this.choice();
    return choice === "system" ? (this.#systemLight() ? "light" : "dark") : choice;
  });

  constructor() {
    media.addEventListener("change", (e) => this.#systemLight.set(e.matches));
  }

  set(choice: ThemeChoice) {
    this.choice.set(choice);
    if (choice === "system") {
      localStorage.removeItem(KEY);
      delete document.documentElement.dataset["theme"];
    } else {
      localStorage.setItem(KEY, choice);
      document.documentElement.dataset["theme"] = choice;
    }
  }

  toggle() {
    this.set(this.effective() === "dark" ? "light" : "dark");
  }
}
