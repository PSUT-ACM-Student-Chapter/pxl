import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertSafeLocalDevEnv,
  buildLocalEnvFileContent,
  DEFAULT_LOCAL_DATABASE_URL,
  isLocalHostname,
  parseDevUpArgs,
  parseDotEnv,
  parseSafeLocalDatabaseUrl,
  shouldRunSeed,
} from "./dev-up-core";

describe("dev-up-core (#649)", () => {
  it("allows only local loopback database hosts and refuses production/remote URLs", () => {
    assert.equal(isLocalHostname("localhost"), true);
    assert.equal(isLocalHostname("127.0.0.1"), true);
    assert.equal(isLocalHostname("::1"), true);
    assert.equal(isLocalHostname("[::1]"), true);
    assert.equal(isLocalHostname("pxl-postgres"), false);
    assert.equal(isLocalHostname("db.psutacm.com"), false);

    const parsed = parseSafeLocalDatabaseUrl(DEFAULT_LOCAL_DATABASE_URL, "development");
    assert.equal(parsed.host, "localhost");
    assert.equal(parsed.bindHost, "127.0.0.1");
    assert.equal(parsed.port, 5434);
    assert.equal(parsed.pgliteDir, ".pglite");

    const alt = parseSafeLocalDatabaseUrl("postgresql://postgres:postgres@127.0.0.1:5435/postgres", "development");
    assert.equal(alt.port, 5435);
    assert.equal(alt.pgliteDir, ".pglite-5435");

    const ipv6 = parseSafeLocalDatabaseUrl("postgres://postgres:postgres@[::1]:5434/postgres", "development");
    assert.equal(ipv6.host, "::1");
    assert.equal(ipv6.bindHost, "::1");

    assert.throws(
      () => parseSafeLocalDatabaseUrl("postgres://arena:pass@pxl-postgres:5432/arena_prod", "development"),
      /non-local database host/i,
    );
    assert.throws(
      () => parseSafeLocalDatabaseUrl(DEFAULT_LOCAL_DATABASE_URL, " PRODUCTION "),
      /NODE_ENV=production/i,
    );
    assert.throws(
      () => parseSafeLocalDatabaseUrl("http://localhost:5434/postgres", "development"),
      /protocol/i,
    );
    assert.throws(
      () => parseSafeLocalDatabaseUrl("postgres://localhost:5434/postgres?host=db.prod.internal", "development"),
      /non-local DATABASE_URL query parameter/i,
    );
    assert.throws(
      () => parseSafeLocalDatabaseUrl("postgres://localhost:5434/postgres?hostaddr=10.0.0.5", "development"),
      /non-local DATABASE_URL query parameter/i,
    );

    // Credentials must be redacted even when unencoded passwords contain `/` or spaces
    for (const badUrl of [
      "postgres://admin:superSecret123@bad host:5432/prod",
      "postgres://admin:p/ass word@bad host:5432/prod",
    ]) {
      try {
        parseSafeLocalDatabaseUrl(badUrl, "development");
        assert.fail("expected invalid URL error");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        assert.ok(!msg.includes("superSecret123"), "error message must redact credentials");
        assert.ok(!msg.includes("p/ass word"), "error message must redact passwords with slash/space");
        assert.ok(msg.includes("<redacted>"));
      }
    }
  });

  it("blocks APP_ENV=preview and non-local PGHOST/PGHOSTADDR overrides", () => {
    assert.throws(
      () =>
        assertSafeLocalDevEnv({
          APP_ENV: "preview",
          DATABASE_URL: DEFAULT_LOCAL_DATABASE_URL,
        }),
      /APP_ENV=preview/i,
    );
    assert.throws(
      () =>
        assertSafeLocalDevEnv({
          PGHOST: "pxl-postgres",
          DATABASE_URL: DEFAULT_LOCAL_DATABASE_URL,
        }),
      /PGHOST/i,
    );
    assert.throws(
      () =>
        assertSafeLocalDevEnv({
          PGHOSTADDR: "192.168.1.50",
          DATABASE_URL: DEFAULT_LOCAL_DATABASE_URL,
        }),
      /PGHOSTADDR/i,
    );

    const safe = assertSafeLocalDevEnv({
      PGHOST: "127.0.0.1",
      DATABASE_URL: DEFAULT_LOCAL_DATABASE_URL,
    });
    assert.equal(safe.port, 5434);
  });

  it("generates and parses a complete local .env.local file and ignores prototype keys", () => {
    const secret = "a".repeat(43);
    const content = buildLocalEnvFileContent(secret);
    const env = parseDotEnv(content);

    assert.equal(env.DATABASE_URL, DEFAULT_LOCAL_DATABASE_URL);
    assert.equal(env.APP_SECRET, secret);
    assert.equal(env.DEV_LOGIN, "1");
    assert.equal(env.ADMIN_EMAILS, "admin@seed.local");
    assert.equal(env.IDE_LOCAL_RUNNER, "1");

    assert.throws(() => buildLocalEnvFileContent("too-short"), /at least 32/i);

    const parsedQuotes = parseDotEnv(`
      # comment
      export FOO="bar baz"
      SINGLE='quoted'
      EMPTY=
      __proto__=polluted
      constructor=polluted
      prototype=polluted
    `);
    assert.equal(parsedQuotes.FOO, "bar baz");
    assert.equal(parsedQuotes.SINGLE, "quoted");
    assert.equal(parsedQuotes.EMPTY, "");
    assert.equal(Object.prototype.hasOwnProperty.call(parsedQuotes, "__proto__"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedQuotes, "constructor"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedQuotes, "prototype"), false);
  });

  it("separates dev:up flags from next dev passthrough args and computes seed policy", () => {
    const args = parseDevUpArgs(["--seed", "-p", "3005", "--turbopack"]);
    assert.equal(args.forceSeed, true);
    assert.equal(args.skipSeed, false);
    assert.equal(args.port, 3005);
    assert.deepEqual(args.nextArgs, ["-p", "3005", "--turbopack"]);

    const altPort = parseDevUpArgs(["--no-seed", "--port=3010"]);
    assert.equal(altPort.skipSeed, true);
    assert.equal(altPort.port, 3010);
    assert.deepEqual(altPort.nextArgs, ["--port=3010"]);

    assert.equal(shouldRunSeed({ markerExists: false, forceSeed: false, skipSeed: false }), true);
    assert.equal(shouldRunSeed({ markerExists: true, forceSeed: false, skipSeed: false }), false);
    assert.equal(shouldRunSeed({ markerExists: true, forceSeed: true, skipSeed: false }), true);
    assert.equal(shouldRunSeed({ markerExists: false, forceSeed: true, skipSeed: true }), false);
  });
});
