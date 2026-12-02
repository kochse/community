import { HttpClient, HttpErrorResponse, httpResource } from "@angular/common/http";
import { Injectable, inject, type Signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { t } from "./i18n";
import type {
  Ban,
  Board,
  BoardWithThreads,
  ClientConfig,
  Conversation,
  ConversationPage,
  FeedFilter,
  FeedPage,
  GitHubPreview,
  Me,
  Message,
  ModLogEntry,
  Notification,
  Poll,
  Post,
  PostRef,
  PublicUser,
  Reaction,
  Report,
  Revision,
  Stats,
  TagCount,
  Thread,
  ThreadWithPosts,
  UserProfile,
} from "./models";

const page = (cursor?: string | null) => (cursor ? { params: { cursor } } : {});

@Injectable({ providedIn: "root" })
export class Api {
  readonly #http = inject(HttpClient);
  readonly #get = <T>(url: string, options = {}) => firstValueFrom(this.#http.get<T>(url, options));
  readonly #unfurlCache = new Map<string, Promise<GitHubPreview | null>>();

  boards() {
    return httpResource<Board[]>(() => `/api/boards`);
  }

  board(slug: string, cursor?: string | null, tag?: string | null) {
    const params: Record<string, string> = {};
    if (cursor) params["cursor"] = cursor;
    if (tag) params["tag"] = tag;
    return this.#get<BoardWithThreads>(`/api/boards/${slug}`, { params });
  }

  feed(options: { filter?: FeedFilter; tag?: string | null; cursor?: string | null } = {}) {
    const params: Record<string, string> = {};
    if (options.filter) params["filter"] = options.filter;
    if (options.tag) params["tag"] = options.tag;
    if (options.cursor) params["cursor"] = options.cursor;
    return this.#get<FeedPage>(`/api/feed`, { params });
  }

  tags() {
    return httpResource<TagCount[]>(() => `/api/tags`);
  }

  unfurl(url: string): Promise<GitHubPreview | null> {
    let pending = this.#unfurlCache.get(url);
    if (!pending) {
      pending = this.#get<GitHubPreview>(`/api/unfurl`, { params: { url } }).catch(() => null);
      this.#unfurlCache.set(url, pending);
    }
    return pending;
  }

  thread(id: string, cursor?: string | null) {
    return this.#get<ThreadWithPosts>(`/api/threads/${id}`, page(cursor));
  }

  post(id: string) {
    return this.#get<Post>(`/api/posts/${id}`);
  }

  user(id: Signal<string>) {
    return httpResource<UserProfile>(() => `/api/users/${id()}`);
  }

  suggestUsers(q: string) {
    return this.#get<PublicUser[]>(`/api/users`, { params: { q } });
  }

  search(
    filters: Signal<{ q: string; board?: string; author?: string; tag?: string; solved?: boolean }>,
  ) {
    return httpResource<PostRef[]>(() => {
      const f = filters();
      if (!f.q.trim()) return undefined;
      const params: Record<string, string> = { q: f.q };
      if (f.board) params["board"] = f.board;
      if (f.author) params["author"] = f.author;
      if (f.tag) params["tag"] = f.tag;
      if (f.solved) params["solved"] = "true";
      return { url: `/api/search`, params };
    });
  }

  config() {
    return httpResource<ClientConfig>(() => `/api/config`);
  }

  stats() {
    return httpResource<Stats>(() => `/api/admin/stats`);
  }

  updateBoard(slug: string, input: { name?: string; description?: string; template?: string }) {
    return firstValueFrom(this.#http.patch<Board>(`/api/boards/${slug}`, input));
  }

  deleteBoard(slug: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/boards/${slug}`));
  }

  reorderBoards(slugs: string[]) {
    return firstValueFrom(this.#http.put<Board[]>(`/api/boards`, { slugs }));
  }

  setSubscription(threadId: string, subscribed: boolean) {
    return firstValueFrom(
      this.#http.put<Thread>(`/api/threads/${threadId}/subscription`, { subscribed }),
    );
  }

  ban(userId: string, input: { reason: string; days: number | null }) {
    return firstValueFrom(this.#http.put<Ban>(`/api/users/${userId}/ban`, input));
  }

  unban(userId: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/users/${userId}/ban`));
  }

  vote(threadId: string, optionIds: string[]) {
    return firstValueFrom(
      this.#http.put<Poll>(`/api/threads/${threadId}/poll/vote`, { optionIds }),
    );
  }

  closePoll(threadId: string, closed: boolean) {
    return firstValueFrom(this.#http.patch<Poll>(`/api/threads/${threadId}/poll`, { closed }));
  }

  revisions(postId: string) {
    return this.#get<Revision[]>(`/api/posts/${postId}/revisions`);
  }

  block(userId: string, blocked: boolean) {
    return firstValueFrom(this.#http.put<void>(`/api/users/${userId}/block`, { blocked }));
  }

  conversations() {
    return httpResource<Conversation[]>(() => `/api/conversations`);
  }

  conversation(id: string, cursor?: string | null) {
    return this.#get<ConversationPage>(`/api/conversations/${id}`, page(cursor));
  }

  startConversation(userId: string, body: string) {
    return firstValueFrom(
      this.#http.post<ConversationPage>(`/api/conversations`, { userId, body }),
    );
  }

  sendMessage(conversationId: string, body: string) {
    return firstValueFrom(
      this.#http.post<Message>(`/api/conversations/${conversationId}/messages`, { body }),
    );
  }

  bookmark(threadId: string, bookmarked: boolean) {
    return firstValueFrom(
      this.#http.put<Thread>(`/api/threads/${threadId}/bookmark`, { bookmarked }),
    );
  }

  bookmarks() {
    return httpResource<Thread[]>(() => `/api/bookmarks`);
  }

  markBoardRead(slug: string) {
    return firstValueFrom(this.#http.post<void>(`/api/boards/${slug}/read`, {}));
  }

  onboard(input: { acceptRules: true; name?: string; handle?: string; emailDigest?: boolean }) {
    return firstValueFrom(this.#http.post<Me>(`/api/me/onboarding`, input));
  }

  reportMessage(messageId: string, reason: string) {
    return firstValueFrom(this.#http.post<void>(`/api/messages/${messageId}/report`, { reason }));
  }

  deleteMessage(messageId: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/messages/${messageId}`));
  }

  modLog() {
    return httpResource<ModLogEntry[]>(() => `/api/admin/log`);
  }

  updateSettings(input: { emailDigest?: boolean; handle?: string }) {
    return firstValueFrom(this.#http.patch<Me>(`/api/me/settings`, input));
  }

  exportAccount() {
    return firstValueFrom(this.#http.get<unknown>(`/api/me/export`));
  }

  deleteAccount(deleteContent: boolean) {
    return firstValueFrom(
      this.#http.post<void>(`/api/me/delete`, { deleteContent, confirm: "DELETE" }),
    );
  }

  savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string }) {
    return firstValueFrom(this.#http.post<void>(`/api/push/subscriptions`, sub));
  }

  removePushSubscription(endpoint: string) {
    return firstValueFrom(this.#http.post<void>(`/api/push/subscriptions/remove`, { endpoint }));
  }

  notifications() {
    return httpResource<Notification[]>(() => `/api/notifications`);
  }

  reports() {
    return httpResource<Report[]>(() => `/api/reports`);
  }

  createBoard(input: { slug: string; name: string; description: string; template?: string }) {
    return firstValueFrom(this.#http.post<Board>(`/api/boards`, input));
  }

  createThread(
    slug: string,
    input: {
      title: string;
      body: string;
      turnstileToken?: string;
      tags?: string[];
      poll?: { question: string; options: string[]; multiple: boolean };
    },
  ) {
    return firstValueFrom(this.#http.post<Thread>(`/api/boards/${slug}/threads`, input));
  }

  updateThread(id: string, input: { title?: string; tags?: string[] }) {
    return firstValueFrom(this.#http.patch<Thread>(`/api/threads/${id}`, input));
  }

  deleteThread(id: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/threads/${id}`));
  }

  moderateThread(id: string, input: { pinned?: boolean; locked?: boolean }) {
    return firstValueFrom(this.#http.patch<Thread>(`/api/threads/${id}/moderation`, input));
  }

  moveThread(id: string, boardSlug: string) {
    return firstValueFrom(this.#http.post<Thread>(`/api/threads/${id}/move`, { boardSlug }));
  }

  mergeThread(id: string, targetThreadId: string) {
    return firstValueFrom(this.#http.post<Thread>(`/api/threads/${id}/merge`, { targetThreadId }));
  }

  solveThread(id: string, postId: string | null) {
    return firstValueFrom(this.#http.put<Thread>(`/api/threads/${id}/solution`, { postId }));
  }

  createPost(threadId: string, input: { body: string; turnstileToken?: string }) {
    return firstValueFrom(this.#http.post<Post>(`/api/threads/${threadId}/posts`, input));
  }

  updatePost(id: string, input: { body: string }) {
    return firstValueFrom(this.#http.patch<Post>(`/api/posts/${id}`, input));
  }

  deletePost(id: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/posts/${id}`));
  }

  react(postId: string, emoji: string) {
    return firstValueFrom(this.#http.post<Reaction[]>(`/api/posts/${postId}/reactions`, { emoji }));
  }

  report(postId: string, reason: string) {
    return firstValueFrom(this.#http.post<void>(`/api/posts/${postId}/report`, { reason }));
  }

  resolveReport(id: string) {
    return firstValueFrom(this.#http.post<void>(`/api/reports/${id}/resolve`, {}));
  }

  setRole(userId: string, role: "member" | "moderator") {
    return firstValueFrom(this.#http.put<PublicUser>(`/api/users/${userId}/role`, { role }));
  }

  markNotificationsRead(ids?: string[]) {
    return firstValueFrom(this.#http.post<void>(`/api/notifications/read`, { ids }));
  }

  /** Stores an image (sent as the raw request body) and returns its URL. */
  async uploadImage(image: Blob) {
    const res = await firstValueFrom(
      this.#http.post<{ url: string }>(`/api/uploads`, image, {
        headers: { "Content-Type": image.type },
      }),
    );
    return res.url;
  }
}

/** The server's message (already in the UI language), else a generic one by status. */
export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string } | null;
    if (body?.message) return body.message;
    const byStatus: Record<
      number,
      "error.400" | "error.401" | "error.403" | "error.404" | "error.429"
    > = {
      400: "error.400",
      401: "error.401",
      403: "error.403",
      404: "error.404",
      429: "error.429",
    };
    const key = byStatus[err.status];
    return key ? t(key) : t("common.error");
  }
  return err instanceof Error ? err.message : String(err);
}
