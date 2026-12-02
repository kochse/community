import {
  type HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
} from "@angular/common/http";
import { type ApplicationConfig, provideBrowserGlobalErrorListeners } from "@angular/core";
import { provideRouter, withComponentInputBinding } from "@angular/router";
import { routes } from "./app.routes";
import { LANG } from "./i18n";

/** The API answers in the UI's language. */
const language: HttpInterceptorFn = (request, next) =>
  next(request.clone({ setHeaders: { "Accept-Language": LANG } }));

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(withFetch(), withInterceptors([language])),
  ],
};
