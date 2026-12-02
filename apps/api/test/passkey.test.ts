import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { makeAuth } from "../src/auth.ts";
import { makeTestDb } from "./sqlite-d1.ts";

const makeTestAuth = () => {
  const db = makeTestDb();
  const alice = db.addUser("alice", "Alice Smith", "alice@example.com");
  const bob = db.addUser("bob", "Bob Builder", "bob@example.com");
  const auth = makeAuth({
    db: db.sqlite,
    secret: "test-secret-that-is-definitely-at-least-32-chars",
    googleClientId: "test-google-id",
    googleClientSecret: "test-google-secret",
    rpID: "community.cagx.de",
    origin: "https://community.cagx.de",
  });
  return { db, alice, bob, auth };
};

/** Creates a fresh Better Auth session and returns the signed Cookie header for it. */
const sessionCookieFor = async (auth: ReturnType<typeof makeAuth>, userId: string) => {
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId);
  const sig = createHmac("sha256", ctx.secret).update(session.token).digest("base64");
  const value = encodeURIComponent(`${session.token}.${sig}`);
  return `${ctx.authCookies.sessionToken.name}=${value}`;
};

describe("passkeys (WebAuthn)", () => {
  it("generates authentication options with the configured rpID", async () => {
    const { auth } = makeTestAuth();
    const res = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/generate-authenticate-options"),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { challenge: string; rpId: string };
    assert.equal(body.rpId, "community.cagx.de");
    assert.ok(body.challenge.length > 10);
    assert.match(res.headers.get("set-cookie") ?? "", /better-auth-passkey=/);
  });

  it("requires a signed-in session to generate registration options", async () => {
    const { auth } = makeTestAuth();
    const unauth = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/generate-register-options"),
    );
    assert.equal(unauth.status, 401);

    const cookie = await sessionCookieFor(auth, "alice");
    const ok = await auth.handler(
      new Request(
        "https://community.cagx.de/api/auth/passkey/generate-register-options?name=YubiKey",
        { headers: { cookie } },
      ),
    );
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as {
      challenge: string;
      rp: { id: string; name: string };
      user: { name: string };
    };
    assert.equal(body.rp.id, "community.cagx.de");
    assert.equal(body.rp.name, "Community");
    assert.equal(body.user.name, "YubiKey");
    assert.ok(body.challenge.length > 10);
  });

  it("lists, renames and deletes only the signed-in user's passkeys", async () => {
    const { db, auth } = makeTestAuth();
    db.sqlite
      .prepare(
        `INSERT INTO "passkey"
           (id, name, publicKey, userId, credentialID, counter, deviceType, backedUp, transports, createdAt, aaguid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "pk-1",
        "MacBook Touch ID",
        "cHVibGljLWtleQ==",
        "alice",
        "cred-1",
        0,
        "multiDevice",
        1,
        "internal",
        "2026-01-01T00:00:00.000Z",
        "00000000-0000-0000-0000-000000000000",
      );

    const aliceCookie = await sessionCookieFor(auth, "alice");
    const bobCookie = await sessionCookieFor(auth, "bob");

    // Alice sees her passkey; Bob sees none.
    const listAlice = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/list-user-passkeys", {
        headers: { cookie: aliceCookie },
      }),
    );
    assert.equal(listAlice.status, 200);
    const keys = (await listAlice.json()) as Array<{ id: string; name: string }>;
    assert.equal(keys.length, 1);
    assert.equal(keys[0]!.name, "MacBook Touch ID");

    const postHeaders = (cookie: string) => ({
      cookie,
      "content-type": "application/json",
      origin: "https://community.cagx.de",
    });

    // Bob cannot rename or delete Alice's passkey.
    const bobRename = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/update-passkey", {
        method: "POST",
        headers: postHeaders(bobCookie),
        body: JSON.stringify({ id: "pk-1", name: "Stolen" }),
      }),
    );
    assert.equal(bobRename.status, 401);

    const bobDelete = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/delete-passkey", {
        method: "POST",
        headers: postHeaders(bobCookie),
        body: JSON.stringify({ id: "pk-1" }),
      }),
    );
    assert.equal(bobDelete.status, 401);

    // Alice renames, then deletes her passkey.
    const renamed = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/update-passkey", {
        method: "POST",
        headers: postHeaders(aliceCookie),
        body: JSON.stringify({ id: "pk-1", name: "Work MacBook" }),
      }),
    );
    assert.equal(renamed.status, 200);
    const renamedBody = (await renamed.json()) as { passkey: { name: string } };
    assert.equal(renamedBody.passkey.name, "Work MacBook");

    const deleted = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/delete-passkey", {
        method: "POST",
        headers: postHeaders(aliceCookie),
        body: JSON.stringify({ id: "pk-1" }),
      }),
    );
    assert.equal(deleted.status, 200);

    const listAfter = await auth.handler(
      new Request("https://community.cagx.de/api/auth/passkey/list-user-passkeys", {
        headers: { cookie: aliceCookie },
      }),
    );
    assert.deepEqual(await listAfter.json(), []);
  });
});
