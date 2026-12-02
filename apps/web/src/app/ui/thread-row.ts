import { Component, computed, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { Thread } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "./avatar";

/** A thread in a list, with read state and status badges. */
@Component({
  selector: "app-thread-row",
  imports: [RouterLink, TimeAgoPipe, Avatar],
  template: `
    @let t = thread();
    <a [routerLink]="['/t', t.id]" class="row" [class.unread]="unread()">
      <app-avatar [name]="t.author" [image]="t.authorImage" />
      <div class="row-main">
        <div class="thread-title">
          @if (unread()) {
            <span class="dot" title="New posts" aria-label="New posts"></span>
          }
          @if (t.pinned) {
            <span class="badge-inline" title="Pinned">📌</span>
          }
          @if (t.locked) {
            <span class="badge-inline" title="Locked">🔒</span>
          }
          <strong>{{ t.title }}</strong>
          @if (t.solvedPostId) {
            <span class="tag solved">✓ Solved</span>
          }
        </div>
        <div class="muted">by {{ t.author }} · last post {{ t.lastPostAt | timeAgo }}</div>
      </div>
      <span class="pill">{{ t.postCount }} {{ t.postCount === 1 ? "post" : "posts" }}</span>
    </a>
  `,
  host: { style: "display: contents" },
})
export class ThreadRow {
  readonly thread = input.required<Thread>();
  /** Read state only means something for signed-in viewers. */
  readonly signedIn = input(false);
  protected readonly unread = computed(() => {
    const t = this.thread();
    return this.signedIn() && (t.lastReadAt === null || t.lastPostAt > t.lastReadAt);
  });
}
