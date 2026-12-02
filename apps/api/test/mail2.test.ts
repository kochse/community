import assert from "node:assert/strict";
import { test } from "node:test";
import { signInMail } from "../src/mail.ts";

test("sign-in mails carry the link, escaped in HTML", () => {
  const mail = signInMail(
    "a@example.com",
    "https://c.example/api/auth/magic-link/verify?token=a&b=<x>",
  );
  assert.equal(mail.to, "a@example.com");
  assert.match(mail.text, /token=a&b=<x>/);
  assert.match(mail.html, /token=a&amp;b=&lt;x&gt;/);
});
