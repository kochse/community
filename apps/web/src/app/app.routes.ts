import type { Routes } from "@angular/router";

export const routes: Routes = [
  { path: "", loadComponent: () => import("./pages/boards.page").then((m) => m.BoardsPage) },
  { path: "b/:slug", loadComponent: () => import("./pages/board.page").then((m) => m.BoardPage) },
  { path: "t/:id", loadComponent: () => import("./pages/thread.page").then((m) => m.ThreadPage) },
  { path: "u/:id", loadComponent: () => import("./pages/user.page").then((m) => m.UserPage) },
  {
    path: "profile",
    loadComponent: () => import("./pages/profile.page").then((m) => m.ProfilePage),
  },
  {
    path: "notifications",
    loadComponent: () => import("./pages/notifications.page").then((m) => m.NotificationsPage),
  },
  {
    path: "search",
    loadComponent: () => import("./pages/search.page").then((m) => m.SearchPage),
  },
  {
    path: "messages",
    loadComponent: () => import("./pages/messages.page").then((m) => m.MessagesPage),
  },
  {
    path: "messages/:id",
    loadComponent: () => import("./pages/conversation.page").then((m) => m.ConversationPage),
  },
  { path: "signin", loadComponent: () => import("./pages/signin.page").then((m) => m.SigninPage) },
  {
    path: "welcome",
    loadComponent: () => import("./pages/welcome.page").then((m) => m.WelcomePage),
  },
  {
    path: "bookmarks",
    loadComponent: () => import("./pages/bookmarks.page").then((m) => m.BookmarksPage),
  },
  { path: "admin", loadComponent: () => import("./pages/admin.page").then((m) => m.AdminPage) },
  { path: "mod", loadComponent: () => import("./pages/mod.page").then((m) => m.ModPage) },
  { path: "**", redirectTo: "" },
];
