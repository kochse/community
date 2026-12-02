import { betterAuth } from "better-auth";
import type { BetterAuthOptions } from "better-auth";

export interface AuthConfig {
  db: NonNullable<BetterAuthOptions["database"]>;
  secret: string;
  googleClientId: string;
  googleClientSecret: string;
  githubClientId?: string;
  githubClientSecret?: string;
}

/**
 * Better Auth, mounted at `/api/auth/*`.
 *
 * The SPA reaches the API through the Web worker's `/api/*` proxy (and through
 * the ng serve proxy in dev), so auth cookies are first-party on the site's
 * origin. The base URL is resolved per request from the forwarded host.
 */
export const makeAuth = (config: AuthConfig) =>
  betterAuth({
    database: config.db,
    secret: config.secret,
    basePath: "/api/auth",
    baseURL: {
      allowedHosts: ["community.cagx.de", "*.workers.dev", "localhost:*", "127.0.0.1:*"],
    },
    // The resolved base URL's origin is always trusted; these cover local dev.
    trustedOrigins: ["http://localhost:*", "http://127.0.0.1:*"],
    advanced: { trustedProxyHeaders: true },
    socialProviders: {
      google: {
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
        prompt: "select_account",
      },
      ...(config.githubClientId && config.githubClientSecret
        ? {
            github: {
              clientId: config.githubClientId,
              clientSecret: config.githubClientSecret,
            },
          }
        : {}),
    },
  });

export type Auth = ReturnType<typeof makeAuth>;
