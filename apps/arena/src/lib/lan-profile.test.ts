import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getArenaRuntimeProfile,
  getLanContestSlug,
  isJudgePortalProfile,
  isJudgePortalRequest,
  isLanContestProfile,
  isPathAllowedInJudgePortal,
  isPathAllowedInLanProfile,
  isSafeJudgeReturnPath,
  normalizeHostname,
  parseJudgePortalHosts,
  resolveRequestHost,
} from "./lan-profile";

describe("lan-profile", () => {
  it("defaults to full profile and detects lan-contest and judge-portal profiles", () => {
    assert.equal(getArenaRuntimeProfile({}), "full");
    assert.equal(isLanContestProfile({}), false);
    assert.equal(isJudgePortalProfile({}), false);
    assert.equal(getArenaRuntimeProfile({ ARENA_PROFILE: "lan-contest" }), "lan-contest");
    assert.equal(isLanContestProfile({ ARENA_PROFILE: "LAN-CONTEST" }), true);
    assert.equal(getArenaRuntimeProfile({ ARENA_PROFILE: "judge-portal" }), "judge-portal");
    assert.equal(isJudgePortalProfile({ ARENA_PROFILE: "JUDGE-PORTAL" }), true);
    assert.equal(getLanContestSlug({ LAN_CONTEST_SLUG: "psut-2026" }), "psut-2026");
    assert.equal(getLanContestSlug({ LAN_CONTEST_SLUG: "../bad" }), null);
  });

  it("matches JUDGE_PORTAL_HOSTS, prefers HTTP Host header, and handles IPv6/malformed hosts", () => {
    assert.equal(normalizeHostname("[::1]:3000"), "::1");
    assert.equal(normalizeHostname("bad host/path"), null);
    assert.equal(
      resolveRequestHost(new Headers({ host: "judge.psutacm.com", "x-forwarded-host": "arena.psutacm.com" })),
      "judge.psutacm.com",
    );
    const hosts = parseJudgePortalHosts({ JUDGE_PORTAL_HOSTS: "judge.psutacm.com, judge-beta.psutacm.com:443" });
    assert.equal(hosts.has("judge.psutacm.com"), true);
    assert.equal(hosts.has("judge-beta.psutacm.com"), true);
    assert.equal(isJudgePortalRequest("judge.psutacm.com:443", { JUDGE_PORTAL_HOSTS: "judge.psutacm.com" }), true);
    // Rightmost proxy-appended host wins (client-prepended value cannot spoof)
    assert.equal(isJudgePortalRequest("arena.psutacm.com, judge.psutacm.com", { JUDGE_PORTAL_HOSTS: "judge.psutacm.com" }), true);
    assert.equal(isJudgePortalRequest("judge.psutacm.com, arena.psutacm.com", { JUDGE_PORTAL_HOSTS: "judge.psutacm.com" }), false);
    assert.equal(isJudgePortalRequest("arena.psutacm.com", { JUDGE_PORTAL_HOSTS: "judge.psutacm.com" }), false);
    assert.equal(isJudgePortalRequest("anything.local", { ARENA_PROFILE: "judge-portal" }), true);
    assert.equal(isJudgePortalRequest("judge.psutacm.com", { ARENA_PROFILE: "lan-contest", JUDGE_PORTAL_HOSTS: "judge.psutacm.com" }), false);
  });

  it("allows judge-portal routes, gates /auth/dev in prod, and blocks community routes and open redirects", () => {
    assert.equal(isPathAllowedInJudgePortal("/", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/portal", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/judge", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/icpc/psut-2026/scoreboard", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/api/sso/judge/start", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/api/sso/judge/callback", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/api/sso/judge", "production"), false);
    assert.equal(isPathAllowedInJudgePortal("/auth/google", "production"), false);
    assert.equal(isPathAllowedInJudgePortal("/auth/dev", "production"), false);
    assert.equal(isPathAllowedInJudgePortal("/auth/dev", "development"), true);
    assert.equal(isPathAllowedInJudgePortal("/api/cron/reminders", "production"), true);
    assert.equal(isPathAllowedInJudgePortal("/api/cron/sync", "production"), false);
    assert.equal(isPathAllowedInJudgePortal("/wrapped/2026", "production"), false);
    assert.equal(isPathAllowedInJudgePortal("/duels", "production"), false);
    assert.equal(isPathAllowedInJudgePortal("/admin", "production"), false);

    assert.equal(isSafeJudgeReturnPath("/icpc/psut-2026/judge"), "/icpc/psut-2026/judge");
    assert.equal(isSafeJudgeReturnPath("https://evil.example/"), "/judge");
    assert.equal(isSafeJudgeReturnPath("//evil.example/x"), "/judge");
    assert.equal(isSafeJudgeReturnPath("/duels"), "/judge");
    assert.equal(isSafeJudgeReturnPath("/login"), "/judge");
    assert.equal(isSafeJudgeReturnPath("/auth/logout"), "/judge");
    assert.equal(isSafeJudgeReturnPath("/api/sso/judge/start"), "/judge");
  });

  it("allows contest, worker, CAS, cluster, IDE contest, and QR routes in LAN profile", () => {
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/scoreboard"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/judge"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/balloons"), true);
    assert.equal(isPathAllowedInLanProfile("/c/PSUT26"), true);
    assert.equal(isPathAllowedInLanProfile("/c/PSUT26/judge"), true);
    assert.equal(isPathAllowedInLanProfile("/auth/logout"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/submit"), true);
    assert.equal(isPathAllowedInLanProfile("/api/cas/fetch-batch"), true);
    assert.equal(isPathAllowedInLanProfile("/api/judge-workers/claim"), true);
    assert.equal(isPathAllowedInLanProfile("/api/cluster/events"), true);
    assert.equal(isPathAllowedInLanProfile("/api/ide/contest/active"), true);
    assert.equal(isPathAllowedInLanProfile("/api/ide/launch"), true);
    assert.equal(isPathAllowedInLanProfile("/api/health"), true);
  });

  it("blocks non-contest community, workspace, auth-session, and traversal routes", () => {
    assert.equal(isPathAllowedInLanProfile("/duels"), false);
    assert.equal(isPathAllowedInLanProfile("/wrapped/2026"), false);
    assert.equal(isPathAllowedInLanProfile("/shop"), false);
    assert.equal(isPathAllowedInLanProfile("/training/cpp"), false);
    assert.equal(isPathAllowedInLanProfile("/forms/new"), false);
    assert.equal(isPathAllowedInLanProfile("/sitemap.xml"), false);
    assert.equal(isPathAllowedInLanProfile("/api/cron/sync"), false);
    assert.equal(isPathAllowedInLanProfile("/api/discord/interactions"), false);
    assert.equal(isPathAllowedInLanProfile("/api/ide/workspace"), false);
    assert.equal(isPathAllowedInLanProfile("/api/ide/me"), false);
    assert.equal(isPathAllowedInLanProfile("/api/auth/session"), false);
    assert.equal(isPathAllowedInLanProfile("/api/healt"), false);
    assert.equal(isPathAllowedInLanProfile("/api/health-extra"), false);
    // Path traversal & encoded smuggling
    assert.equal(isPathAllowedInLanProfile("/api/cas/../cron/sync"), false);
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/../../duels"), false);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/%2e%2e/other/export", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/api/cas/%2f..%2fcron"), false);
    assert.equal(isPathAllowedInLanProfile("/api/cas//fetch-batch"), false);
  });

  it("enforces optional LAN_CONTEST_SLUG lock across page, API, index, and seat-maps routes", () => {
    assert.equal(isPathAllowedInLanProfile("/icpc/psut-2026/judge", "psut-2026"), true);
    assert.equal(isPathAllowedInLanProfile("/icpc/other-contest/judge", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/psut-2026/submit", "psut-2026"), true);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/other-contest/submit", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/icpc", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/icpc/seat-maps/abc", "psut-2026"), false);
    assert.equal(isPathAllowedInLanProfile("/api/icpc/pc2/export", "psut-2026"), false);
  });

  it("shouldUseSecureCookies protects cloud prod while allowing Portable LAN HTTP mode", async () => {
    const { shouldUseSecureCookies } = await import("./lan-profile");
    assert.equal(shouldUseSecureCookies({ NODE_ENV: "development" }), false);
    assert.equal(shouldUseSecureCookies({ NODE_ENV: "production" }), true);
    // Cloud prod cannot be weakened even if ALLOW_INSECURE_LAN_COOKIES=1 is set
    assert.equal(
      shouldUseSecureCookies({ NODE_ENV: "production", ALLOW_INSECURE_LAN_COOKIES: "1" }),
      true,
    );
    assert.equal(
      shouldUseSecureCookies({ NODE_ENV: "production", ARENA_PROFILE: "judge-portal", ALLOW_INSECURE_LAN_COOKIES: "1" }),
      true,
    );
    // LAN profile over HTTPS stays Secure=true
    assert.equal(
      shouldUseSecureCookies({ NODE_ENV: "production", ARENA_PROFILE: "lan-contest", NEXT_PUBLIC_SITE_URL: "https://lan.psutacm.com" }),
      true,
    );
    // Portable LAN over plain HTTP sets Secure=false so remote lab browsers accept login cookies
    assert.equal(
      shouldUseSecureCookies({ NODE_ENV: "production", ARENA_PROFILE: "lan-contest", ALLOW_INSECURE_LAN_COOKIES: "1" }),
      false,
    );
    assert.equal(
      shouldUseSecureCookies({ NODE_ENV: "production", ARENA_PROFILE: "lan-contest", NEXT_PUBLIC_SITE_URL: "http://10.0.0.5:3000" }),
      false,
    );
  });
});
