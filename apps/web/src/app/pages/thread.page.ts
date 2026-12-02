import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import { type Board, type LiveEvent, type Post, REACTION_EMOJI, type Thread } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { Composer } from "../ui/composer";
import { Markdown } from "../ui/markdown";
import { pageTitle } from "../ui/title";
import { Turnstile } from "../ui/turnstile";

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
  host: {
    "(document:click)": "closePickers($event)",
    "(document:keydown.escape)": "closePickers()",
  },
  imports: [RouterLink, FormsModule, TimeAgoPipe, Avatar, Composer, Markdown, Turnstile],
  template: `
    @if (loadError()) {
      <nav class="crumbs">
        <a routerLink="/">{{ t("common.boards") }}</a>
      </nav>
      <p class="error">{{ loadError() }}</p>
    } @else if (!thread()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else {
      @let th = thread()!;
      <nav class="crumbs">
        <a routerLink="/">{{ t("common.boards") }}</a> /
        <a [routerLink]="['/b', board()!.slug]">{{ board()!.name }}</a>
      </nav>

      @if (editingTitle()) {
        <form class="form title-form" (ngSubmit)="saveTitle()">
          <input
            name="title"
            [(ngModel)]="titleDraft"
            required
            maxlength="200"
            [attr.aria-label]="t('board.threadTitle')"
          />
          <div class="actions">
            <button type="submit" [disabled]="!titleDraft.trim()">{{ t("common.save") }}</button>
            <button type="button" class="secondary" (click)="editingTitle.set(false)">
              {{ t("common.cancel") }}
            </button>
          </div>
        </form>
      } @else {
        <h1>
          @if (th.pinned) {
            <span [title]="t('row.pinned')">📌</span>
          }
          @if (th.locked) {
            <span [title]="t('row.locked')">🔒</span>
          }
          {{ th.title }}
          @if (th.solvedPostId) {
            <span class="tag solved">{{ t("row.solved") }}</span>
          }
        </h1>
      }

      <div class="thread-tools">
        @if (th.solvedPostId) {
          <a
            [routerLink]="[]"
            [fragment]="'p-' + th.solvedPostId"
            (click)="jumpTo(th.solvedPostId)"
          >
            {{ t("thread.jumpToAnswer") }}
          </a>
        }
        @if (auth.user()) {
          <button
            type="button"
            class="link"
            [title]="t('thread.followHint')"
            [attr.aria-pressed]="th.subscribed"
            (click)="toggleFollow()"
          >
            {{ th.subscribed ? t("thread.following") : t("thread.follow") }}
          </button>
        }
        @if (canManage(th.authorId)) {
          <button type="button" class="link" (click)="startTitleEdit()">
            {{ t("thread.editTitle") }}
          </button>
          <button type="button" class="link danger" (click)="deleteThread()">
            {{ t("thread.delete") }}
          </button>
        }
        @if (auth.isModerator()) {
          <button type="button" class="link" (click)="moderate({ pinned: !th.pinned })">
            {{ th.pinned ? t("thread.unpin") : t("thread.pin") }}
          </button>
          <button type="button" class="link" (click)="moderate({ locked: !th.locked })">
            {{ th.locked ? t("thread.unlock") : t("thread.lock") }}
          </button>
        }
        <span
          class="live"
          [class.on]="live()"
          [title]="live() ? t('thread.liveHint') : t('thread.reconnecting')"
          >● {{ live() ? t("thread.live") : t("thread.offline") }}</span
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
            [class.answer]="p.id === th.solvedPostId"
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
                  · <span [title]="p.editedAt | timeAgo">{{ t("thread.edited") }}</span>
                }
                · #{{ i + 1 }}
                @if (isNew(p)) {
                  <span class="tag new">{{ t("thread.new") }}</span>
                }
                @if (p.id === th.solvedPostId) {
                  <span class="tag solved">{{ t("thread.answer") }}</span>
                }
              </span>
            </header>

            @if (editingId() === p.id) {
              <form class="form" (ngSubmit)="saveEdit(p)">
                <app-composer [(value)]="editDraft" name="edit" />
                <div class="actions">
                  <button type="submit" [disabled]="!editDraft().trim()">
                    {{ t("common.save") }}
                  </button>
                  <button type="button" class="secondary" (click)="editingId.set(null)">
                    {{ t("common.cancel") }}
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
                    <summary [attr.aria-label]="t('thread.addReaction')">☺︎+</summary>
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
                @if (i > 0 && canManage(th.authorId)) {
                  <button
                    type="button"
                    class="link"
                    (click)="solve(p.id === th.solvedPostId ? null : p.id)"
                  >
                    {{
                      p.id === th.solvedPostId ? t("thread.unmarkAnswer") : t("thread.markAnswer")
                    }}
                  </button>
                }
                @if (canReply()) {
                  <button type="button" class="link" (click)="quote(p)">
                    {{ t("thread.quote") }}
                  </button>
                }
                @if (canManage(p.authorId) && editingId() !== p.id) {
                  <button type="button" class="link" (click)="startEdit(p)">
                    {{ t("common.edit") }}
                  </button>
                  @if (i > 0) {
                    <button type="button" class="link danger" (click)="deletePost(p)">
                      {{ t("common.delete") }}
                    </button>
                  }
                }
                @if (auth.user() && p.authorId !== auth.user()!.id) {
                  <button type="button" class="link" (click)="report(p)">
                    {{ t("thread.report") }}
                  </button>
                }
              </div>
            </footer>
          </li>
        }
      </ol>

      @if (nextCursor()) {
        <button type="button" class="secondary" (click)="loadMore()" [disabled]="loadingMore()">
          {{ loadingMore() ? t("common.loading") : t("thread.loadMore") }}
        </button>
      }

      <section class="card" id="reply">
        <h2>{{ t("thread.reply") }}</h2>
        @if (th.locked && !auth.isModerator()) {
          <p class="muted">{{ t("thread.locked") }}</p>
        } @else if (auth.user()) {
          <form (ngSubmit)="reply()" class="form">
            <app-composer #replyComposer [(value)]="body" [rows]="4" [draftKey]="'reply:' + id()" />
            @if (auth.needsVerification()) {
              <p class="muted">{{ t("composer.verify") }}</p>
              <app-turnstile [siteKey]="auth.config()!.turnstileSiteKey!" [(token)]="token" />
            }
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button
              type="submit"
              [disabled]="busy() || !body().trim() || (auth.needsVerification() && !token())"
            >
              {{ t("thread.postReply") }}
            </button>
          </form>
        } @else {
          <p class="muted">
            <button type="button" (click)="auth.signInWithGoogle()">{{ t("app.signIn") }}</button>
            {{ t("board.signInToPost") }}
          </p>
        }
      </section>
    }
  `,
})
export class ThreadPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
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
  protected readonly token = signal("");
  private readonly turnstile = viewChild(Turnstile);
  private readonly replyComposer = viewChild<Composer>("replyComposer");
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  protected readonly editingId = signal<string | null>(null);
  protected readonly editDraft = signal("");
  protected readonly editingTitle = signal(false);
  protected titleDraft = "";

  readonly #userId = computed(() => this.auth.user()?.id ?? null);

  constructor() {
    pageTitle(() => this.thread()?.title);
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
      const post = await this.#api.createPost(this.id(), {
        body: this.body().trim(),
        turnstileToken: this.token() || undefined,
      });
      this.body.set("");
      if (this.auth.needsVerification()) this.auth.refreshMe();
      this.#upsert(post);
      while (this.nextCursor()) await this.loadMore();
      this.jumpTo(post.id);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.turnstile()?.reset();
    } finally {
      this.busy.set(false);
    }
  }

  protected canReply() {
    const th = this.thread();
    return !!this.auth.user() && !!th && (!th.locked || this.auth.isModerator());
  }

  protected toggleFollow() {
    const th = this.thread()!;
    return this.#act(async () =>
      this.thread.set(await this.#api.setSubscription(th.id, !th.subscribed)),
    );
  }

  /** Adds the post as a Markdown quote to the reply and moves there. */
  protected quote(post: Post) {
    const quoted = post.body
      .trim()
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    const block = `> **${this.t("thread.wrote", { name: post.author })}**\n${quoted}\n\n`;
    this.body.update((text) => (text.trim() ? `${text.trimEnd()}\n\n${block}` : block));
    document.getElementById("reply")?.scrollIntoView({ behavior: "smooth", block: "start" });
    this.replyComposer()?.focus();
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

  /** Closes open reaction pickers, except the one that was clicked (Escape closes all). */
  protected closePickers(event?: Event) {
    const inside = (event?.target as Element | undefined)?.closest?.("details.reaction-picker");
    for (const picker of document.querySelectorAll("details.reaction-picker[open]")) {
      if (picker !== inside) picker.removeAttribute("open");
    }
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
    if (!confirm(this.t("thread.confirmDeletePost"))) return;
    return this.#act(async () => {
      await this.#api.deletePost(post.id);
      this.#remove(post.id);
    });
  }

  protected report(post: Post) {
    const reason = prompt(this.t("thread.reportPrompt"))?.trim();
    if (!reason) return;
    return this.#act(async () => {
      await this.#api.report(post.id, reason.slice(0, 500));
      alert(this.t("thread.reported"));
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
    if (!confirm(this.t("thread.confirmDeleteThread"))) return;
    return this.#act(async () => {
      const slug = this.board()!.slug;
      await this.#api.deleteThread(this.id());
      await this.#router.navigate(["/b", slug]);
    });
  }
}
