import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDuelHostModal,
  DUEL_HOST_MODAL_PREFIX,
  DUEL_SLASH_COMMANDS,
  formatBlindDuelPendingMessage,
  formatBlindDuelStartedMessage,
  formatDirectDuelEmbed,
  formatDuelClosedMessage,
  normalizeDuelDuration,
  parseDuelHostModalFields,
  parseDuelHostModalId,
} from "./discord-duel-ui";

test("DUEL_SLASH_COMMANDS: satisfies Discord registration rules (required before optional, <=100 char descriptions, no problem option on /duel-host)", () => {
  for (const cmd of DUEL_SLASH_COMMANDS) {
    assert.ok(cmd.description.length <= 100, `command ${cmd.name} description > 100 chars`);
    let seenOptional = false;
    for (const opt of cmd.options) {
      assert.ok(opt.description.length <= 100, `${cmd.name}.${opt.name} description > 100 chars`);
      if (opt.required) {
        assert.equal(seenOptional, false, `${cmd.name}.${opt.name} required option appears after optional option`);
      } else {
        seenOptional = true;
      }
    }
  }
  const duelHost = DUEL_SLASH_COMMANDS.find((c) => c.name === "duel-host");
  assert.ok(duelHost);
  assert.equal(
    duelHost.options.some((o) => (o.name as string) === "problem"),
    false,
    "/duel-host must never expose problem as a public slash-command option",
  );
});

test("buildDuelHostModal: fits Discord modal limits across 0, 1, and 2 prefilled players", () => {
  // With both Discord users picked in /duel-host -> compact 2-field modal
  const twoUserModal = buildDuelHostModal({
    p1DiscordId: "123456789012345678",
    p2DiscordId: "987654321098765432",
    minutes: 45,
    rated: true,
  });
  assert.ok(twoUserModal.custom_id.startsWith(DUEL_HOST_MODAL_PREFIX));
  assert.ok(twoUserModal.custom_id.length <= 100);
  assert.ok(twoUserModal.title.length <= 45);
  assert.equal(twoUserModal.components.length, 2);
  for (const row of twoUserModal.components) {
    assert.equal(row.type, 1);
    assert.equal(row.components.length, 1);
    assert.equal(row.components[0].type, 4);
    assert.ok(row.components[0].label.length <= 45);
  }
  assert.deepEqual(parseDuelHostModalId(twoUserModal.custom_id), {
    p1DiscordId: "123456789012345678",
    p2DiscordId: "987654321098765432",
    durationMin: 45,
    rated: true,
  });

  // With 1 Discord user picked -> 3-field modal asking for Player 2 handle + hidden problem/rating
  const oneUserModal = buildDuelHostModal({
    p1DiscordId: "123456789012345678",
    minutes: 30,
  });
  assert.equal(oneUserModal.components.length, 3);
  assert.equal(oneUserModal.components[0].components[0].custom_id, "player2");
  assert.deepEqual(parseDuelHostModalId(oneUserModal.custom_id), {
    p1DiscordId: "123456789012345678",
    p2DiscordId: null,
    durationMin: 30,
    rated: false,
  });

  // With no Discord users picked -> 4-field modal asking for CF handles + hidden problem/rating
  const handleModal = buildDuelHostModal({ minutes: 999 });
  assert.equal(handleModal.components.length, 4);
  assert.deepEqual(parseDuelHostModalId(handleModal.custom_id), {
    p1DiscordId: null,
    p2DiscordId: null,
    durationMin: 60,
    rated: false,
  });

  assert.equal(normalizeDuelDuration(30), 30);
  assert.equal(normalizeDuelDuration(90), 90);
  assert.equal(normalizeDuelDuration(123), 60);
  assert.equal(normalizeDuelDuration(null), 60);

  // Invalid custom_id rejected
  assert.equal(parseDuelHostModalId("duel:host:submit:bad:12345:60:0"), null);
  assert.equal(parseDuelHostModalId("duel:host:submit:::999:0"), null);
  assert.equal(parseDuelHostModalId("ops:issue:submit"), null);
});

test("parseDuelHostModalFields: validates problem vs rating, handle requirements, and strips leading @", () => {
  assert.deepEqual(
    parseDuelHostModalFields({ problem: "1950C", rating: "" }, { hasP1: true, hasP2: true }),
    { ok: true, problemInput: "1950C" },
  );
  assert.deepEqual(
    parseDuelHostModalFields({ problem: "", rating: "1400" }, { hasP1: true, hasP2: true }),
    { ok: true, targetRating: 1400 },
  );
  assert.deepEqual(
    parseDuelHostModalFields(
      { player1: "@alice", player2: " @bob ", problem: "https://codeforces.com/gym/104555/problem/B" },
      { hasP1: false, hasP2: false },
    ),
    {
      ok: true,
      player1Handle: "alice",
      player2Handle: "bob",
      problemInput: "https://codeforces.com/gym/104555/problem/B",
    },
  );
  // Problem takes precedence over stray/blank rating text
  assert.deepEqual(
    parseDuelHostModalFields({ problem: "1950C", rating: "not-a-rating" }, { hasP1: true, hasP2: true }),
    { ok: true, problemInput: "1950C" },
  );
  // Missing both problem and rating
  assert.equal(parseDuelHostModalFields({ problem: "", rating: "" }, { hasP1: true, hasP2: true }).ok, false);
  // Missing handles when not prefilled via Discord users
  assert.equal(parseDuelHostModalFields({ player1: "alice", problem: "1950C" }, { hasP1: false, hasP2: false }).ok, false);
  // Bad rating values
  assert.equal(parseDuelHostModalFields({ rating: "1450" }, { hasP1: true, hasP2: true }).ok, false);
  assert.equal(parseDuelHostModalFields({ rating: "500" }, { hasP1: true, hasP2: true }).ok, false);
  assert.equal(parseDuelHostModalFields({ rating: "abc" }, { hasP1: true, hasP2: true }).ok, false);
});

test("formatDirectDuelEmbed: displays random/custom CF/Gym problems, redacts private CF Groups, escapes handles & validates snowflakes", () => {
  const pub = formatDirectDuelEmbed({
    duelId: "d-1",
    siteUrl: "https://arena.psutacm.com",
    challengerHandle: "a_b_c",
    opponentHandle: "bob_1",
    opponentDiscordId: "222222222222222222",
    durationMin: 60,
    rated: false,
    targetRating: 1200,
    problem: {
      key: "1950-C",
      name: "Clock Conversion",
      rating: 800,
      url: "https://codeforces.com/problemset/problem/1950/C",
    },
  });
  assert.match(pub.embeds[0].title, /a\\_b\\_c/);
  assert.match(pub.embeds[0].description, /1950C/);
  assert.match(pub.embeds[0].description, /Clock Conversion/);
  assert.match(pub.embeds[0].description, /800/);
  assert.match(pub.embeds[0].description, /unrated/);
  assert.ok(pub.components[0].components.length <= 4, "leaves room for Open PXL Arena button");

  // Random-rating duel + invalid snowflake guard
  const randomDuel = formatDirectDuelEmbed({
    duelId: "d-rand",
    siteUrl: "https://arena.psutacm.com",
    challengerHandle: "alice",
    opponentHandle: "bob",
    opponentDiscordId: "not-a-snowflake",
    durationMin: 30,
    rated: true,
    targetRating: 1500,
  });
  assert.equal(randomDuel.content, "");
  assert.deepEqual(randomDuel.allowed_mentions, { parse: [], users: [] });
  assert.match(randomDuel.embeds[0].description, /random \*\*1500\*\*/);
  assert.match(randomDuel.embeds[0].description, /rated/);

  // Private CF Group: MUST NEVER leak group URL, group code, or secret title in public Discord channel
  const priv = formatDirectDuelEmbed({
    duelId: "d-2",
    siteUrl: "https://arena.psutacm.com",
    challengerHandle: "alice",
    opponentHandle: "bob",
    opponentDiscordId: "222222222222222222",
    durationMin: 45,
    rated: false,
    targetRating: 1200,
    problem: {
      key: "555555-B",
      name: "Secret Training Boss",
      rating: null,
      url: "https://codeforces.com/group/XYZSECRET99/contest/555555/problem/B",
    },
  });
  assert.doesNotMatch(priv.embeds[0].description, /XYZSECRET99/);
  assert.doesNotMatch(priv.embeds[0].description, /Secret Training Boss/);
  assert.doesNotMatch(priv.embeds[0].description, /555555/);
  assert.match(priv.embeds[0].description, /Private Group problem/);
});

test("formatBlindDuelPendingMessage, StartedMessage & ClosedMessage: strictly spoiler-free across all modes", () => {
  const pending = formatBlindDuelPendingMessage({
    duelId: "d-blind",
    siteUrl: "https://arena.psutacm.com",
    p1Handle: "alice_1",
    p2Handle: "bob_2",
    hostDisplay: "@coach",
    durationMin: 60,
    rated: false,
    hasCustomProblem: true,
    targetRating: null,
    ready: { a: true, b: false },
    p1DiscordId: "111111111111111111",
    p2DiscordId: "222222222222222222",
    pingPlayers: true,
  });
  assert.match(pending.embeds[0].title, /alice\\_1 vs bob\\_2/);
  assert.match(pending.embeds[0].description, /Mystery problem set by \*\*@coach\*\*/);
  assert.match(pending.embeds[0].description, /P1 \(\*\*alice\\_1\*\*\): \*\*Ready ✓\*\*/);
  assert.match(pending.embeds[0].description, /P2 \(\*\*bob\\_2\*\*\): Waiting…/);
  assert.deepEqual(pending.allowed_mentions, { parse: [], users: ["111111111111111111", "222222222222222222"] });
  assert.ok(pending.components[0].components.length <= 4, "leaves room for Open PXL Arena button");

  // Random-rating blind duel with pingPlayers: false (e.g. button edit after 1st ready)
  const randomBlind = formatBlindDuelPendingMessage({
    duelId: "d-blind-r",
    siteUrl: "https://arena.psutacm.com",
    p1Handle: "alice",
    p2Handle: "bob",
    hostDisplay: "Coach",
    durationMin: 45,
    rated: true,
    hasCustomProblem: false,
    targetRating: 1600,
    ready: { a: true, b: false },
    pingPlayers: false,
  });
  assert.equal(randomBlind.content, "");
  assert.deepEqual(randomBlind.allowed_mentions, { parse: [], users: [] });
  assert.match(randomBlind.embeds[0].description, /Blind \*\*1600\*\* duel set by \*\*Coach\*\*/);
  assert.match(randomBlind.embeds[0].description, /rated/);

  // Countdown (future startsAt)
  const countdown = formatBlindDuelStartedMessage({
    duelId: "d-blind",
    siteUrl: "https://arena.psutacm.com",
    p1Handle: "alice_1",
    p2Handle: "bob_2",
    startsAtMs: 1_800_000_020_000,
    nowMs: 1_800_000_000_000,
  });
  assert.match(countdown.embeds[0].title, /Blind Duel starting · alice\\_1 vs bob\\_2/);
  assert.match(countdown.embeds[0].description, /Both players are ready/);
  assert.match(countdown.embeds[0].description, /<t:1800000020:R>/);

  // Already live (startsAt in the past)
  const live = formatBlindDuelStartedMessage({
    duelId: "d-blind",
    siteUrl: "https://arena.psutacm.com",
    p1Handle: "alice_1",
    p2Handle: "bob_2",
    startsAtMs: 1_799_999_000_000,
    nowMs: 1_800_000_000_000,
  });
  assert.match(live.embeds[0].title, /Blind Duel live · alice\\_1 vs bob\\_2/);
  assert.doesNotMatch(live.embeds[0].description, /reveals <t:/);

  // Finished blind duel
  const finished = formatBlindDuelStartedMessage({
    duelId: "d-blind",
    siteUrl: "https://arena.psutacm.com",
    p1Handle: "alice_1",
    p2Handle: "bob_2",
    status: "finished",
  });
  assert.match(finished.embeds[0].title, /Blind Duel finished · alice\\_1 vs bob\\_2/);
  assert.match(finished.embeds[0].description, /has ended/);

  const closed = formatDuelClosedMessage({
    duelId: "d-blind",
    siteUrl: "https://arena.psutacm.com",
    title: "🎭 Blind duel declined",
    description: "Declined by **alice** before starting.",
  });
  assert.equal(closed.components.length, 0);
  assert.equal(closed.embeds[0].title, "🎭 Blind duel declined");
});
