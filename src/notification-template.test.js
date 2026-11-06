import assert from "node:assert/strict";
import { test } from "node:test";
import { renderIrcNotification } from "./notification-template.js";

const options = { frontendUrl: "https://gwr.test" };
const render = (type, payload, locale = "EN") =>
  renderIrcNotification(
    { type, user: { locale }, payload: { reviewId: "r1", title: "Fix", ...payload } },
    options,
  );

test("COMMENT_RECEIVED quotes the comment excerpt", async () => {
  const line = await render("COMMENT_RECEIVED", {
    commentExcerpt: "Keep the query string?",
    commentNumber: 3,
    isReply: true,
    actorNickname: "alice",
  });
  assert.equal(
    line,
    "Reply received: Fix - by alice - Keep the query string? - https://gwr.test/review/r1?comment=3",
  );
});

test("COMMENT_RESOLVED and COMMIT_ACKED have their own templates", async () => {
  assert.equal(
    await render("COMMENT_RESOLVED", { done: false, actorNickname: "bob" }, "FR"),
    "Commentaire rouvert: Fix - par bob - https://gwr.test/review/r1",
  );
  assert.equal(
    await render("COMMIT_ACKED", {
      acked: true,
      commitHash: "0123456789abcdef",
      commitTitle: "fix: x",
    }),
    "Commit acked: Fix - 0123456789ab fix: x - https://gwr.test/review/r1",
  );
});
