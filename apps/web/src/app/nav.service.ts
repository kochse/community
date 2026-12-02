import { Injectable, inject, signal } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";

/** Which board the current page belongs to, for the sidebar. */
@Injectable({ providedIn: "root" })
export class Nav {
  readonly board = signal<string | null>(null);
  /** The last page outside sign-in and welcome, to return to afterwards. */
  readonly returnTo = signal("/");

  constructor() {
    inject(Router).events.subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;
      const url = event.urlAfterRedirects;
      if (!/^\/(b|t)\//.test(url)) this.board.set(null);
      if (!/^\/(signin|welcome)\b/.test(url)) this.returnTo.set(url);
    });
  }
}
