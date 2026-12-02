import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildPresence, parseTypingMessage, type PeerMeta } from "../src/live.ts";

describe("live presence & typing", () => {
  test("buildPresence deduplicates multi-tab users, counts anonymous viewers, and expires typing", () => {
    const now = 10_000;
    const peers: PeerMeta[] = [
      // Alice has two tabs open; one is actively typing.
      { userId: "u1", name: "Alice", image: "/a.png", typingUntil: 0 },
      { userId: "u1", name: "Alice", image: "/a.png", typingUntil: now + 3000 },
      // Bob's typing expired.
      { userId: "u2", name: "Bob", image: null, typingUntil: now - 100 },
      // Two anonymous viewers.
      { userId: null, name: null, image: null, typingUntil: 0 },
      { userId: null, name: null, image: null, typingUntil: now + 5000 },
    ];

    const snapshot = buildPresence(peers, now);
    assert.equal(snapshot.type, "presence");
    assert.equal(snapshot.viewers, 4); // Alice + Bob + 2 anonymous
    assert.deepEqual(snapshot.members, [
      { id: "u1", name: "Alice", image: "/a.png" },
      { id: "u2", name: "Bob", image: null },
    ]);
    assert.deepEqual(snapshot.typing, [{ id: "u1", name: "Alice" }]);
  });

  test("parseTypingMessage accepts valid typing events and ignores noise", () => {
    assert.equal(parseTypingMessage(JSON.stringify({ type: "typing", typing: true })), true);
    assert.equal(parseTypingMessage(JSON.stringify({ type: "typing", typing: false })), false);
    assert.equal(parseTypingMessage("ping"), null);
    assert.equal(parseTypingMessage("{bad json"), null);
    assert.equal(parseTypingMessage(JSON.stringify({ type: "other", typing: true })), null);
    assert.equal(parseTypingMessage(JSON.stringify({ type: "typing", typing: "yes" })), null);
  });
});
