import { Component, inject, input, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { hasKey, I18n } from "../i18n";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { Composer } from "../ui/composer";
import { ThreadRow } from "../ui/thread-row";
import { pageTitle } from "../ui/title";

const BAN_LENGTHS = [1, 7, 30];

@Component({
  selector: "app-user-page",
  imports: [RouterLink, FormsModule, TimeAgoPipe, Avatar, ThreadRow, Composer],
  template: `
    <nav class="crumbs">
      <a routerLink="/">boards</a>
    </nav>

    @if (profile.isLoading() && !profile.hasValue()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else if (profile.error()) {
      <p class="error">{{ t("user.notFound") }}</p>
    } @else if (profile.value(); as p) {
      <header class="profile-header">
        <app-avatar [name]="p.user.name" [image]="p.user.image" size="lg" />
        <div class="profile-title">
          <h1>
            {{ p.user.name }}
            @if (p.user.role !== "member") {
              <span class="tag role">{{ t(roleKey(p.user.role)) }}</span>
            }
          </h1>
          <p class="muted">
            &#64;{{ p.user.handle }} ·
            {{ t("user.joined", { when: (p.user.createdAt | timeAgo) }) }} ·
            {{ t("common.threads", { n: p.threadCount }) }} ·
            {{ t("common.posts", { n: p.postCount }) }}
          </p>
          <p class="actions">
            @if (auth.user()?.id === p.user.id) {
              <a routerLink="/profile">{{ t("user.editYours") }}</a>
            }
            <a routerLink="/search" [queryParams]="{ author: p.user.id, authorName: p.user.name }">
              {{ t("user.searchPosts") }}
            </a>
          </p>
        </div>
      </header>

      <div class="chips" [attr.aria-label]="t('rep.title')">
        <span class="chip rep-chip">{{ t("rep.total", { n: p.reputation }) }}</span>
        <span class="chip">{{ t("rep.accepted", { n: p.acceptedAnswers }) }}</span>
        <span class="chip">{{ t("rep.reactions", { n: p.reactionsReceived }) }}</span>
        @for (b of p.badges; track b) {
          <span class="tag badge-chip" [title]="badgeHint(b)">{{ badgeName(b) }}</span>
        }
      </div>

      @if (error()) {
        <p class="error" role="alert">{{ error() }}</p>
      }

      @if (auth.user() && auth.user()!.id !== p.user.id) {
        <section class="card" aria-labelledby="dm-title">
          <div class="page-head">
            <h2 id="dm-title">{{ t("messages.writeTo", { name: p.user.name }) }}</h2>
            <button type="button" class="link" (click)="toggleBlock(p.user.id, !p.blocked)">
              {{ p.blocked ? t("user.unblock") : t("user.block") }}
            </button>
          </div>
          @if (p.blocked) {
            <p class="muted">{{ t("user.blockedHint") }}</p>
          } @else {
            <form class="form" (ngSubmit)="message(p.user.id)">
              <app-composer
                [(value)]="dm"
                [rows]="3"
                [label]="t('messages.write')"
                [submitLabel]="t('messages.send')"
                [busy]="busy()"
              />
            </form>
          }
        </section>
      }

      @if (auth.isAdmin() && p.user.role !== "admin") {
        <section class="card">
          <h2>{{ t("user.role") }}</h2>
          <p class="muted">{{ t("user.roleHint") }}</p>
          <button
            type="button"
            [disabled]="busy()"
            (click)="setRole(p.user.id, p.user.role === 'moderator' ? 'member' : 'moderator')"
          >
            {{ p.user.role === "moderator" ? t("user.removeMod") : t("user.makeMod") }}
          </button>
        </section>
      }

      @if (auth.isModerator() && p.user.role === "member" && auth.user()?.id !== p.user.id) {
        <section class="card">
          <h2>{{ t("user.banTitle") }}</h2>
          @if (p.ban; as ban) {
            <p class="error">
              {{
                t("user.bannedUntil", {
                  until: ban.until ? i18n.date(ban.until) : "",
                  reason: ban.reason,
                })
              }}
            </p>
            <button type="button" class="secondary" [disabled]="busy()" (click)="unban(p.user.id)">
              {{ t("user.unban") }}
            </button>
          } @else {
            <form class="form" (ngSubmit)="ban(p.user.id)">
              <label
                >{{ t("user.banReason") }}
                <input name="reason" [(ngModel)]="banReason" required maxlength="500" />
              </label>
              <label
                >{{ t("user.banLength") }}
                <select name="days" [(ngModel)]="banDays">
                  @for (d of banLengths; track d) {
                    <option [ngValue]="d">{{ t("user.banDays", { n: d }) }}</option>
                  }
                  <option [ngValue]="null">{{ t("user.banForever") }}</option>
                </select>
              </label>
              <button type="submit" class="danger" [disabled]="busy() || !banReason.trim()">
                {{ t("user.ban") }}
              </button>
            </form>
          }
        </section>
      }

      <h2>{{ t("user.recentThreads") }}</h2>
      <ul class="list">
        @for (th of p.threads; track th.id) {
          <li><app-thread-row [thread]="th" [signedIn]="!!auth.user()" /></li>
        } @empty {
          <li class="muted">{{ t("user.noThreads") }}</li>
        }
      </ul>

      <h2>{{ t("user.recentPosts") }}</h2>
      <ul class="list">
        @for (post of p.posts; track post.postId) {
          <li>
            <a class="row" [routerLink]="['/t', post.threadId]" [fragment]="'p-' + post.postId">
              <div class="row-main">
                <strong>{{ post.threadTitle }}</strong>
                <div class="excerpt">{{ post.excerpt }}</div>
                <div class="muted">
                  {{ t("common.in", { board: post.boardName }) }} · {{ post.createdAt | timeAgo }}
                </div>
              </div>
            </a>
          </li>
        } @empty {
          <li class="muted">{{ t("user.noPosts") }}</li>
        }
      </ul>
    }
  `,
})
export class UserPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly i18n = inject(I18n);
  protected readonly t = this.i18n.t;
  /** A user id, or `@handle` (from mention links). */
  readonly id = input.required<string>();
  protected readonly profile = this.#api.user(this.id);
  protected readonly busy = signal(false);
  protected readonly error = signal("");
  protected readonly banLengths = BAN_LENGTHS;
  protected banReason = "";
  protected readonly dm = signal("");
  readonly #router = inject(Router);
  protected banDays: number | null = 7;

  constructor() {
    pageTitle(() => (this.profile.hasValue() ? this.profile.value().user.name : null));
  }

  protected badgeName(id: string) {
    const key = `badge.${id}`;
    return hasKey(key) ? this.t(key as "badge.helper") : id;
  }

  protected badgeHint(id: string) {
    const key = `badge.${id}.hint`;
    return hasKey(key) ? this.t(key as "badge.helper.hint") : "";
  }

  protected roleKey(role: "member" | "moderator" | "admin") {
    return `role.${role}` as const;
  }

  async #act(action: () => Promise<unknown>) {
    this.busy.set(true);
    this.error.set("");
    try {
      await action();
      this.profile.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected setRole(userId: string, role: "member" | "moderator") {
    return this.#act(() => this.#api.setRole(userId, role));
  }

  protected ban(userId: string) {
    return this.#act(async () => {
      await this.#api.ban(userId, { reason: this.banReason.trim(), days: this.banDays });
      this.banReason = "";
    });
  }

  protected toggleBlock(userId: string, blocked: boolean) {
    return this.#act(() => this.#api.block(userId, blocked));
  }

  protected async message(userId: string) {
    this.busy.set(true);
    this.error.set("");
    try {
      const page = await this.#api.startConversation(userId, this.dm().trim());
      this.dm.set("");
      await this.#router.navigate(["/messages", page.conversation.id]);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected unban(userId: string) {
    return this.#act(() => this.#api.unban(userId));
  }
}
