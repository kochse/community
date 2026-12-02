import { Component, computed, inject, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { I18n } from "../i18n";
import type { Thread } from "../models";
import { TimeAgoPipe } from "../time-ago.pipe";
import { Avatar } from "./avatar";

/** A thread in a list, with read state, tags, optional board badge, and status badges. */
@Component({
  selector: "app-thread-row",
  imports: [RouterLink, TimeAgoPipe, Avatar],
  template: `
    @let th = thread();
    <a [routerLink]="['/t', th.id]" class="row" [class.unread]="unread()">
      <app-avatar [name]="th.author" [image]="th.authorImage" />
      <div class="row-main">
        <div class="thread-title">
          @if (unread()) {
            <span
              class="dot"
              [title]="t('row.newPosts')"
              [attr.aria-label]="t('row.newPosts')"
            ></span>
          }
          @if (th.pinned) {
            <span class="badge-inline" [title]="t('row.pinned')">📌</span>
          }
          @if (th.locked) {
            <span class="badge-inline" [title]="t('row.locked')">🔒</span>
          }
          <strong>{{ th.title }}</strong>
          @if (th.solvedPostId) {
            <span class="tag solved">{{ t("row.solved") }}</span>
          }
          @for (tag of th.tags; track tag) {
            <span class="tag topic">#{{ tag }}</span>
          }
        </div>
        <div class="muted">
          @if (boardName()) {
            <span class="board-chip">{{ boardName() }}</span> ·
          }
          {{ t("common.by", { name: th.author }) }} ·
          {{ t("common.lastPost", { when: (th.lastPostAt | timeAgo) }) }}
        </div>
      </div>
      <span class="pill">{{ t("common.posts", { n: th.postCount }) }}</span>
    </a>
  `,
  host: { style: "display: contents" },
})
export class ThreadRow {
  protected readonly t = inject(I18n).t;
  readonly thread = input.required<Thread>();
  /** Read state only means something for signed-in viewers. */
  readonly signedIn = input(false);
  /** Optional board name shown in cross-board feeds. */
  readonly boardName = input<string>();
  protected readonly unread = computed(() => {
    const t = this.thread();
    return this.signedIn() && (t.lastReadAt === null || t.lastPostAt > t.lastReadAt);
  });
}
