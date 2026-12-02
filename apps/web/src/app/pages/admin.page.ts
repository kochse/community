import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api } from "../api.service";
import { Auth } from "../auth.service";
import { I18n, LANG } from "../i18n";
import { pageTitle } from "../ui/title";

const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(LANG, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** A "nice" axis maximum: 1, 2, 5 × 10^k at or above `n`. */
const niceMax = (n: number) => {
  if (n <= 4) return Math.max(n, 1);
  const pow = 10 ** Math.floor(Math.log10(n));
  return ([1, 2, 5, 10].find((m) => m * pow >= n) ?? 10) * pow;
};

@Component({
  selector: "app-admin-page",
  imports: [RouterLink],
  template: `
    <nav class="crumbs">
      <a routerLink="/">{{ t("common.boards") }}</a> /
      <a routerLink="/mod">{{ t("mod.title") }}</a>
    </nav>
    <h1>{{ t("admin.title") }}</h1>

    @if (!auth.isModerator()) {
      <p class="muted">{{ t("mod.onlyMods") }}</p>
    } @else if (stats.isLoading() && !stats.hasValue()) {
      <p class="muted">{{ t("common.loading") }}</p>
    } @else if (stats.error()) {
      <p class="error">{{ t("common.error") }}</p>
    } @else if (stats.value(); as s) {
      <div class="tiles">
        <div class="tile">
          <span class="tile-value">{{ s.users }}</span>
          <span class="tile-label">{{ t("admin.users") }}</span>
        </div>
        <div class="tile">
          <span class="tile-value">{{ s.activeUsers7d }}</span>
          <span class="tile-label">{{ t("admin.active") }}</span>
        </div>
        <div class="tile">
          <span class="tile-value">{{ s.newUsers7d }}</span>
          <span class="tile-label">{{ t("admin.newUsers") }}</span>
        </div>
        <div class="tile">
          <span class="tile-value">{{ s.threads }}</span>
          <span class="tile-label">{{ t("admin.threads") }}</span>
        </div>
        <div class="tile">
          <span class="tile-value">{{ s.posts }}</span>
          <span class="tile-label">{{ t("admin.posts") }}</span>
        </div>
        <a class="tile" routerLink="/mod">
          <span class="tile-value">{{ s.openReports }}</span>
          <span class="tile-label">{{ t("admin.reports") }}</span>
        </a>
      </div>

      <section class="card">
        <h2>{{ t("admin.postsPerDay") }}</h2>
        <div class="chart" role="img" [attr.aria-label]="t('admin.postsPerDay')">
          <div class="chart-axis">
            <span>{{ max() }}</span>
            <span>{{ max() / 2 }}</span>
            <span>0</span>
          </div>
          <div class="chart-plot" (mouseleave)="hover.set(null)">
            <div class="chart-grid"></div>
            @for (d of s.postsPerDay; track d.day; let i = $index) {
              <button
                type="button"
                class="chart-col"
                [class.active]="hover() === i"
                [attr.aria-label]="t('admin.postsOn', { n: d.posts, day: label(d.day) })"
                (mouseenter)="hover.set(i)"
                (focus)="hover.set(i)"
                (blur)="hover.set(null)"
              >
                <span class="chart-bar" [style.height.%]="(d.posts / max()) * 100"></span>
              </button>
            }
            @if (hover() !== null) {
              @let d = s.postsPerDay[hover()!]!;
              <div
                class="chart-tip"
                [style.left.%]="((hover()! + 0.5) / s.postsPerDay.length) * 100"
                [style.bottom.%]="(d.posts / max()) * 100"
              >
                <strong>{{ d.posts }}</strong> · {{ label(d.day) }}
              </div>
            }
          </div>
          <div class="chart-x">
            <span>{{ label(s.postsPerDay[0]!.day) }}</span>
            <span>{{ label(s.postsPerDay[14]!.day) }}</span>
            <span>{{ label(s.postsPerDay.at(-1)!.day) }}</span>
          </div>
        </div>
        <details class="chart-table">
          <summary class="muted">{{ t("admin.table") }}</summary>
          <table>
            <tbody>
              @for (d of s.postsPerDay; track d.day) {
                <tr>
                  <th scope="row">{{ label(d.day) }}</th>
                  <td>{{ d.posts }}</td>
                </tr>
              }
            </tbody>
          </table>
        </details>
      </section>
    }
  `,
})
export class AdminPage {
  readonly #api = inject(Api);
  protected readonly auth = inject(Auth);
  protected readonly t = inject(I18n).t;
  protected readonly stats = this.#api.stats();
  protected readonly hover = signal<number | null>(null);
  protected readonly max = computed(() =>
    niceMax(Math.max(0, ...(this.stats.value()?.postsPerDay ?? []).map((d) => d.posts))),
  );
  protected readonly label = dayLabel;

  constructor() {
    pageTitle(() => this.t("admin.title"));
  }
}
