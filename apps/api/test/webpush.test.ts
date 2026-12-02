import assert from "node:assert/strict";
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  encryptPayload,
  fromBase64Url,
  generateVapidKeys,
  sendPush,
  toBase64Url,
  vapidAuthorization,
} from "../src/webpush.ts";

// http_ece is an independent implementation of RFC 8188 (used by the `web-push` package).
const ece = createRequire(import.meta.url)("http_ece") as {
  decrypt(buffer: Buffer, params: Record<string, unknown>): Buffer;
};

/** A browser-side key pair and auth secret, as a push subscription would have them. */
const browser = () => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    sub: { p256dh: toBase64Url(ecdh.getPublicKey()), auth: toBase64Url(auth) },
  };
};

test("payloads decrypt with an independent RFC 8291 implementation", async () => {
  const b = browser();
  const message = JSON.stringify({ title: "Hallo 👋", body: "x".repeat(2000) });
  const body = await encryptPayload(b.sub, new TextEncoder().encode(message));
  const plain = ece.decrypt(Buffer.from(body), {
    version: "aes128gcm",
    privateKey: b.ecdh,
    authSecret: b.auth,
  });
  assert.equal(plain.toString("utf8"), message);
});

test("VAPID tokens are valid ES256 JWTs for the endpoint's origin", async () => {
  const keys = await generateVapidKeys();
  const header = await vapidAuthorization(
    "https://push.example.com/send/abc",
    { ...keys, subject: "mailto:admin@example.com" },
    1_800_000_000,
  );
  const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  assert.ok(match, header);
  const [, h, p, sig, k] = match;
  assert.equal(k, keys.publicKey);
  const claims = JSON.parse(Buffer.from(fromBase64Url(p!)).toString());
  assert.deepEqual(claims, {
    aud: "https://push.example.com",
    exp: 1_800_000_000 + 12 * 3600,
    sub: "mailto:admin@example.com",
  });

  const pub = fromBase64Url(keys.publicKey);
  const key = createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(pub.slice(1, 33)),
      y: toBase64Url(pub.slice(33)),
    },
  });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${h}.${p}`),
      { key, dsaEncoding: "ieee-p1363" },
      fromBase64Url(sig!),
    ),
  );
});

test("sendPush reports expired subscriptions", async () => {
  const keys = { ...(await generateVapidKeys()), subject: "mailto:a@b.c" };
  const sub = { endpoint: "https://push.example.com/x", ...browser().sub };
  const requests: RequestInit[] = [];
  const fake = (status: number) =>
    (async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(init!);
      return new Response(null, { status });
    }) as typeof fetch;
  assert.equal(await sendPush(sub, { title: "t" }, keys, fake(201)), "sent");
  assert.equal(await sendPush(sub, { title: "t" }, keys, fake(410)), "gone");
  assert.equal(await sendPush(sub, { title: "t" }, keys, fake(500)), "failed");
  const headers = requests[0]!.headers as Record<string, string>;
  assert.equal(headers["content-encoding"], "aes128gcm");
  assert.match(headers["authorization"]!, /^vapid t=/);
});
