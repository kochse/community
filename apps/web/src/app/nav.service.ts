import { Injectable, inject, signal } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";

/** Which board the current page belongs to, for the sidebar. */
@Injectable({ providedIn: "root" })
export class Nav {
  readonly board = signal<string | null>(null);

  constructor() {
    inject(Router).events.subscribe((event) => {
      if (event instanceof NavigationEnd && !/^\/(b|t)\//.test(event.urlAfterRedirects)) {
        this.board.set(null);
      }
    });
  }
}
