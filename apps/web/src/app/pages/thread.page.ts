import { Component, computed, effect, inject, input, signal, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { type Board, type LiveEvent, type Post, REACTION_EMOJI, type Thread } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { Composer } from "../ui/composer";
import { Markdown } from "../ui/markdown";

/**
 * Keeps a WebSocket to the thread's live room open, reconnecting with backoff, and calls
 * `onEvent` for each event. `onReconnect` runs after a dropped connection comes back, since
 * events may have been missed meanwhile.
 */
function connectLive(
  threadId: string,
  onEvent: (event: LiveEvent) => void,
  onReconnect: () => void,
  onStatus: (connected: boolean) => void,
): () => void {
  let socket: WebSocket | undefined;
  let ping: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let closed = false;

  const open = () => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/api/threads/${threadId}/live`);
    socket = ws;
    ws.addEventListener("open", () => {
      onStatus(true);
      if (attempts > 0) onReconnect();
      attempts = 0;
      ping = setInterval(() => ws.send("ping"), 30_000);
    });
    ws.addEventListener("message", (message) => {
      if (message.data === "pong") return;
      try {
        onEvent(JSON.parse(message.data as string) as LiveEvent);
      } catch {
        // ignore malformed events
      }
    });
    ws.addEventListener("close", () => {
      clearInterval(ping);
      onStatus(false);
      if (closed) return;
      const delay = Math.min(30_000, 1000 * 2 ** attempts++);
      retry = setTimeout(open, delay);
    });
  };
  open();

  return () => {
    closed = true;
    clearTimeout(retry);
    clearInterval(ping);
    socket?.close();
  };
}

@Component({
  selector: "app-thread-page",
  imports: [RouterLink, FormsModule, TimeAgoPipe, Avatar, Composer, Markdown],
  template: `
    @if (loadError()) {
      <nav class="crumbs"><a routerLink="/">Boards</a></nav>
      <p class="error">{{ loadError() }}</p>
    } @else if (!thread()) {
      <p class="muted">Loading…</p>
    } @else {
      @let t = thread()!;
      <nav class="crumbs">
        <a routerLink="/">Boards</a> /
        <a [routerLink]="['/b', board()!.slug]">{{ board()!.name }}</a>
      </nav>

      @if (editingTitle()) {
        <form class="form title-form" (ngSubmit)="saveTitle()">
          <input
            name="title"
            [(ngModel)]="titleDraft"
            required
            maxlength="200"
            aria-label="Title"
          />
          <div class="actions">
            <button type="submit" [disabled]="!titleDraft.trim()">Save</button>
            <button type="button" class="secondary" (click)="editingTitle.set(false)">
              Cancel
            </button>
          </div>
        </form>
      } @else {
        <h1>
          @if (t.pinned) {
            <span title="Pinned">📌</span>
          }
          @if (t.locked) {
            <span title="Locked">🔒</span>
          }
          {{ t.title }}
          @if (t.solvedPostId) {
            <span class="tag solved">✓ Solved</span>
          }
        </h1>
      }

      <div class="thread-tools">
        @if (t.solvedPostId) {
          <a [routerLink]="[]" [fragment]="'p-' + t.solvedPostId" (click)="jumpTo(t.solvedPostId)">
            Jump to answer
          </a>
        }
        @if (canManage(t.authorId)) {
          <button type="button" class="link" (click)="startTitleEdit()">Edit title</button>
          <button type="button" class="link danger" (click)="deleteThread()">Delete thread</button>
        }
        @if (auth.isModerator()) {
          <button type="button" class="link" (click)="moderate({ pinned: !t.pinned })">
            {{ t.pinned ? "Unpin" : "Pin" }}
          </button>
          <button type="button" class="link" (click)="moderate({ locked: !t.locked })">
            {{ t.locked ? "Unlock" : "Lock" }}
          </button>
        }
        <span
          class="live"
          [class.on]="live()"
          [title]="live() ? 'New posts appear automatically' : 'Reconnecting…'"
          >● {{ live() ? "live" : "offline" }}</span
        >
      </div>
      @if (actionError()) {
        <p class="error">{{ actionError() }}</p>
      }

      <ol class="posts">
        @for (p of posts(); track p.id; let i = $index) {
          <li
            class="card post"
            [id]="'p-' + p.id"
            [class.new]="isNew(p)"
            [class.answer]="p.id === t.solvedPostId"
          >
            <header class="muted post-header">
              <app-avatar [name]="p.author" [image]="p.authorImage" />
              <span class="post-meta">
                @if (p.authorId) {
                  <a [routerLink]="['/u', p.authorId]"
                    ><strong>{{ p.author }}</strong></a
                  >
                } @else {
                  <strong>{{ p.author }}</strong>
                }
                · {{ p.createdAt | timeAgo }}
                @if (p.editedAt) {
                  · <span [title]="'Edited ' + (p.editedAt | timeAgo)">edited</span>
                }
                · #{{ i + 1 }}
                @if (isNew(p)) {
                  <span class="tag new">new</span>
                }
                @if (p.id === t.solvedPostId) {
                  <span class="tag solved">✓ Answer</span>
                }
              </span>
            </header>

            @if (editingId() === p.id) {
              <form class="form" (ngSubmit)="saveEdit(p)">
                <app-composer [(value)]="editDraft" name="edit" />
                <div class="actions">
                  <button type="submit" [disabled]="!editDraft().trim()">Save</button>
                  <button type="button" class="secondary" (click)="editingId.set(null)">
                    Cancel
                  </button>
                </div>
              </form>
            } @else {
              <app-markdown class="body" [text]="p.body" />
            }

            <footer class="post-footer">
              <div class="reactions">
                @for (r of p.reactions; track r.emoji) {
                  <button
                    type="button"
                    class="reaction"
                    [class.mine]="r.mine"
                    [disabled]="!auth.user()"
                    [attr.aria-pressed]="r.mine"
                    (click)="react(p, r.emoji)"
                  >
                    {{ r.emoji }} {{ r.count }}
                  </button>
                }
                @if (auth.user()) {
                  <details class="reaction-picker">
                    <summary aria-label="Add reaction">☺︎+</summary>
                    <div class="picker">
                      @for (e of emoji; track e) {
                        <button
                          type="button"
                          class="reaction"
                          (click)="react(p, e); closePicker($event)"
                        >
                          {{ e }}
                        </button>
                      }
                    </div>
                  </details>
                }
              </div>
              <div class="post-actions">
                @if (i > 0 && canManage(t.authorId)) {
                  <button
                    type="button"
                    class="link"
                    (click)="solve(p.id === t.solvedPostId ? null : p.id)"
                  >
                    {{ p.id === t.solvedPostId ? "Unmark answer" : "Mark as answer" }}
                  </button>
                }
                @if (canManage(p.authorId) && editingId() !== p.id) {
                  <button type="button" class="link" (click)="startEdit(p)">Edit</button>
                  @if (i > 0) {
                    <button type="button" class="link danger" (click)="deletePost(p)">
                      Delete
                    </button>
                  }
                }
                @if (auth.user() && p.authorId !== auth.user()!.id) {
                  <button type="button" class="link" (click)="report(p)">Report</button>
                }
              </div>
            </footer>
          </li>
        }
      </ol>

      @if (nextCursor()) {
        <button type="button" class="secondary" (click)="loadMore()" [disabled]="loadingMore()">
          {{ loadingMore() ? "Loading…" : "Load more replies" }}
        </button>
      }

      <section class="card">
        <h2>Reply</h2>
        @if (t.locked && !auth.isModerator()) {
          <p class="muted">🔒 This thread is locked.</p>
        } @else if (auth.user()) {
          <form (ngSubmit)="reply()" class="form">
            <app-composer [(value)]="body" [rows]="4" />
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button type="submit" [disabled]="busy() || !body().trim()">Post reply</button>
          </form>
        } @else {
          <p class="muted">
            <button type="button" (click)="auth.signInWithGoogle()">Sign in with Google</button>
            to post.
          </p>
        }
      </section>
    }
  `,
})
export class ThreadPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly id = input.required<string>();
  protected readonly emoji = REACTION_EMOJI;

  protected readonly board = signal<Board | null>(null);
  protected readonly thread = signal<Thread | null>(null);
  protected readonly posts = signal<Post[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  /** When the viewer last read this thread, before this visit. */
  protected readonly lastReadAt = signal<string | null>(null);
  protected readonly loadError = signal("");
  protected readonly loadingMore = signal(false);
  protected readonly actionError = signal("");
  protected readonly live = signal(false);

  protected readonly body = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected readonly editingId = signal<string | null>(null);
  protected readonly editDraft = signal("");
  protected readonly editingTitle = signal(false);
  protected titleDraft = "";

  readonly #userId = computed(() => this.auth.user()?.id ?? null);

  constructor() {
    effect((onCleanup) => {
      const id = this.id();
      this.#userId(); // reload on sign-in/out: reactions and read state are per user
      untracked(() => void this.#load(id));
      const disconnect = connectLive(
        id,
        (event) => void this.#onLive(event),
        () => void this.#refresh(),
        (connected) => this.live.set(connected),
      );
      onCleanup(disconnect);
    });
  }

  async #load(id: string) {
    this.loadError.set("");
    try {
      const page = await this.#api.thread(id);
      this.board.set(page.board);
      this.thread.set(page.thread);
      this.lastReadAt.set(page.thread.lastReadAt);
      this.posts.set(page.posts);
      this.nextCursor.set(page.nextCursor);
      this.auth.refreshMe(); // viewing marks this thread's notifications read
      await this.#revealFragment();
    } catch (err) {
      this.loadError.set(errorMessage(err));
    }
  }

  /** After a reconnect: refetch the thread and the pages already shown. */
  async #refresh() {
    const id = this.id();
    let page = await this.#api.thread(id);
    const posts = [...page.posts];
    while (page.nextCursor && posts.length < this.posts().length) {
      page = await this.#api.thread(id, page.nextCursor);
      posts.push(...page.posts);
    }
    this.thread.set(page.thread);
    this.posts.set(posts);
    this.nextCursor.set(page.nextCursor);
  }

  /** Loads pages until the post named in the URL fragment (`#p-<id>`) is shown, then scrolls to it. */
  async #revealFragment() {
    const fragment = this.#route.snapshot.fragment;
    if (!fragment?.startsWith("p-")) return;
    const postId = fragment.slice(2);
    for (let i = 0; i < 20 && this.nextCursor() && !this.#has(postId); i++) await this.loadMore();
    this.jumpTo(postId);
  }

  #has(postId: string) {
    return this.posts().some((p) => p.id === postId);
  }

  protected jumpTo(postId: string) {
    setTimeout(() => document.getElementById(`p-${postId}`)?.scrollIntoView({ block: "start" }));
  }

  async #onLive(event: LiveEvent) {
    try {
      switch (event.type) {
        case "post": {
          const post = await this.#api.post(event.postId);
          this.#upsert(post);
          break;
        }
        case "post-deleted":
          this.#remove(event.postId);
          break;
        case "thread": {
          const page = await this.#api.thread(this.id());
          this.thread.set(page.thread);
          break;
        }
        case "thread-deleted":
          await this.#router.navigate(["/b", this.board()?.slug ?? ""]);
          break;
      }
    } catch {
      // The next event or reconnect will catch up.
    }
  }

  /** Replaces a post in place, or appends it if we're showing the end of the thread. */
  #upsert(post: Post) {
    if (this.#has(post.id)) {
      this.posts.update((list) => list.map((p) => (p.id === post.id ? post : p)));
    } else if (!this.nextCursor()) {
      this.posts.update((list) => [...list, post]);
      this.thread.update(
        (t) => t && { ...t, postCount: t.postCount + 1, lastPostAt: post.createdAt },
      );
    }
  }

  #remove(postId: string) {
    if (!this.#has(postId)) return;
    this.posts.update((list) => list.filter((p) => p.id !== postId));
    this.thread.update((t) => t && { ...t, postCount: t.postCount - 1 });
  }

  protected isNew(post: Post) {
    const seen = this.lastReadAt();
    return (
      !!this.auth.user() &&
      seen !== null &&
      post.createdAt > seen &&
      post.authorId !== this.#userId()
    );
  }

  /** Authors can change their own things; moderators can change anything. */
  protected canManage(authorId: string | null) {
    const user = this.auth.user();
    return !!user && (authorId === user.id || this.auth.isModerator());
  }

  protected async loadMore() {
    this.loadingMore.set(true);
    try {
      const page = await this.#api.thread(this.id(), this.nextCursor());
      const known = new Set(this.posts().map((p) => p.id));
      this.posts.update((list) => [...list, ...page.posts.filter((p) => !known.has(p.id))]);
      this.nextCursor.set(page.nextCursor);
    } catch (err) {
      this.actionError.set(errorMessage(err));
    } finally {
      this.loadingMore.set(false);
    }
  }

  async #act(action: () => Promise<unknown>) {
    this.actionError.set("");
    try {
      await action();
    } catch (err) {
      this.actionError.set(errorMessage(err));
    }
  }

  protected async reply() {
    this.busy.set(true);
    this.error.set("");
    try {
      const post = await this.#api.createPost(this.id(), { body: this.body().trim() });
      this.body.set("");
      this.#upsert(post);
      while (this.nextCursor()) await this.loadMore();
      this.jumpTo(post.id);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected react(post: Post, emoji: string) {
    return this.#act(async () => {
      const reactions = await this.#api.react(post.id, emoji);
      this.posts.update((list) => list.map((p) => (p.id === post.id ? { ...p, reactions } : p)));
    });
  }

  protected closePicker(event: Event) {
    (event.target as HTMLElement).closest("details")?.removeAttribute("open");
  }

  protected startEdit(post: Post) {
    this.editDraft.set(post.body);
    this.editingId.set(post.id);
  }

  protected saveEdit(post: Post) {
    return this.#act(async () => {
      this.#upsert(await this.#api.updatePost(post.id, { body: this.editDraft().trim() }));
      this.editingId.set(null);
    });
  }

  protected deletePost(post: Post) {
    if (!confirm("Delete this post?")) return;
    return this.#act(async () => {
      await this.#api.deletePost(post.id);
      this.#remove(post.id);
    });
  }

  protected report(post: Post) {
    const reason = prompt("Why are you reporting this post?")?.trim();
    if (!reason) return;
    return this.#act(async () => {
      await this.#api.report(post.id, reason.slice(0, 500));
      alert("Thanks — a moderator will take a look.");
    });
  }

  protected solve(postId: string | null) {
    return this.#act(async () => this.thread.set(await this.#api.solveThread(this.id(), postId)));
  }

  protected moderate(change: { pinned?: boolean; locked?: boolean }) {
    return this.#act(async () =>
      this.thread.set(await this.#api.moderateThread(this.id(), change)),
    );
  }

  protected startTitleEdit() {
    this.titleDraft = this.thread()!.title;
    this.editingTitle.set(true);
  }

  protected saveTitle() {
    return this.#act(async () => {
      this.thread.set(await this.#api.updateThread(this.id(), { title: this.titleDraft.trim() }));
      this.editingTitle.set(false);
    });
  }

  protected deleteThread() {
    if (!confirm("Delete this thread and all its posts?")) return;
    return this.#act(async () => {
      const slug = this.board()!.slug;
      await this.#api.deleteThread(this.id());
      await this.#router.navigate(["/b", slug]);
    });
  }
}
