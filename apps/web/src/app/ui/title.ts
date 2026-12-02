import { effect, inject } from "@angular/core";
import { Title } from "@angular/platform-browser";

const SITE = "Community";

/** Keeps the document title in sync with a page's title (call in a constructor). */
export function pageTitle(title: () => string | null | undefined) {
  const service = inject(Title);
  effect(() => {
    const value = title();
    service.setTitle(value ? `${value} · ${SITE}` : SITE);
  });
}
