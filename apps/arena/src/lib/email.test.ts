import assert from "node:assert/strict";
import { test } from "node:test";
import {
  absoluteUrl,
  emailConfigured,
  emailFrom,
  escapeHtml,
  makeUnsubscribeToken,
  renderNotificationEmail,
  sendEmail,
  sendEmailBatch,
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
  assert.ok(withInvite.html.includes("/auth/discord?src=email"));
  assert.ok(withInvite.html.toLowerCase().includes("push"));
  assert.ok(withInvite.text.includes("/auth/discord?src=email"));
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

  const nonInviteDiscord = renderNotificationEmail({
    to: "student@std.psut.edu.jo",
    userId: "user-123",
    category: "coaching",
    title: "New block",
    body: "Solve 3 problems",
    discordInviteUrl: "https://discord.com/channels/123/456",
  });
  assert.ok(!nonInviteDiscord.html.includes("discord.com/channels"));
});

test("renderNotificationEmail renders sanitized club social media links", () => {
  const email = renderNotificationEmail({
    to: "student@std.psut.edu.jo",
    userId: "user-123",
    category: "events",
    title: "Cook the Code",
    body: "See you Friday!",
    socialLinks: {
      instagram: "https://instagram.com/psutacm",
      linkedin: "https://linkedin.com/company/psut-acm",
      website: "javascript:alert(1)",
    },
  });
  assert.ok(email.html.includes("https://instagram.com/psutacm"));
  assert.ok(email.html.includes("https://linkedin.com/company/psut-acm"));
  assert.ok(email.text.includes("Instagram (https://instagram.com/psutacm)"));
  assert.ok(!email.html.includes("javascript:"));
});

test("renderNotificationEmail omits unsubscribe headers and account links when userId is omitted", () => {
  const email = renderNotificationEmail({
    to: "partner@std.psut.edu.jo",
    category: "events",
    title: "Team Assigned: Team #1",
    body: "You are on Team #1!",
    forced: true,
  });
  assert.deepEqual(email.headers, {});
  assert.ok(!email.html.includes("/api/notifications/unsubscribe"));
  assert.ok(!email.text.includes("/api/notifications/unsubscribe"));
  assert.ok(!email.html.includes("Manage notification settings"));
});

test("emailConfigured and emailFrom ignore blank or whitespace-only env vars", () => {
  const prevKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.EMAIL_FROM;
  try {
    process.env.RESEND_API_KEY = "   ";
    process.env.EMAIL_FROM = "";
    assert.equal(emailConfigured(), false);
    assert.equal(emailFrom(), "PXL Arena <arena@psutacm.com>");

    process.env.RESEND_API_KEY = " re_test_123 ";
    process.env.EMAIL_FROM = "  PSUT ACM <no-reply@psutacm.com>  ";
    assert.equal(emailConfigured(), true);
    assert.equal(emailFrom(), "PSUT ACM <no-reply@psutacm.com>");
  } finally {
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevFrom;
  }
});

test("sendEmail and sendEmailBatch surface Resend error messages and handle blank EMAIL_FROM", async () => {
  const prevKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.EMAIL_FROM;
  const prevBase = process.env.EMAIL_API_BASE;
  const origFetch = globalThis.fetch;
  try {
    process.env.RESEND_API_KEY = " re_test_key ";
    process.env.EMAIL_FROM = "";
    process.env.EMAIL_API_BASE = "";

    const seen: { url: string; auth: string | null; body: unknown }[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seen.push({ url: String(input), auth: headers.get("authorization"), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ message: "The psutacm.com domain is not verified." }), { status: 403 });
    }) as typeof fetch;

    const sample = { to: "student@std.psut.edu.jo", userId: "u1", category: "events" as const, title: "Hi", body: "Hello" };
    const single = await sendEmail(sample);
    assert.equal(single.ok, false);
    assert.equal(single.error, "The psutacm.com domain is not verified.");
    assert.equal(seen[0].url, "https://api.resend.com/emails");
    assert.equal(seen[0].auth, "Bearer re_test_key");
    assert.equal((seen[0].body as { from: string }).from, "PXL Arena <arena@psutacm.com>");

    const batch = await sendEmailBatch([sample, { ...sample, userId: "u2" }]);
    assert.equal(batch.sent, 0);
    assert.equal(batch.failed, 2);
    assert.equal(batch.error, "The psutacm.com domain is not verified.");
    assert.equal(seen[1].url, "https://api.resend.com/emails/batch");
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = prevFrom;
    if (prevBase === undefined) delete process.env.EMAIL_API_BASE;
    else process.env.EMAIL_API_BASE = prevBase;
  }
});

test("renderAttendanceEmail renders Confirm/Decline buttons, team notice, and reply-to hint", async () => {
  const { renderAttendanceEmail, sendAttendanceEmailBatch } = await import("./email");
  const rendered = renderAttendanceEmail({
    to: "lin20241002@std.psut.edu.jo",
    recipientName: "Lina",
    formTitle: "Cook the Code <2026>",
    teamLabel: "ByteMe",
    isTeam: true,
    eventWhen: "Sat, 20 Dec, 10:00 – 15:00 (Amman)",
    eventLocation: "Auditorium A",
    customMessage: "Bring your laptop!\nCheck-in at 09:30.",
    confirmUrl: "/forms/cook-the-code/attendance?token=abc&choice=confirmed",
    declineUrl: "/forms/cook-the-code/attendance?token=abc&choice=declined",
    replyTo: "ACM@PSUT.EDU.JO",
  });

  assert.ok(rendered.subject.includes("Confirm Attendance: Cook the Code <2026>"));
  assert.ok(rendered.html.includes("YES, WE'RE ATTENDING"));
  assert.ok(rendered.html.includes("CAN'T ATTEND"));
  assert.ok(rendered.html.includes("Only one person from your team needs to confirm attendance."));
  assert.ok(rendered.html.includes("acm@psut.edu.jo"));
  assert.ok(rendered.html.includes("&lt;2026&gt;"));
  assert.ok(rendered.text.includes("choice=confirmed"));
  assert.ok(rendered.text.includes("choice=declined"));
  assert.ok(rendered.text.includes("without cancelling your teammates"));

  const prevKey = process.env.RESEND_API_KEY;
  const origFetch = globalThis.fetch;
  try {
    process.env.RESEND_API_KEY = "re_test_key";
    let capturedBody: unknown = null;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch;

    const res = await sendAttendanceEmailBatch([
      {
        responseId: "resp-1",
        to: "lin20241002@std.psut.edu.jo",
        formTitle: "Cook the Code",
        isTeam: true,
        confirmUrl: "/forms/cook-the-code/attendance?token=abc&choice=confirmed",
        declineUrl: "/forms/cook-the-code/attendance?token=abc&choice=declined",
        replyTo: "acm@psut.edu.jo",
      },
    ]);
    assert.equal(res.sent, 1);
    assert.equal(res.failed, 0);
    assert.equal(res.deliveredResponseIds.has("resp-1"), true);
    assert.equal((capturedBody as { reply_to?: string }).reply_to, "acm@psut.edu.jo");
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
  }
});

test("outbound emails default reply_to to acm-club@std.psut.edu.jo and honor EMAIL_REPLY_TO override", async () => {
  const { defaultGlobalConfig, DEFAULT_REPLY_TO_EMAIL } = await import("./notify-rules");
  const { emailReplyTo, renderAttendanceEmail, sendEmail } = await import("./email");

  assert.equal(DEFAULT_REPLY_TO_EMAIL, "acm-club@std.psut.edu.jo");
  assert.equal(defaultGlobalConfig().replyToEmail, "acm-club@std.psut.edu.jo");

  const prevKey = process.env.RESEND_API_KEY;
  const prevReply = process.env.EMAIL_REPLY_TO;
  const origFetch = globalThis.fetch;
  try {
    delete process.env.EMAIL_REPLY_TO;
    assert.equal(emailReplyTo(), "acm-club@std.psut.edu.jo");

    const rendered = renderAttendanceEmail({
      to: "stu20240001@std.psut.edu.jo",
      formTitle: "PSUT ACM Workshop",
      isTeam: false,
      confirmUrl: "/forms/ws/attendance?token=t1&choice=confirmed",
      declineUrl: "/forms/ws/attendance?token=t1&choice=declined",
    });
    assert.ok(rendered.html.includes("acm-club@std.psut.edu.jo"));
    assert.ok(rendered.text.includes("acm-club@std.psut.edu.jo"));

    process.env.RESEND_API_KEY = "re_test_key";
    let capturedBody: unknown = null;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "em_2" }), { status: 200 });
    }) as typeof fetch;

    const sent = await sendEmail({
      to: "stu20240001@std.psut.edu.jo",
      category: "events",
      title: "Hello",
      body: "Body",
    });
    assert.equal(sent.ok, true);
    assert.equal((capturedBody as { reply_to?: string }).reply_to, "acm-club@std.psut.edu.jo");

    process.env.EMAIL_REPLY_TO = "custom@psutacm.com";
    assert.equal(emailReplyTo(), "custom@psutacm.com");

    process.env.EMAIL_REPLY_TO = "not-an-email";
    assert.equal(emailReplyTo(), "acm-club@std.psut.edu.jo");
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevReply === undefined) delete process.env.EMAIL_REPLY_TO;
    else process.env.EMAIL_REPLY_TO = prevReply;
  }
});

test("renderAttendanceEmailTemplate matches renderAttendanceEmail and renders sanitized socials footer", async () => {
  const { renderAttendanceEmailTemplate } = await import("./email-templates");
  const { renderAttendanceEmail } = await import("./email");

  const input = {
    to: "student@std.psut.edu.jo",
    recipientName: "Lina",
    formTitle: "Spring CPC <2026>",
    teamLabel: "Bitwise Ninjas",
    isTeam: true,
    eventWhen: "Sat, 20 Dec, 10:00 – 15:00 (Amman)",
    eventLocation: "Auditorium A",
    customMessage: "Doors open at 9:30 AM.\n<script>alert(1)</script>",
    confirmUrl: "/forms/spring-cpc/attendance?preview=confirm",
    declineUrl: "/forms/spring-cpc/attendance?preview=decline",
    replyTo: "events@psutacm.com",
    discordInviteUrl: "https://discord.gg/psut-acm",
    socialLinks: {
      instagram: "https://instagram.com/psutacm",
      linkedin: "https://linkedin.com/company/psut-acm",
      website: "https://psutacm.com",
    },
  };

  const fromTemplate = renderAttendanceEmailTemplate(input);
  const fromServer = renderAttendanceEmail(input);

  assert.deepEqual(fromTemplate, fromServer);
  assert.ok(fromTemplate.html.includes("Follow PSUT ACM:"));
  assert.ok(fromTemplate.html.includes("https://instagram.com/psutacm"));
  assert.ok(fromTemplate.html.includes("https://linkedin.com/company/psut-acm"));
  assert.ok(fromTemplate.html.includes("https://psutacm.com"));
  assert.ok(fromTemplate.html.includes("https://discord.gg/psut-acm"));
  assert.ok(!fromTemplate.html.includes("<script>"));
  assert.ok(fromTemplate.html.includes("&lt;script&gt;"));
  assert.ok(fromTemplate.html.includes("Doors open at 9:30 AM.<br />"));

  // Preview mode strips all hrefs so clicking buttons/links cannot navigate the iframe
  const preview = renderAttendanceEmailTemplate(input, { preview: true });
  assert.ok(!preview.html.includes("href="));
  assert.ok(preview.html.includes('aria-disabled="true"'));
  assert.ok(preview.html.includes("pointer-events:none"));
  assert.ok(preview.html.includes("Follow PSUT ACM:"));
  assert.ok(preview.html.includes("Instagram"));
  assert.ok(preview.html.includes("LinkedIn"));
  assert.ok(preview.html.includes("Website"));

  // Individual template + malformed fallbackReplyTo falls back safely to DEFAULT_REPLY_TO_EMAIL
  const solo = renderAttendanceEmailTemplate(
    {
      to: "solo@std.psut.edu.jo",
      recipientName: null,
      formTitle: "Solo Workshop",
      teamLabel: "Omar",
      isTeam: false,
      confirmUrl: "/forms/solo/attendance?preview=confirm",
      declineUrl: "/forms/solo/attendance?preview=decline",
      replyTo: null,
    },
    { fallbackReplyTo: "not-a-valid-email" },
  );
  assert.ok(solo.html.includes("Hi there,"));
  assert.ok(solo.html.includes("I'M ATTENDING"));
  assert.ok(solo.html.includes("acm-club@std.psut.edu.jo"));

  const withFallback = renderAttendanceEmailTemplate(
    {
      to: "solo@std.psut.edu.jo",
      recipientName: null,
      formTitle: "Solo Workshop",
      isTeam: false,
      confirmUrl: "/forms/solo/attendance?preview=confirm",
      declineUrl: "/forms/solo/attendance?preview=decline",
      replyTo: null,
    },
    { fallbackReplyTo: "custom@psutacm.com" },
  );
  assert.ok(withFallback.html.includes("custom@psutacm.com"));
});

test("unified email templates render themed banners, shared PSUT ACM footer, and match server renderer", async () => {
  const {
    DEFAULT_EMAIL_FOOTER_TAGLINE,
    EMAIL_TEMPLATE_IDS,
    EMAIL_TEMPLATES,
    defaultEmailTemplateForCategory,
    renderNotificationEmailTemplate,
  } = await import("./email-templates");
  const { readNotifyOverrides, sanitizeEmailFooterNote } = await import("./notify-rules");

  // Every preset renders cleanly with its themed banner, shared club footer links, and starter metadata
  for (const id of EMAIL_TEMPLATE_IDS) {
    const spec = EMAIL_TEMPLATES[id];
    const rendered = renderNotificationEmailTemplate({
      category: "events",
      title: "Spring Kickoff",
      body: "Join us in Auditorium A!\nBring your laptop.",
      url: "/contests",
      emailTemplate: id,
    });
    assert.ok(rendered.subject.startsWith(spec.subjectPrefix), `subject prefix for ${id}`);
    assert.ok(rendered.html.includes(escapeHtml(spec.bannerTitle)), `banner title for ${id}`);
    assert.ok(rendered.html.includes(escapeHtml(spec.ctaLabel)), `cta label for ${id}`);
    assert.ok(rendered.html.includes(DEFAULT_EMAIL_FOOTER_TAGLINE), `default footer tagline for ${id}`);
    assert.ok(rendered.html.includes("PXL Arena"), `arena quick link for ${id}`);
    assert.ok(rendered.html.includes("Contests"), `contests quick link for ${id}`);
    assert.ok(rendered.html.includes("PXL IDE"), `ide quick link for ${id}`);
  }

  // Category -> template auto-mapping
  assert.equal(defaultEmailTemplateForCategory("training"), "training");
  assert.equal(defaultEmailTemplateForCategory("duels"), "contest");
  assert.equal(defaultEmailTemplateForCategory("events"), "event");
  assert.equal(defaultEmailTemplateForCategory("reminders"), "reminder");
  assert.equal(defaultEmailTemplateForCategory("admin_ops"), "announcement");

  // Custom banner, CTA, and footer note are escaped against XSS and matched between client/server renderers
  const customInput = {
    to: "student@std.psut.edu.jo",
    category: "events" as const,
    title: "ICPC Tryouts <2026>",
    body: "Line 1\nLine 2",
    url: "/contests",
    emailTemplate: "contest" as const,
    emailBannerLabel: '<img src=x onerror=alert(1)> ROUND 1',
    emailCtaLabel: 'JOIN <NOW> ▶',
    footerNote: "PSUT ACM · Spring 2026 <Season>\r\nInjected",
    discordInviteUrl: "https://discord.gg/psut-acm",
    socialLinks: {
      instagram: "https://instagram.com/psutacm",
    },
    replyTo: "acm@psut.edu.jo",
    forced: true,
  };
  const fromClient = renderNotificationEmailTemplate(customInput, { fallbackReplyTo: "acm-club@std.psut.edu.jo" });
  const fromServer = renderNotificationEmail(customInput);
  assert.equal(fromClient.subject, fromServer.subject);
  assert.equal(fromClient.html, fromServer.html);
  assert.equal(fromClient.text, fromServer.text);
  assert.ok(!fromClient.html.includes("<img "));
  assert.ok(fromClient.html.includes("&lt;img src=x onerror=alert(1)&gt; ROUND 1"));
  assert.ok(fromClient.html.includes("JOIN &lt;NOW&gt; ▶"));
  assert.ok(fromClient.html.includes("PSUT ACM · Spring 2026 &lt;Season&gt; Injected"));

  // Preview mode strips all href attributes so links inside sandboxed preview iframe are inert
  const preview = renderNotificationEmailTemplate(customInput, { preview: true });
  assert.ok(!preview.html.includes("href="));
  assert.ok(preview.html.includes('aria-disabled="true"'));

  // Sanitizer & readNotifyOverrides enforce template allowlist and strip control characters
  assert.equal(sanitizeEmailFooterNote("  Hello\r\n\tWorld \x00 "), "Hello World");
  assert.equal(sanitizeEmailFooterNote("   "), null);

  const fd = new FormData();
  fd.set("notifyEmailTemplate", "welcome");
  fd.set("notifyEmailBanner", "Spring\nLaunch");
  fd.set("notifyEmailCta", "START\r\nNOW");
  const validOverrides = readNotifyOverrides(fd);
  assert.equal(validOverrides.emailTemplate, "welcome");
  assert.equal(validOverrides.emailBannerLabel, "Spring Launch");
  assert.equal(validOverrides.emailCtaLabel, "START NOW");

  const badFd = new FormData();
  badFd.set("notifyEmailTemplate", "__proto__");
  badFd.set("notifyEmailBanner", "X".repeat(120));
  badFd.set("notifyEmailCta", "Y".repeat(90));
  badFd.set("notifyTitle", new Blob(["ignored"]) as unknown as File);
  const badOverrides = readNotifyOverrides(badFd);
  assert.equal(badOverrides.emailTemplate, undefined);
  assert.equal(badOverrides.emailBannerLabel?.length, 60);
  assert.equal(badOverrides.emailCtaLabel?.length, 48);
  assert.equal(badOverrides.title, undefined);

  // Security & parity regressions: unsafe unsubscribeUrl rejected, default replyTo matches server, control chars & CRLF cleaned
  const unsafeUnsub = renderNotificationEmailTemplate({
    category: "events",
    title: "Hello\x00\x07\r\nWorld",
    body: "Line 1\r\nLine 2\rLine 3",
    unsubscribeUrl: "javascript:alert(1)",
  });
  assert.deepEqual(unsafeUnsub.headers, {});
  assert.ok(!unsafeUnsub.html.includes("javascript:"));
  assert.ok(!/[\x00-\x1f\x7f]/.test(unsafeUnsub.subject));
  assert.ok(!unsafeUnsub.html.includes("\r"));
  assert.ok(unsafeUnsub.html.includes("Line 1<br />Line 2<br />Line 3"));
  assert.ok(unsafeUnsub.html.includes("acm-club@std.psut.edu.jo"));

  const crlfUnsub = renderNotificationEmailTemplate({
    category: "events",
    title: "Check",
    body: "Ok",
    unsubscribeUrl: "https://arena.psutacm.com/unsub\r\nBcc:evil@example.com",
  });
  assert.deepEqual(crlfUnsub.headers, {});

  const invalidRuntimeTpl = renderNotificationEmailTemplate({
    category: "training",
    title: "Runtime check",
    body: "Safe fallback",
    emailTemplate: "__proto__" as unknown as (typeof EMAIL_TEMPLATE_IDS)[number],
  });
  assert.equal(invalidRuntimeTpl.templateId, defaultEmailTemplateForCategory("training"));
});
