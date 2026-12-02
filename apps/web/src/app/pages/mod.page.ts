import { HttpErrorResponse } from "@angular/common/http";
import { Component, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import { hasKey, I18n } from "../i18n";
import type { Report } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";
import { pageTitle } from "../ui/title";

@Component({
  selector: "app-mod-page",
  imports: [RouterLink, TimeAgoPipe],
  template: `
    <nav class="crumbs">
      <a routerLink="/">boards</a>
    </nav>
    <div class="page-head">
      <h1>{{ t("mod.title") }}</h1>
      @if (auth.isModerator()) {
        <a routerLink="/admin">{{ t("mod.dashboard") }} →</a>
      }
    </div>

    @if (!auth.isModerator()) {
      <p class="muted">{{ t("mod.onlyMods") }}</p>
    } @else if (reports.isLoading() && !reports.hasValue()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else if (reports.error()) {
      <p class="error">{{ t("mod.loadError") }}</p>
    } @else {
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
      <h2>{{ t("mod.open") }}</h2>
      <ul class="list">
        @for (r of reports.value() ?? []; track r.id) {
          <li class="report">
            <div class="muted">
              <a [routerLink]="['/u', r.reporterId]">{{ r.reporterName }}</a>
              {{ t("mod.reported", { when: (r.createdAt | timeAgo) }) }}
              <strong>{{ r.reason }}</strong>
            </div>
            @if (r.post; as post) {
              <blockquote>
                <a [routerLink]="['/t', post.threadId]" [fragment]="'p-' + post.postId">
                  {{ post.threadTitle }}
                </a>
                — {{ post.author }}
                <div class="excerpt">{{ post.excerpt }}</div>
              </blockquote>
            }
            @if (r.message; as message) {
              <blockquote>
                <span class="tag">{{ t("mod.privateMessage") }}</span>
                @if (message.authorId) {
                  <a [routerLink]="['/u', message.authorId]">{{ message.author }}</a>
                } @else {
                  {{ message.author }}
                }
                · {{ message.createdAt | timeAgo }}
                <div class="excerpt">{{ message.body }}</div>
              </blockquote>
            }
            <div class="actions">
              <button type="button" class="secondary" (click)="resolve(r)">
                {{ t("mod.dismiss") }}
              </button>
              @if (r.post) {
                <button type="button" class="danger" (click)="removePost(r)">
                  {{ t("mod.deletePost") }}
                </button>
              } @else {
                <button type="button" class="danger" (click)="removeMessage(r)">
                  {{ t("mod.deleteMessage") }}
                </button>
              }
            </div>
          </li>
        } @empty {
          <li class="muted">{{ t("mod.empty") }}</li>
        }
      </ul>
    }

    @if (auth.isModerator()) {
      <h2>{{ t("log.title") }}</h2>
      @if (log.hasValue()) {
        <div class="list table-scroll">
          <table class="log-table">
            <thead>
              <tr>
                <th scope="col">{{ t("log.when") }}</th>
                <th scope="col">{{ t("log.who") }}</th>
                <th scope="col">{{ t("log.what") }}</th>
              </tr>
            </thead>
            <tbody>
              @for (e of log.value(); track e.id) {
                <tr>
                  <td class="when">{{ e.createdAt | timeAgo }}</td>
                  <td>
                    @if (e.actorId) {
                      <a [routerLink]="['/u', e.actorId]">{{ e.actorName }}</a>
                    } @else {
                      {{ e.actorName }}
                    }
                  </td>
                  <td>
                    <strong>{{ actionLabel(e.action) }}</strong>
                    @if (e.targetType === "thread") {
                      · <a [routerLink]="['/t', e.targetId]">{{ e.summary }}</a>
                    } @else if (e.targetType === "user") {
                      · <a [routerLink]="['/u', e.targetId]">{{ e.summary }}</a>
                    } @else if (e.summary) {
                      · <span class="muted">{{ e.summary }}</span>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="3" class="muted">{{ t("log.empty") }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    }
  `,
})
export class ModPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  protected readonly reports = this.#api.reports();
  protected readonly log = this.#api.modLog();

  protected actionLabel(action: string) {
    const key = `log.${action}`;
    return hasKey(key) ? this.t(key as "log.title") : action;
  }
  protected readonly error = signal("");

  constructor() {
    pageTitle(() => this.t("mod.title"));
  }

  async #act(action: () => Promise<unknown>) {
    this.error.set("");
    try {
      await action();
      this.reports.reload();
      this.log.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected resolve(report: Report) {
    return this.#act(() => this.#api.resolveReport(report.id));
  }

  /** Deletes a reported private message (which closes its report). */
  protected removeMessage(report: Report) {
    if (!confirm(this.t("messages.confirmDelete"))) return;
    return this.#act(() => this.#api.deleteMessage(report.message!.messageId));
  }

  /** Deletes the post (or its whole thread, if it's the opening post) and closes the report. */
  protected removePost(report: Report) {
    if (!confirm(this.t("thread.confirmDeletePost"))) return;
    return this.#act(async () => {
      try {
        await this.#api.deletePost(report.post!.postId);
      } catch (err) {
        if (!(err instanceof HttpErrorResponse && err.status === 400)) throw err;
        if (!confirm(this.t("mod.confirmOpening"))) return;
        await this.#api.deleteThread(report.post!.threadId);
        return; // deleting the thread removes its reports too
      }
      await this.#api.resolveReport(report.id);
    });
  }
}
