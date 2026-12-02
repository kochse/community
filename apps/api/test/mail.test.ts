import assert from "node:assert/strict";
import { test } from "node:test";
import { renderDigest, sendMail } from "../src/mail.ts";
import { verifyTurnstile } from "../src/turnstile.ts";

test("digests link to each post and escape titles", () => {
  const mail = renderDigest(
    "Ada",
    [
      {
        kind: "mention",
        actor_name: "Bob",
        thread_id: "t1",
        thread_title: "<b>Hi</b>",
        post_id: "p1",
      },
      { kind: "reply", actor_name: null, thread_id: "t2", thread_title: "Other", post_id: null },
    ],
    "https://community.example",
  );
  assert.equal(mail.subject, "2 new notifications");
  assert.match(
    mail.text,
    /Bob mentioned you in “<b>Hi<\/b>”\n {2}https:\/\/community\.example\/t\/t1#p-p1/,
  );
  assert.match(mail.html, /&lt;b&gt;Hi&lt;\/b&gt;/);
  assert.doesNotMatch(mail.html, /<b>Hi/);
});

test("sendMail posts to Resend", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const ok = await sendMail(
    { apiKey: "re_test", from: "C <c@example.com>" },
    { to: "a@example.com", subject: "s", text: "t", html: "h" },
    (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  );
  assert.ok(ok);
  assert.equal(seen!.url, "https://api.resend.com/emails");
  assert.equal(JSON.parse(seen!.init.body as string).to, "a@example.com");
});

const reply = (success: boolean) =>
  (async () => Response.json({ success })) as unknown as typeof fetch;

test("verifyTurnstile requires a token and a successful verdict", async () => {
  assert.equal(await verifyTurnstile("s", undefined, undefined, reply(true)), false);
  assert.equal(await verifyTurnstile("s", "tok", undefined, reply(false)), false);
  assert.equal(await verifyTurnstile("s", "tok", "1.2.3.4", reply(true)), true);
});
