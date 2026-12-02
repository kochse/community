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
import {
  type Board,
  type FeedThread,
  type LiveEvent,
  type Poll,
  type Post,
  type PresenceEvent,
  REACTION_EMOJI,
  type Revision,
  type Thread,
} from "../models";
import { Nav } from "../nav.service";
import { connectLive, formatTyping, type LiveConnection } from "../ui/live";
import { parseTags } from "../ui/tags";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { Composer } from "../ui/composer";
import { Icon } from "../ui/icon";
import { Markdown } from "../ui/markdown";
import { pageTitle } from "../ui/title";
import { Turnstile } from "../ui/turnstile";

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    el.isContentEditable);

@Component({
  selector: "app-thread-page",
  host: {
    "(document:click)": "closePickers($event)",
    "(document:keydown.escape)": "closePickers()",
    "(document:keydown)": "onKey($event)",
  },
  imports: [RouterLink, FormsModule, TimeAgoPipe, Avatar, Composer, Markdown, Turnstile, Icon],
  template: `
    @if (loadError()) {
      <nav class="crumbs"><a routerLink="/">boards</a></nav>
      <p class="error">{{ loadError() }}</p>
    } @else if (!thread()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else {
      @let th = thread()!;
      <nav class="crumbs" [attr.aria-label]="t('common.boards')">
        <a [routerLink]="['/b', board()!.slug]">{{ board()!.slug }}</a> / thread
      </nav>

      @if (editingTitle()) {
        <form class="form title-form" (ngSubmit)="saveTitle()">
          <label
            >{{ t("board.threadTitle") }}
            <input name="title" [(ngModel)]="titleDraft" required maxlength="200" />
          </label>
          <label
            >{{ t("tags.label") }}
            <input name="tags" [(ngModel)]="tagsDraft" [placeholder]="t('tags.placeholder')" />
          </label>
          <div class="actions">
            <button type="submit" [disabled]="!titleDraft.trim()">{{ t("common.save") }}</button>
            <button type="button" class="secondary" (click)="editingTitle.set(false)">
              {{ t("common.cancel") }}
            </button>
          </div>
        </form>
      } @else {
        <div class="thread-head">
          <h1>{{ th.title }}</h1>
          <div class="actions">
            @if (auth.user()) {
              <button
                type="button"
                class="secondary"
                [title]="t('thread.followHint')"
                [attr.aria-pressed]="th.subscribed"
                (click)="toggleFollow()"
              >
                {{ th.subscribed ? t("thread.unfollow") : t("thread.follow") }}
              </button>
              <button
                type="button"
                class="secondary"
                [attr.aria-pressed]="th.bookmarked"
                (click)="toggleBookmark()"
              >
                {{ th.bookmarked ? t("bookmarks.remove") : t("bookmarks.add") }}
              </button>
            }
          </div>
        </div>
      }

      <div class="chips">
        @if (firstUnreadId(); as unreadId) {
          <a
            class="chip"
            [routerLink]="[]"
            [fragment]="'p-' + unreadId"
            (click)="jumpTo(unreadId)"
            >{{ t("thread.jumpToUnread") }}</a
          >
        }
        @if (th.solvedPostId) {
          <a
            class="chip solved"
            [routerLink]="[]"
            [fragment]="'p-' + th.solvedPostId"
            (click)="jumpTo(th.solvedPostId)"
            >✓ {{ t("thread.solvedJump") }}</a
          >
        }
        @if (th.pinned) {
          <span class="chip"><app-icon name="pin" [size]="13" /> {{ t("row.pinned") }}</span>
        }
        @if (th.locked) {
          <span class="chip"><app-icon name="lock" [size]="13" /> {{ t("row.locked") }}</span>
        }
        <span class="chip">{{ t("common.posts", { n: th.postCount }) }}</span>
        @for (tag of th.tags; track tag) {
          <a class="tag" [routerLink]="['/b', board()!.slug]" [queryParams]="{ tag }">#{{ tag }}</a>
        }
        <span
          class="chip live"
          [class.on]="live()"
          [title]="live() ? t('thread.liveHint') : t('thread.reconnecting')"
          ><span class="live-dot" aria-hidden="true"></span>
          {{ live() ? t("thread.live") : t("thread.offline") }}</span
        >
        @if (live() && presence(); as pr) {
          @if (pr.viewers > 0) {
            <span class="chip presence" [title]="presenceNames()">
              {{ t("live.viewers", { n: pr.viewers }) }}
            </span>
          }
        }
      </div>

      @if (canManage(th.authorId) || auth.isModerator()) {
        <div class="actions thread-tools">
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
            <button type="button" class="link" (click)="toggleMove()">
              {{ t("thread.move") }}
            </button>
            <button type="button" class="link" (click)="toggleMerge()">
              {{ t("thread.merge") }}
            </button>
          }
        </div>
      }
      @if (moving()) {
        <form class="card form" (ngSubmit)="moveThread()">
          <label
            >{{ t("thread.moveTo") }}
            <select name="moveBoard" [(ngModel)]="moveBoardSlug" required>
              @for (b of otherBoards(); track b.id) {
                <option [value]="b.slug">{{ b.name }}</option>
              }
            </select>
          </label>
          <div class="actions">
            <button type="submit" [disabled]="!moveBoardSlug">{{ t("thread.move") }}</button>
            <button type="button" class="secondary" (click)="moving.set(false)">
              {{ t("common.cancel") }}
            </button>
          </div>
        </form>
      }
      @if (merging()) {
        <form class="card form" (ngSubmit)="mergeThread()">
          <label
            >{{ t("thread.mergeInto") }}
            <select name="mergePick" [(ngModel)]="mergeTarget">
              <option value="">{{ t("thread.mergeSelect") }}</option>
              @for (item of mergeCandidates(); track item.thread.id) {
                <option [value]="item.thread.id">
                  {{ item.thread.title }} ({{ item.boardName }})
                </option>
              }
            </select>
          </label>
          <input
            name="mergeManual"
            [(ngModel)]="mergeManual"
            [placeholder]="t('thread.mergePlaceholder')"
            [attr.aria-label]="t('thread.mergePlaceholder')"
          />
          <div class="actions">
            <button type="submit" [disabled]="!resolvedMergeTarget()">
              {{ t("thread.merge") }}
            </button>
            <button type="button" class="secondary" (click)="merging.set(false)">
              {{ t("common.cancel") }}
            </button>
          </div>
        </form>
      }
      @if (actionError()) {
        <p class="error" role="alert">{{ actionError() }}</p>
      }

      @if (poll(); as pl) {
        <section class="card" [attr.aria-label]="t('poll.title')">
          <h2>{{ pl.question }}</h2>
          <form class="poll" (ngSubmit)="submitVote()">
            @for (o of pl.options; track o.id) {
              <label class="poll-option" [class.mine]="pl.myVotes.includes(o.id)">
                @if (showResults()) {
                  <span class="poll-fill" [style.width.%]="share(o.votes)"></span>
                }
                @if (!pl.closed && auth.user()) {
                  <input
                    [type]="pl.multiple ? 'checkbox' : 'radio'"
                    name="poll"
                    [checked]="choice().includes(o.id)"
                    (change)="pick(o.id, $any($event.target).checked)"
                  />
                }
                <span>{{ o.label }}</span>
                @if (showResults()) {
                  <span class="poll-count">{{ share(o.votes) }}% · {{ o.votes }}</span>
                }
              </label>
            }
            <div class="actions">
              @if (!pl.closed && auth.user()) {
                <button type="submit" [disabled]="busy()">
                  {{ pl.myVotes.length ? t("poll.change") : t("poll.vote") }}
                </button>
                @if (pl.myVotes.length) {
                  <button type="button" class="link" (click)="retractVote()">
                    {{ t("poll.retract") }}
                  </button>
                }
              }
              <span class="muted">
                {{ t("poll.voters", { n: pl.voters }) }}
                @if (pl.multiple) {
                  · {{ t("poll.multiple") }}
                }
                @if (pl.closed) {
                  · {{ t("poll.closed") }}
                }
              </span>
              @if (canManage(th.authorId)) {
                <button type="button" class="link" (click)="togglePoll(!pl.closed)">
                  {{ pl.closed ? t("poll.reopen") : t("poll.close") }}
                </button>
              }
            </div>
          </form>
        </section>
      }

      <ol class="posts">
        @for (p of posts(); track p.id; let i = $index) {
          <li
            class="card post"
            [id]="'p-' + p.id"
            [class.new]="isNew(p)"
            [class.answer]="p.id === th.solvedPostId"
            [class.focused]="focusedIndex() === i"
          >
            @if (p.id === th.solvedPostId) {
              <div class="answer-bar">✓ {{ t("thread.markedAnswer") }}</div>
            }
            <div class="post-body">
              <header class="post-header">
                <app-avatar [name]="p.author" [image]="p.authorImage" />
                <span class="post-meta">
                  @if (p.authorId) {
                    <a class="author" [routerLink]="['/u', p.authorId]">{{ p.author }}</a>
                    @if (p.authorReputation !== null) {
                      <span class="rep" [title]="t('rep.title')"
                        >{{ p.authorReputation
                        }}<span class="sr-only"> {{ t("rep.points") }}</span></span
                      >
                    }
                  } @else {
                    <span class="author">{{ p.author }}</span>
                  }
                  <span class="when"
                    >{{ p.createdAt | timeAgo }} ·
                    <button
                      type="button"
                      class="link permalink"
                      [title]="t('thread.copyLink')"
                      (click)="copyPermalink(p.id)"
                    >
                      {{ copiedPostId() === p.id ? t("thread.copied") : "#" + (i + 1) }}
                    </button></span
                  >
                  @if (p.editedAt) {
                    @if (canManage(p.authorId)) {
                      <button
                        type="button"
                        class="link"
                        [attr.aria-expanded]="historyFor() === p.id"
                        (click)="toggleHistory(p)"
                      >
                        {{ t("thread.edited") }}
                      </button>
                    } @else {
                      <span class="when" [title]="p.editedAt | timeAgo">{{
                        t("thread.edited")
                      }}</span>
                    }
                  }
                  @if (isNew(p)) {
                    <span class="tag new">{{ t("thread.new") }}</span>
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

              @if (historyFor() === p.id) {
                <div class="revisions">
                  @for (r of history(); track r.replacedAt) {
                    <div>
                      <div class="revision-head">
                        {{
                          t("thread.replaced", {
                            when: (r.replacedAt | timeAgo),
                            by: r.editorName ?? "?",
                          })
                        }}
                      </div>
                      <app-markdown [text]="r.body" />
                    </div>
                  } @empty {
                    <p class="muted">{{ t("common.loading") }}</p>
                  }
                </div>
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
                      <summary [attr.aria-label]="t('thread.addReaction')">+</summary>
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
            </div>
          </li>
        }
      </ol>

      @if (nextCursor()) {
        <p>
          <button type="button" class="secondary" (click)="loadMore()" [disabled]="loadingMore()">
            {{ loadingMore() ? t("common.loading") : t("thread.loadMore") }}
          </button>
        </p>
      }

      @if (typingText(); as text) {
        <p class="typing-indicator" role="status" aria-live="polite">
          <span class="typing-dots" aria-hidden="true"
            ><span></span><span></span><span></span
          ></span>
          {{ text }}
        </p>
      }

      <section id="reply" class="reply" aria-labelledby="reply-title">
        <h2 id="reply-title" class="sr-only">{{ t("thread.reply") }}</h2>
        @if (th.locked && !auth.isModerator()) {
          <p class="muted card">{{ t("thread.locked") }}</p>
        } @else if (auth.user()) {
          <form (ngSubmit)="reply()" class="form">
            <app-composer
              #replyComposer
              [value]="body()"
              (valueChange)="onReplyInput($event)"
              [rows]="4"
              [draftKey]="'reply:' + id()"
              [submitLabel]="t('thread.postReply')"
              [busy]="busy() || (auth.needsVerification() && !token())"
            />
            @if (auth.needsVerification()) {
              <p class="muted">{{ t("composer.verify") }}</p>
              <app-turnstile [siteKey]="auth.config()!.turnstileSiteKey!" [(token)]="token" />
            }
            @if (error()) {
              <p class="error" role="alert">{{ error() }}</p>
            }
          </form>
        } @else {
          <p class="muted card">
            <a class="button" routerLink="/signin">{{ t("app.signIn") }}</a>
            @if (auth.config()?.githubAuth) {
              <button type="button" class="secondary" (click)="auth.signInWithGithub()">
                {{ t("app.signInGithub") }}
              </button>
            }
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
  protected readonly poll = signal<Poll | null>(null);
  /** The viewer's selection in the poll form. */
  protected readonly choice = signal<string[]>([]);
  protected readonly historyFor = signal<string | null>(null);
  protected readonly history = signal<Revision[]>([]);
  readonly #nav = inject(Nav);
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
  protected tagsDraft = "";
  protected readonly copiedPostId = signal<string | null>(null);
  protected readonly focusedIndex = signal(-1);

  readonly #userId = computed(() => this.auth.user()?.id ?? null);
  protected readonly firstUnreadId = computed(() => {
    const seen = this.lastReadAt();
    const uid = this.#userId();
    if (!uid || !seen) return null;
    return this.posts().find((p) => p.createdAt > seen && p.authorId !== uid)?.id ?? null;
  });

  protected copyPermalink(postId: string) {
    const url = `${location.origin}/t/${encodeURIComponent(this.id())}#p-${postId}`;
    void navigator.clipboard?.writeText(url).catch(() => {});
    void this.#router.navigate([], { fragment: `p-${postId}`, replaceUrl: true });
    this.copiedPostId.set(postId);
    setTimeout(() => {
      if (this.copiedPostId() === postId) this.copiedPostId.set(null);
    }, 1500);
  }

  protected onKey(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return;
    const list = this.posts();
    if (!list.length) return;
    if (event.key === "j") {
      const next = Math.min(list.length - 1, this.focusedIndex() + 1);
      this.focusedIndex.set(next);
      this.jumpTo(list[next]!.id);
    } else if (event.key === "k") {
      const prev = Math.max(0, this.focusedIndex() <= 0 ? 0 : this.focusedIndex() - 1);
      this.focusedIndex.set(prev);
      this.jumpTo(list[prev]!.id);
    } else if (event.key === "r" && this.canReply()) {
      event.preventDefault();
      document.getElementById("reply")?.scrollIntoView({ behavior: "smooth", block: "start" });
      this.replyComposer()?.focus();
    }
  }

  protected readonly presence = signal<PresenceEvent | null>(null);
  #liveConn: LiveConnection | null = null;
  #typingExpiry: ReturnType<typeof setTimeout> | undefined;

  protected readonly presenceNames = computed(() =>
    (this.presence()?.members ?? []).map((m) => m.name).join(", "),
  );
  protected readonly typingText = computed(() =>
    formatTyping(
      (this.presence()?.typing ?? []).filter((u) => u.id !== this.#userId()).map((u) => u.name),
    ),
  );

  constructor() {
    pageTitle(() => this.thread()?.title);
    effect((onCleanup) => {
      const id = this.id();
      this.#userId(); // reload on sign-in/out: reactions and read state are per user
      untracked(() => void this.#load(id));
      const conn = connectLive(
        `/api/threads/${id}/live`,
        (event) => void this.#onLive(event),
        () => void this.#refresh(),
        (connected) => {
          this.live.set(connected);
          if (!connected) this.presence.set(null);
        },
      );
      this.#liveConn = conn;
      onCleanup(() => {
        clearTimeout(this.#typingExpiry);
        conn.close();
        if (this.#liveConn === conn) this.#liveConn = null;
      });
    });
  }

  protected onReplyInput(value: string) {
    this.body.set(value);
    if (value.trim()) this.#liveConn?.notifyTyping();
    else this.#liveConn?.stopTyping();
  }

  async #load(id: string) {
    this.loadError.set("");
    try {
      const page = await this.#api.thread(id);
      this.board.set(page.board);
      this.#nav.board.set(page.board.slug);
      this.thread.set(page.thread);
      this.#setPoll(page.poll);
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
          this.board.set(page.board);
          this.#nav.board.set(page.board.slug);
          this.poll.set(page.poll);
          if (!this.nextCursor()) {
            this.posts.set(page.posts);
            this.nextCursor.set(page.nextCursor);
          }
          break;
        }
        case "thread-deleted":
          await this.#router.navigate(["/b", this.board()?.slug ?? ""]);
          break;
        case "presence":
          this.presence.set(event);
          clearTimeout(this.#typingExpiry);
          if (event.typing.length) {
            this.#typingExpiry = setTimeout(() => {
              this.presence.update((p) => (p ? { ...p, typing: [] } : p));
            }, 5_500);
          }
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
      this.#liveConn?.stopTyping();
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

  protected toggleBookmark() {
    const th = this.thread()!;
    return this.#act(async () => this.thread.set(await this.#api.bookmark(th.id, !th.bookmarked)));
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

  #setPoll(poll: Poll | null) {
    this.poll.set(poll);
    this.choice.set(poll?.myVotes ?? []);
  }

  /** Results show once you voted, the poll closed, or you can't vote. */
  protected showResults() {
    const poll = this.poll();
    return !!poll && (poll.closed || poll.myVotes.length > 0 || !this.auth.user());
  }

  protected share(votes: number) {
    const total = this.poll()?.options.reduce((n, o) => n + o.votes, 0) ?? 0;
    return total ? Math.round((votes / total) * 100) : 0;
  }

  protected pick(optionId: string, checked: boolean) {
    const poll = this.poll();
    if (!poll) return;
    if (!poll.multiple) return this.choice.set(checked ? [optionId] : []);
    this.choice.update((ids) =>
      checked ? [...new Set([...ids, optionId])] : ids.filter((id) => id !== optionId),
    );
  }

  protected submitVote() {
    return this.#act(async () => this.#setPoll(await this.#api.vote(this.id(), this.choice())));
  }

  protected retractVote() {
    return this.#act(async () => this.#setPoll(await this.#api.vote(this.id(), [])));
  }

  protected togglePoll(closed: boolean) {
    return this.#act(async () => this.#setPoll(await this.#api.closePoll(this.id(), closed)));
  }

  protected toggleHistory(post: Post) {
    if (this.historyFor() === post.id) return this.historyFor.set(null);
    this.history.set([]);
    this.historyFor.set(post.id);
    return this.#act(async () => this.history.set(await this.#api.revisions(post.id)));
  }

  protected startTitleEdit() {
    this.tagsDraft = this.thread()!.tags.join(", ");
    this.titleDraft = this.thread()!.title;
    this.editingTitle.set(true);
  }

  protected saveTitle() {
    return this.#act(async () => {
      this.thread.set(
        await this.#api.updateThread(this.id(), {
          title: this.titleDraft.trim(),
          tags: parseTags(this.tagsDraft),
        }),
      );
      this.editingTitle.set(false);
    });
  }

  protected readonly moving = signal(false);
  protected readonly merging = signal(false);
  protected readonly allBoards = signal<Board[]>([]);
  protected readonly mergeCandidates = signal<FeedThread[]>([]);
  protected moveBoardSlug = "";
  protected mergeTarget = "";
  protected mergeManual = "";

  protected readonly otherBoards = computed(() => {
    const currentId = this.board()?.id;
    return this.allBoards().filter((b) => b.id !== currentId);
  });

  protected resolvedMergeTarget(): string {
    const manual = this.mergeManual.trim();
    if (manual) {
      const m = /\/t\/([^/?#]+)/.exec(manual);
      return m ? decodeURIComponent(m[1]!) : manual;
    }
    return this.mergeTarget;
  }

  protected async toggleMove() {
    this.merging.set(false);
    if (this.moving()) return this.moving.set(false);
    this.moving.set(true);
    await this.#act(async () => {
      const res = await fetch("/api/boards");
      if (res.ok) {
        const list = (await res.json()) as Board[];
        this.allBoards.set(list);
        const first = list.find((b) => b.id !== this.board()?.id);
        this.moveBoardSlug = first?.slug ?? "";
      }
    });
  }

  protected async toggleMerge() {
    this.moving.set(false);
    if (this.merging()) return this.merging.set(false);
    this.merging.set(true);
    this.mergeTarget = "";
    this.mergeManual = "";
    await this.#act(async () => {
      const page = await this.#api.feed({ filter: "active" });
      this.mergeCandidates.set(page.items.filter((i) => i.thread.id !== this.id()));
    });
  }

  protected moveThread() {
    if (!this.moveBoardSlug) return;
    return this.#act(async () => {
      const updated = await this.#api.moveThread(this.id(), this.moveBoardSlug);
      this.thread.set(updated);
      const target = this.allBoards().find((b) => b.slug === this.moveBoardSlug);
      if (target) {
        this.board.set(target);
        this.#nav.board.set(target.slug);
      }
      this.moving.set(false);
    });
  }

  protected mergeThread() {
    const targetId = this.resolvedMergeTarget();
    if (!targetId) return;
    if (!confirm(this.t("thread.confirmMerge"))) return;
    return this.#act(async () => {
      const target = await this.#api.mergeThread(this.id(), targetId);
      this.merging.set(false);
      await this.#router.navigate(["/t", target.id]);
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
