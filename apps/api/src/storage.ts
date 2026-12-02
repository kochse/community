import * as Cloudflare from "@alchemy.run/cloudflare";

/** Profile pictures, stored as `<userId>/<uuid>` and served via `GET /api/avatars/*`. */
export const Avatars = Cloudflare.R2.Bucket("Avatars");

/** Images attached to posts, stored as `<userId>/<uuid>` and served via `GET /api/uploads/*`. */
export const Uploads = Cloudflare.R2.Bucket("Uploads");

/** Weekly database backups (see backups.ts). */
export const Backups = Cloudflare.R2.Bucket("Backups");
