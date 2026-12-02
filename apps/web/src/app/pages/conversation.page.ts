import { Component, effect, inject, input, signal, untracked } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { I18n } from "../i18n";
import type { Conversation, Message } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "../ui/avatar";
import { Composer } from "../ui/composer";
import { connectLive } from "../ui/live";
import { Markdown } from "../ui/markdown";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-conversation-page",
  imports: [RouterLink, FormsModule, TimeAgoPipe, Avatar, Composer, Markdown],
  template: `
    <nav class="crumbs">
      <a routerLink="/messages">messages</a> / {{ conversation()?.other?.handle ?? "…" }}
    </nav>
    @if (loadError()) {
      <p class="error">{{ loadError() }}</p>
    } @else if (!conversation()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else {
      @let c = conversation()!;
      <div class="profile-header">
        <app-avatar [name]="c.other?.name ?? '?'" [image]="c.other?.image" />
        <div class="profile-title">
          <h1>
            @if (c.other) {
              <a [routerLink]="['/u', c.other.id]">{{ c.other.name }}</a>
            } @else {
              {{ t("messages.deletedUser") }}
            }
          </h1>
        </div>
      </div>

      @if (olderCursor()) {
        <p>
          <button type="button" class="secondary" (click)="loadOlder()">
            {{ t("messages.older") }}
          </button>
        </p>
      }
      <ol class="messages" aria-live="polite">
        @for (m of messages(); track m.id) {
          <li class="message" [class.mine]="m.authorId === auth.user()?.id">
            <div class="message-meta">{{ m.author }} · {{ m.createdAt | timeAgo }}</div>
            <app-markdown [text]="m.body" />
            <div class="message-actions">
              @if (m.authorId === auth.user()?.id) {
                <button type="button" class="link" (click)="remove(m)">
                  {{ t("common.delete") }}
                </button>
              } @else if (m.authorId) {
                <button type="button" class="link" (click)="report(m)">
                  {{ t("thread.report") }}
                </button>
              }
            </div>
          </li>
        }
      </ol>

      @if (c.other) {
        <form class="form" (ngSubmit)="send()">
          <app-composer
            [(value)]="body"
            [rows]="3"
            [draftKey]="'dm:' + id()"
            [label]="t('messages.write')"
            [submitLabel]="t('messages.send')"
            [busy]="busy()"
          />
          @if (error()) {
            <p class="error" role="alert">{{ error() }}</p>
          }
        </form>
      }
    }
  `,
})
export class ConversationPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  readonly id = input.required<string>();

  protected readonly conversation = signal<Conversation | null>(null);
  protected readonly messages = signal<Message[]>([]);
  protected readonly olderCursor = signal<string | null>(null);
  protected readonly loadError = signal("");
  protected readonly body = signal("");
  protected readonly busy = signal(false);
  protected readonly error = signal("");

  constructor() {
    pageTitle(() => this.conversation()?.other?.name);
    effect((onCleanup) => {
      const id = this.id();
      untracked(() => void this.#load(id));
      onCleanup(
        connectLive(
          `/api/conversations/${id}/live`,
          () => void this.#refresh(),
          () => void this.#refresh(),
          () => undefined,
        ),
      );
    });
  }

  async #load(id: string) {
    try {
      const page = await this.#api.conversation(id);
      this.conversation.set(page.conversation);
      this.messages.set(page.messages);
      this.olderCursor.set(page.nextCursor);
      this.auth.refreshMe();
      this.#scrollToEnd();
    } catch (err) {
      this.loadError.set(errorMessage(err));
    }
  }

  /** New messages arrived: merge the latest page into what's shown. */
  async #refresh() {
    const page = await this.#api.conversation(this.id());
    const known = new Set(this.messages().map((m) => m.id));
    const fresh = page.messages.filter((m) => !known.has(m.id));
    if (fresh.length) {
      this.messages.update((list) => [...list, ...fresh]);
      this.#scrollToEnd();
    }
    this.auth.refreshMe();
  }

  protected async loadOlder() {
    const page = await this.#api.conversation(this.id(), this.olderCursor());
    this.messages.update((list) => [...page.messages, ...list]);
    this.olderCursor.set(page.nextCursor);
  }

  #scrollToEnd() {
    setTimeout(() => window.scrollTo({ top: document.body.scrollHeight }));
  }

  protected async remove(message: Message) {
    if (!confirm(this.t("messages.confirmDelete"))) return;
    try {
      await this.#api.deleteMessage(message.id);
      this.messages.update((list) => list.filter((m) => m.id !== message.id));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected async report(message: Message) {
    const reason = prompt(this.t("messages.reportPrompt"))?.trim();
    if (!reason) return;
    try {
      await this.#api.reportMessage(message.id, reason.slice(0, 500));
      alert(this.t("thread.reported"));
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected async send() {
    this.busy.set(true);
    this.error.set("");
    try {
      const message = await this.#api.sendMessage(this.id(), this.body().trim());
      this.body.set("");
      if (!this.messages().some((m) => m.id === message.id)) {
        this.messages.update((list) => [...list, message]);
      }
      this.#scrollToEnd();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
