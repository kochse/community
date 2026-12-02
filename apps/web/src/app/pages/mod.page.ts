import { Component, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api, errorMessage } from "../api.service";
import { Auth } from "../auth.service";
import type { Report } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";

@Component({
  selector: "app-mod-page",
  imports: [RouterLink, TimeAgoPipe],
  template: `
    <nav class="crumbs"><a routerLink="/">Boards</a></nav>
    <h1>Moderation</h1>

    @if (!auth.isModerator()) {
      <p class="muted">Only moderators can see this page.</p>
    } @else if (reports.isLoading() && !reports.hasValue()) {
      <p class="muted">Loading…</p>
    } @else if (reports.error()) {
      <p class="error">Could not load reports.</p>
    } @else {
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
      <h2>Open reports</h2>
      <ul class="list">
        @for (r of reports.value() ?? []; track r.id) {
          <li class="report">
            <div class="muted">
              <a [routerLink]="['/u', r.reporterId]">{{ r.reporterName }}</a>
              reported {{ r.createdAt | timeAgo }}: <strong>{{ r.reason }}</strong>
            </div>
            <blockquote>
              <a [routerLink]="['/t', r.post.threadId]" [fragment]="'p-' + r.post.postId">
                {{ r.post.threadTitle }}
              </a>
              — {{ r.post.author }}
              <div class="excerpt">{{ r.post.excerpt }}</div>
            </blockquote>
            <div class="actions">
              <button type="button" class="secondary" (click)="resolve(r)">Dismiss</button>
              <button type="button" class="danger" (click)="removePost(r)">Delete post</button>
            </div>
          </li>
        } @empty {
          <li class="muted">No open reports. 🎉</li>
        }
      </ul>
    }
  `,
})
export class ModPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly reports = this.#api.reports();
  protected readonly error = signal("");

  async #act(action: () => Promise<unknown>) {
    this.error.set("");
    try {
      await action();
      this.reports.reload();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected resolve(report: Report) {
    return this.#act(() => this.#api.resolveReport(report.id));
  }

  /** Deletes the post (or its whole thread, if it's the opening post) and closes the report. */
  protected removePost(report: Report) {
    if (!confirm("Delete this post?")) return;
    return this.#act(async () => {
      try {
        await this.#api.deletePost(report.post.postId);
      } catch (err) {
        if (!errorMessage(err).includes("opening post")) throw err;
        if (!confirm("That's the thread's opening post. Delete the whole thread?")) return;
        await this.#api.deleteThread(report.post.threadId);
        return; // deleting the thread removes its reports too
      }
      await this.#api.resolveReport(report.id);
    });
  }
}
