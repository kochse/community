import { Injectable, signal } from "@angular/core";

export type Theme = "system" | "light" | "dark";

const KEY = "theme";

const load = (): Theme => {
  const stored = localStorage.getItem(KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
};

const apply = (theme: Theme) => {
  if (theme === "system") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.dataset["theme"] = theme;
  }
};

/** Manual light/dark/system theme preference, persisted in localStorage. */
@Injectable({ providedIn: "root" })
export class ThemeService {
  readonly theme = signal<Theme>(load());

  constructor() {
    apply(this.theme());
  }

  setTheme(theme: Theme) {
    this.theme.set(theme);
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
    apply(theme);
  }

  cycle() {
    const order: Theme[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(this.theme()) + 1) % order.length]!;
    this.setTheme(next);
  }
}
