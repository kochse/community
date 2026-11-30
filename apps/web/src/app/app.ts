import { Component } from "@angular/core";
import { RouterLink, RouterOutlet } from "@angular/router";

@Component({
  selector: "app-root",
  imports: [RouterOutlet, RouterLink],
  template: `
    <header class="top">
      <a routerLink="/" class="brand">◆ Community</a>
    </header>
    <main class="container">
      <router-outlet />
    </main>
  `,
})
export class App {}
