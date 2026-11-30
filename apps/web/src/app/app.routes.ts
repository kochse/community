import type { Routes } from "@angular/router";

export const routes: Routes = [
  { path: "", loadComponent: () => import("./pages/boards.page").then((m) => m.BoardsPage) },
  { path: "b/:slug", loadComponent: () => import("./pages/board.page").then((m) => m.BoardPage) },
  { path: "t/:id", loadComponent: () => import("./pages/thread.page").then((m) => m.ThreadPage) },
  {
    path: "profile",
    loadComponent: () => import("./pages/profile.page").then((m) => m.ProfilePage),
  },
  { path: "**", redirectTo: "" },
];
