// Characterization tests for the refactor-simplify branch: they pin down what
// main does for the modules that branch touched (kv and locks, the member
// visibility filters, the Discord helpers), through functions both versions
// have, so main and the branch must pass them alike.
//
// They need a local database and the react-server condition, so `npm test`
// leaves them out. Run them against a local PGlite (never production):
//   npm run db:local   (then migrate it, see CLAUDE.md)
//   DATABASE_URL=postgres://postgres:postgres@localhost:5434/postgres \
//     npx tsx --conditions=react-server --test --test-force-exit src/lib/characterization/*.test.ts

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { SQL } from "drizzle-orm";

process.env.DISCORD_BOT_TOKEN = "fake";
process.env.DISCORD_API_BASE = "http://discord.test";
process.env.NEXT_PUBLIC_APP_URL = "http://arena.test";
const SITE = "http://arena.test";

// A path in a variable, so the type checker doesn't follow it: main has these in ../sync.
const load = (path: string) => import(path);

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let answers: { status: number; json?: unknown }[] = [];
const realFetch = globalThis.fetch;

/** Discord answers with `answers` in order (200 {} once they run out) and every request is kept in `calls`. */
function fakeDiscord() {
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", path: String(url).replace("http://discord.test", ""), body: init?.body ? JSON.parse(String(init.body)) : null });
    const a = answers.shift() ?? { status: 200, json: {} };
    return new Response(a.status === 204 ? null : JSON.stringify(a.json ?? {}), { status: a.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const arenaButton = { type: 2, style: 5, label: "Open PXL Arena", url: SITE, emoji: { name: "👾" } };

describe("kv and locks", () => {
  let kv: { getKv: (k: string) => Promise<string | null>; setKv: (k: string, v: string) => Promise<void>; tryLock: (n: string, ms?: number) => Promise<boolean>; unlock: (n: string) => Promise<void> };
  before(async () => {
    kv = await load("../kv").catch(() => load("../sync"));
  });

  test("a missing key is null; set, then overwrite", async () => {
    const key = `test:char:${Date.now()}`;
    assert.equal(await kv.getKv(key), null);
    await kv.setKv(key, "one");
    assert.equal(await kv.getKv(key), "one");
    await kv.setKv(key, "two");
    assert.equal(await kv.getKv(key), "two");
  });

  test("a lock is taken once until it is released or expires", async () => {
    const name = `test-char-${Date.now()}`;
    assert.equal(await kv.tryLock(name), true);
    assert.equal(await kv.tryLock(name), false);
    await kv.unlock(name);
    assert.equal(await kv.tryLock(name), true);
    const short = `${name}-short`;
    assert.equal(await kv.tryLock(short, -1000), true);
    assert.equal(await kv.tryLock(short), true, "an expired lock can be taken again");
  });
});

describe("visibleMember", () => {
  const tag = `char${Date.now()}`;
  let rows: (cond: SQL) => Promise<string[]>;
  let visibleMember: SQL;
  before(async () => {
    const { db, users } = await load("@/db");
    const { and, like } = await import("drizzle-orm");
    ({ visibleMember } = await load("../filters"));
    const people = [
      { name: "shown", cfHandle: `${tag}_shown`, hidden: false, banned: false },
      { name: "hidden", cfHandle: `${tag}_hidden`, hidden: true, banned: false },
      { name: "banned", cfHandle: `${tag}_banned`, hidden: false, banned: true },
      { name: "nohandle", cfHandle: null, hidden: false, banned: false },
    ];
    await db.insert(users).values(people.map((p) => ({ ...p, email: `${p.name}.${tag}@example.com`, cfHandleLower: p.cfHandle?.toLowerCase() ?? null })));
    rows = async (cond) => {
      const found = await db.select({ name: users.name }).from(users).where(and(like(users.email, `%.${tag}@example.com`), cond));
      return found.map((r: { name: string }) => r.name).sort();
    };
  });

  test("only members with a handle, not hidden and not banned", async () => {
    assert.deepEqual(await rows(visibleMember), ["shown"]);
  });
});

describe("Discord helpers", () => {
  let d: typeof import("../discord");
  before(async () => {
    d = await load("../discord");
    fakeDiscord();
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  test("md escapes Discord markdown without stray backslashes", () => {
    assert.equal(d.md("a_b*c~d`e|f[j](k)\\"), "a\\_b\\*c\\~d\\`e\\|f\\[j\\](k)\\\\");
    assert.equal(d.md("Banh-mi"), "Banh-mi");
    assert.equal(d.md("Multi-Colored Segments"), "Multi-Colored Segments");
    assert.equal(d.md("Codeforces Round 1136 (Div. 1)"), "Codeforces Round 1136 (Div. 1)");
    assert.equal(d.md("Codeforces Round #900 > #899"), "Codeforces Round #900 > #899");
    assert.equal(d.md("# Title\n## Sub\n- item\n-# subtext\n> quote\n>>> block\n-1"), "\\# Title\n\\## Sub\n\\- item\n\\-# subtext\n\\> quote\n\\>>> block\n-1");
  });

  test("withArenaButton adds the Open PXL Arena button once, where there's room", () => {
    assert.deepEqual(d.withArenaButton({ content: "hi" }), { content: "hi", components: [{ type: 1, components: [arenaButton] }] });
    const link = (n: number) => ({ type: 2, style: 5, label: `b${n}`, url: `https://x.test/${n}` });
    assert.deepEqual(d.withArenaButton({ components: [{ type: 1, components: [link(1)] }] }), { components: [{ type: 1, components: [link(1), arenaButton] }] });
    const full = { type: 1, components: [1, 2, 3, 4, 5].map(link) };
    assert.deepEqual(d.withArenaButton({ components: [full] }), { components: [full, { type: 1, components: [arenaButton] }] });
    const has = { components: [{ type: 1, components: [{ ...link(1), url: `${SITE}/` }] }] };
    assert.equal(d.withArenaButton(has), has);
    const fiveRows = { components: [1, 2, 3, 4, 5].map(() => ({ type: 1, components: [1, 2, 3, 4, 5].map(link) })) };
    assert.deepEqual(d.withArenaButton(fiveRows), fiveRows);
  });

  test("postLecture: the lecture's post, with times every reader sees in their own zone", async () => {
    calls = [];
    const ok = await d.postLecture("chan", {
      track: "Beginner",
      title: "Prefix sums",
      when: new Date("2026-11-20T15:00:00Z"),
      body: "Bring a laptop.",
      links: [{ label: "My_Slides", url: "https://example.com/s" }],
      url: `${SITE}/training/beginner/lecture/1`,
    });
    assert.equal(ok, true);
    assert.deepEqual(calls, [
      {
        method: "POST",
        path: "/channels/chan/messages",
        body: {
          embeds: [
            {
              title: "📚 Beginner · Prefix sums",
              url: `${SITE}/training/beginner/lecture/1`,
              color: 0x0085ca,
              description: "<t:1795186800:F> (<t:1795186800:R>)\n\nBring a laptop.",
              fields: [{ name: "Links", value: "[My\\_Slides](https://example.com/s)" }],
              footer: { text: "All of this track's lectures and resources are on the Arena → Training." },
            },
          ],
          allowed_mentions: { parse: [] },
          components: [{ type: 1, components: [arenaButton] }],
        },
      },
    ]);
  });

  test("postLecture with no time, body or links; false when Discord refuses", async () => {
    calls = [];
    answers = [{ status: 403, json: { message: "Missing Access", code: 50001 } }];
    const ok = await d.postLecture("chan", { track: "T", title: "L", when: null, body: null, links: [], url: `${SITE}/x` });
    assert.equal(ok, false);
    const embed = (calls[0].body as { embeds: Record<string, unknown>[] }).embeds[0];
    assert.equal(embed.description, undefined);
    assert.equal(embed.fields, undefined);
  });

  test("pinMessage: the newer endpoint, the older one on a 404, false otherwise", async () => {
    calls = [];
    answers = [{ status: 204 }];
    assert.equal(await d.pinMessage("c", "m"), true);
    assert.deepEqual(calls.map((c) => c.path), ["/channels/c/messages/pins/m"]);

    calls = [];
    answers = [{ status: 404, json: { message: "Unknown" } }, { status: 204 }];
    assert.equal(await d.pinMessage("c", "m"), true);
    assert.deepEqual(calls.map((c) => c.path), ["/channels/c/messages/pins/m", "/channels/c/pins/m"]);

    answers = [{ status: 404 }, { status: 404 }];
    assert.equal(await d.pinMessage("c", "m"), false);
    answers = [{ status: 403 }];
    assert.equal(await d.pinMessage("c", "m"), false);
    answers = [{ status: 404 }, { status: 500 }];
    assert.equal(await d.pinMessage("c", "m"), false);
  });

  test("postOrEdit: edits in place, posts anew when the message is gone (404), throws on other errors", async () => {
    calls = [];
    answers = [{ status: 200, json: { id: "m1" } }];
    assert.equal(await d.postOrEdit("c", "m1", { content: "x" }), "m1");
    assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["PATCH /channels/c/messages/m1"]);

    calls = [];
    answers = [{ status: 404, json: { message: "Unknown Message" } }, { status: 200, json: { id: "m2" } }];
    assert.equal(await d.postOrEdit("c", "m1", { content: "x" }), "m2");
    assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["PATCH /channels/c/messages/m1", "POST /channels/c/messages"]);
    assert.deepEqual(calls[1].body, { content: "x", allowed_mentions: { parse: [] }, components: [{ type: 1, components: [arenaButton] }] });

    answers = [{ status: 500, json: { message: "Server error" } }];
    await assert.rejects(d.postOrEdit("c", "m1", { content: "x" }), (e: Error & { status?: number }) => e.message === "Server error" && e.status === 500);

    calls = [];
    answers = [{ status: 200, json: { id: "m3" } }];
    assert.equal(await d.postOrEdit("c", null, { content: "x" }), "m3");
    assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["POST /channels/c/messages"]);
  });

  test("postToDiscord: channels, the @Arena ping only when switched on, and crossposts", async () => {
    await d.saveDiscordConfig({ arenaChannelId: "arena", announceChannelId: "announce", contestsChannelId: null, arenaRoleId: "role" });
    const config = await d.getDiscordConfig();
    await d.saveDiscordConfig({ pings: { ...config.pings, daily: true, ratings: false } });

    calls = [];
    answers = [{ status: 200, json: { id: "p1" } }];
    assert.equal(await d.postToDiscord("arena", { content: "hello" }, "daily"), true);
    assert.deepEqual(calls, [
      {
        method: "POST",
        path: "/channels/arena/messages",
        body: { content: "<@&role> hello", allowed_mentions: { parse: [], roles: ["role"] }, components: [{ type: 1, components: [arenaButton] }] },
      },
    ]);

    // #contest-announcements falls back to #arena-announcements; a switched-off ping mentions nobody; announcement channels crosspost.
    calls = [];
    answers = [{ status: 200, json: { id: "p2" } }, { status: 200, json: {} }];
    assert.equal(await d.postToDiscord("contests", { content: "round" }, "ratings"), true);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      ["POST /channels/announce/messages", "POST /channels/announce/messages/p2/crosspost"],
    );
    assert.deepEqual((calls[0].body as { allowed_mentions: unknown; content: string }).allowed_mentions, { parse: [], roles: [] });
    assert.equal((calls[0].body as { content: string }).content, "round");

    // A ping with no text is just the mention.
    calls = [];
    answers = [{ status: 200, json: { id: "p3" } }];
    await d.postToDiscord("arena", { embeds: [{ title: "x" }] }, "daily");
    assert.equal((calls[0].body as { content: string }).content, "<@&role>");

    // Discord failing never throws.
    answers = [{ status: 500, json: { message: "down" } }];
    assert.equal(await d.postToDiscord("arena", { content: "x" }), false);
  });

  test("setupChannels: #arena lets @everyone send messages and use slash commands, while announcement channels stay read-only", async () => {
    const SEND_MESSAGES = BigInt(1) << BigInt(11);
    const USE_APPLICATION_COMMANDS = BigInt(1) << BigInt(31);
    const MENTION_EVERYONE = BigInt(1) << BigInt(17);

    calls = [];
    answers = [
      { status: 200, json: { id: "bot-1" } }, // GET /users/@me
      { status: 200, json: [] }, // GET /guilds/g1/channels
      { status: 200, json: [{ id: "role-arena", name: "Arena" }] }, // GET /guilds/g1/roles
      { status: 200, json: { id: "cat-1" } }, // POST category PXL ARENA
      { status: 200, json: { id: "ch-announce" } }, // POST #arena-announcements
      { status: 200, json: { id: "ch-contests" } }, // POST #contest-announcements
      { status: 200, json: { id: "ch-arena" } }, // POST #arena
      { status: 200, json: { id: "ch-guide" } }, // POST #arena-commands
    ];

    await d.setupChannels("g1");

    type Overwrite = { id: string; allow: string; deny: string };
    const created = calls
      .filter((c) => c.method === "POST" && c.path === "/guilds/g1/channels")
      .map((c) => c.body as { name: string; permission_overwrites?: Overwrite[] });

    const everyoneIn = (name: string) => {
      const ch = created.find((c) => c.name === name);
      assert.ok(ch, `expected channel ${name}`);
      const ow = ch.permission_overwrites?.find((o) => o.id === "g1");
      assert.ok(ow, `expected @everyone overwrite in ${name}`);
      return { allow: BigInt(ow.allow), deny: BigInt(ow.deny) };
    };

    const arena = everyoneIn("arena");
    assert.notEqual(arena.allow & SEND_MESSAGES, BigInt(0));
    assert.notEqual(arena.allow & USE_APPLICATION_COMMANDS, BigInt(0));
    assert.equal(arena.deny & SEND_MESSAGES, BigInt(0));
    assert.notEqual(arena.deny & MENTION_EVERYONE, BigInt(0));

    for (const ro of ["arena-announcements", "contest-announcements", "arena-commands"]) {
      const perms = everyoneIn(ro);
      assert.equal(perms.allow & SEND_MESSAGES, BigInt(0));
      assert.notEqual(perms.deny & SEND_MESSAGES, BigInt(0));
    }
  });
});

after(async () => {
  const { sql } = await load("@/db");
  await sql?.end?.({ timeout: 1 }).catch(() => {});
});
