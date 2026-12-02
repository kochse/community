import {
  Component,
  ElementRef,
  input,
  model,
  OnDestroy,
  viewChild,
  afterNextRender,
} from "@angular/core";

interface TurnstileApi {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
  reset(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | undefined;
const loadTurnstile = () =>
  (loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.addEventListener("load", () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("No Turnstile")),
    );
    script.addEventListener("error", () => {
      loading = undefined;
      reject(new Error("Could not load verification."));
    });
    document.head.append(script);
  }));

/** Cloudflare Turnstile widget; `token` holds the current verification token (or ""). */
@Component({
  selector: "app-turnstile",
  template: `<div #box></div>`,
})
export class Turnstile implements OnDestroy {
  readonly siteKey = input.required<string>();
  readonly token = model("");
  private readonly box = viewChild.required<ElementRef<HTMLElement>>("box");
  #widget: string | undefined;
  #api: TurnstileApi | undefined;

  constructor() {
    afterNextRender(async () => {
      try {
        this.#api = await loadTurnstile();
        this.#widget = this.#api.render(this.box().nativeElement, {
          sitekey: this.siteKey(),
          theme: "auto",
          callback: (token: string) => this.token.set(token),
          "expired-callback": () => this.token.set(""),
          "error-callback": () => this.token.set(""),
        });
      } catch {
        // Without the widget the server will refuse the post and say why.
      }
    });
  }

  /** Tokens are single-use; get a fresh one after each submit. */
  reset() {
    this.token.set("");
    if (this.#widget) this.#api?.reset(this.#widget);
  }

  ngOnDestroy() {
    if (this.#widget) this.#api?.remove(this.#widget);
  }
}
