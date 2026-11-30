import { HttpClient, HttpErrorResponse, httpResource } from "@angular/common/http";
import { Injectable, inject, signal, type Signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { API_URL } from "./api-url";
import type { Board, BoardWithThreads, Post, Thread, ThreadWithPosts } from "./models";

const AUTHOR_KEY = "community.author";

@Injectable({ providedIn: "root" })
export class Api {
  readonly #http = inject(HttpClient);

  /** Display name, remembered per browser. */
  readonly author = signal(readAuthor());

  setAuthor(name: string) {
    this.author.set(name);
    try {
      localStorage.setItem(AUTHOR_KEY, name);
    } catch {
      // storage unavailable — keep it in memory only
    }
  }

  boards() {
    return httpResource<Board[]>(() => `${API_URL}/api/boards`);
  }

  board(slug: Signal<string>) {
    return httpResource<BoardWithThreads>(() => `${API_URL}/api/boards/${slug()}`);
  }

  thread(id: Signal<string>) {
    return httpResource<ThreadWithPosts>(() => `${API_URL}/api/threads/${id()}`);
  }

  createBoard(input: { slug: string; name: string; description: string }) {
    return firstValueFrom(this.#http.post<Board>(`${API_URL}/api/boards`, input));
  }

  createThread(slug: string, input: { title: string; author: string; body: string }) {
    return firstValueFrom(this.#http.post<Thread>(`${API_URL}/api/boards/${slug}/threads`, input));
  }

  createPost(threadId: string, input: { author: string; body: string }) {
    return firstValueFrom(this.#http.post<Post>(`${API_URL}/api/threads/${threadId}/posts`, input));
  }
}

function readAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? "";
  } catch {
    return "";
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: string } | null;
    if (body?.message) return body.message;
    if (err.status === 400) return "Please check your input.";
    return err.message;
  }
  return String(err);
}
