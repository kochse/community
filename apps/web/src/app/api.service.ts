import { HttpClient, HttpErrorResponse, httpResource } from "@angular/common/http";
import { Injectable, inject, type Signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  Board,
  BoardWithThreads,
  Notification,
  Post,
  PostRef,
  PublicUser,
  Reaction,
  Report,
  Thread,
  ThreadWithPosts,
  UserProfile,
} from "./models";

const page = (cursor?: string | null) => (cursor ? { params: { cursor } } : {});

@Injectable({ providedIn: "root" })
export class Api {
  readonly #http = inject(HttpClient);
  readonly #get = <T>(url: string, options = {}) => firstValueFrom(this.#http.get<T>(url, options));

  boards() {
    return httpResource<Board[]>(() => `/api/boards`);
  }

  board(slug: string, cursor?: string | null) {
    return this.#get<BoardWithThreads>(`/api/boards/${slug}`, page(cursor));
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

  search(q: Signal<string>) {
    return httpResource<PostRef[]>(() =>
      q().trim() ? { url: `/api/search`, params: { q: q() } } : undefined,
    );
  }

  notifications() {
    return httpResource<Notification[]>(() => `/api/notifications`);
  }

  reports() {
    return httpResource<Report[]>(() => `/api/reports`);
  }

  createBoard(input: { slug: string; name: string; description: string }) {
    return firstValueFrom(this.#http.post<Board>(`/api/boards`, input));
  }

  createThread(slug: string, input: { title: string; body: string }) {
    return firstValueFrom(this.#http.post<Thread>(`/api/boards/${slug}/threads`, input));
  }

  updateThread(id: string, input: { title: string }) {
    return firstValueFrom(this.#http.patch<Thread>(`/api/threads/${id}`, input));
  }

  deleteThread(id: string) {
    return firstValueFrom(this.#http.delete<void>(`/api/threads/${id}`));
  }

  moderateThread(id: string, input: { pinned?: boolean; locked?: boolean }) {
    return firstValueFrom(this.#http.patch<Thread>(`/api/threads/${id}/moderation`, input));
  }

  solveThread(id: string, postId: string | null) {
    return firstValueFrom(this.#http.put<Thread>(`/api/threads/${id}/solution`, { postId }));
  }

  createPost(threadId: string, input: { body: string }) {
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

export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string } | null;
    if (body?.message) return body.message;
    if (err.status === 400) return "Please check your input.";
    if (err.status === 401) return "Please sign in to post.";
    if (err.status === 403) return "You're not allowed to do that.";
    if (err.status === 429) return "Slow down — try again in a minute.";
    return err.message;
  }
  return String(err);
}
