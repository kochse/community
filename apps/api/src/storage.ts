import * as Cloudflare from "@alchemy.run/cloudflare";

/** Profile pictures, stored as `<userId>/<uuid>` and served via `GET /api/avatars/*`. */
export const Avatars = Cloudflare.R2.Bucket("Avatars");
