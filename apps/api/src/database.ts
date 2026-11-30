import * as Cloudflare from "@alchemy.run/cloudflare";

export const Database = Cloudflare.D1.Database("Database", {
  migrations: new URL("../migrations", import.meta.url).pathname,
});
