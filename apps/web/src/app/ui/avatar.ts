import { Component, computed, input } from "@angular/core";

@Component({
  selector: "app-avatar",
  template: `
    @if (image()) {
      <img [class]="cls()" [src]="image()" alt="" referrerpolicy="no-referrer" loading="lazy" />
    } @else {
      <span [class]="cls() + ' placeholder'" aria-hidden="true">{{ initial() }}</span>
    }
  `,
  host: { style: "display: contents" },
})
export class Avatar {
  readonly name = input.required<string>();
  readonly image = input<string | null | undefined>(null);
  readonly size = input<"sm" | "lg">("sm");
  protected readonly cls = computed(() => (this.size() === "lg" ? "avatar-lg" : "avatar"));
  protected readonly initial = computed(() => this.name().trim().charAt(0).toUpperCase() || "?");
}
