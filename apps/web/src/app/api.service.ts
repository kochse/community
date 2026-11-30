import { HttpClient, HttpErrorResponse, httpResource } from "@angular/common/http";
import { Injectable, inject, type Signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { Board, BoardWithThreads, Post, Thread, ThreadWithPosts } from "./models";

@Injectable({ providedIn: "root" })
export class Api {
  readonly #http = inject(HttpClient);

  boards() {
    return httpResource<Board[]>(() => `/api/boards`);
  }

  board(slug: Signal<string>) {
    return httpResource<BoardWithThreads>(() => `/api/boards/${slug()}`);
  }

  thread(id: Signal<string>) {
    return httpResource<ThreadWithPosts>(() => `/api/threads/${id()}`);
  }

  createBoard(input: { slug: string; name: string; description: string }) {
    return firstValueFrom(this.#http.post<Board>(`/api/boards`, input));
  }

  createThread(slug: string, input: { title: string; body: string }) {
    return firstValueFrom(this.#http.post<Thread>(`/api/boards/${slug}/threads`, input));
  }

  createPost(threadId: string, input: { body: string }) {
    return firstValueFrom(this.#http.post<Post>(`/api/threads/${threadId}/posts`, input));
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string } | null;
    if (body?.message) return body.message;
    if (err.status === 400) return "Please check your input.";
    if (err.status === 401) return "Please sign in to post.";
    return err.message;
  }
  return String(err);
}
