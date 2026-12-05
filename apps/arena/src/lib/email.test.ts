import assert from "node:assert/strict";
import { test } from "node:test";
import {
  absoluteUrl,
  escapeHtml,
  makeUnsubscribeToken,
  renderNotificationEmail,
  verifyUnsubscribeToken,
} from "./email";

process.env.APP_SECRET = "0123456789abcdef0123456789abcdef";

test("unsubscribe tokens round-trip and reject tampering or invalid categories", () => {
  const tok = makeUnsubscribeToken("user-123", "training");
  const ok = verifyUnsubscribeToken(tok);
  assert.deepEqual(ok, { userId: "user-123", category: "training" });

  assert.equal(verifyUnsubscribeToken(`${tok}x`), null);
  assert.equal(verifyUnsubscribeToken("user-123.not_a_category.abc"), null);
  assert.equal(verifyUnsubscribeToken("malformed"), null);
});

test("renderNotificationEmail escapes HTML and includes List-Unsubscribe headers", () => {
  const email = renderNotificationEmail({
    to: "student@std.psut.edu.jo",
    userId: "user-123",
    category: "events",
    title: "Mock CPC <2026> & Prizes",
    body: 'Line 1\n<script>alert("x")</script>',
    url: "/contests",
  });

  assert.ok(email.subject.includes("Mock CPC <2026> & Prizes"));
  assert.ok(!email.html.includes("<script>"));
  assert.ok(email.html.includes("&lt;script&gt;"));
  assert.ok(email.html.includes("/contests"));
  assert.ok(email.headers["List-Unsubscribe"]?.includes("/api/notifications/unsubscribe?token="));
  assert.equal(email.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

test("escapeHtml and absoluteUrl handle edge cases", () => {
  assert.equal(escapeHtml(`a & <b> "c" 'd'`), "a &amp; &lt;b&gt; &quot;c&quot; &#39;d&#39;");
  assert.equal(absoluteUrl("https://example.com/x"), "https://example.com/x");
  assert.ok(absoluteUrl("/coach").endsWith("/coach"));
  assert.ok(!absoluteUrl("//evil.com/phish").includes("evil.com"));
  assert.ok(!absoluteUrl("javascript:alert(1)").includes("javascript"));
});

test("renderNotificationEmail strips CR/LF from subject", () => {
  const email = renderNotificationEmail({
    to: "student@std.psut.edu.jo",
    userId: "user-123",
    category: "events",
    title: "Hello\r\nBcc: victim@example.com",
    body: "Body",
  });
  assert.ok(!/[\r\n]/.test(email.subject));
});

test("renderNotificationEmail includes sanitized Discord server invite link", () => {
  const withInvite = renderNotificationEmail({
    to: "student@std.psut.edu.jo",
    userId: "user-123",
    category: "coaching",
    title: "New block",
    body: "Solve 3 problems",
    discordInviteUrl: "https://discord.gg/psut-acm",
  });
  assert.ok(withInvite.html.includes("https://discord.gg/psut-acm"));
  assert.ok(withInvite.text.includes("https://discord.gg/psut-acm"));
  assert.ok(withInvite.html.includes("/link"));
  assert.ok(withInvite.html.toLowerCase().includes("push"));
  assert.ok(withInvite.text.includes("/link"));
  assert.ok(withInvite.text.toLowerCase().includes("push"));

  const unsafeInvite = renderNotificationEmail({
    to: "student@std.psut.edu.jo",
    userId: "user-123",
    category: "coaching",
    title: "New block",
    body: "Solve 3 problems",
    discordInviteUrl: "javascript:alert(1)",
  });
  assert.ok(!unsafeInvite.html.includes("javascript:"));
});
