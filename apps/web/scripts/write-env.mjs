// Writes the ng serve proxy config so `/api/*` reaches the API (provided by Alchemy as API_URL)
// on the same origin as the app. In production the Web worker (worker.ts) does the proxying.
import { writeFileSync } from "node:fs";

const url = (process.env.API_URL ?? "http://localhost:1337").replace(/\/$/, "");
writeFileSync(
  new URL("../proxy.conf.json", import.meta.url),
  JSON.stringify(
    { "/api": { target: url, secure: false, changeOrigin: true, xfwd: true, ws: true } },
    null,
    2,
  ) + "\n",
);
console.log(`API_URL=${url}`);
