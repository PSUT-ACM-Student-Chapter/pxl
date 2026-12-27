import test from "node:test";
import assert from "node:assert/strict";
import {
  availableStageDrawModes,
  buildContestStageDeck,
  buildReelSequence,
  buildStageDrawCards,
  clampRevealCount,
  isStageDrawLocked,
  isStageFinishedStatus,
  MAX_CUSTOM_SLIDES,
  MAX_STAGE_REVEAL_COUNT,
  normalizeCustomSlides,
  normalizeStageImageUrl,
  parseStageBodyBlocks,
  type StageContestSnapshot,
} from "./stage-mode-rules";

test("normalizeStageImageUrl allows public https images (including fc* and 172.32.*) and blocks private IPv4/IPv6/decimal/hex/localhost/unsafe schemes", () => {
  assert.equal(normalizeStageImageUrl("https://cdn.example.com/banner.png"), "https://cdn.example.com/banner.png");
  assert.equal(normalizeStageImageUrl("https://fcdn.example.com/a.png"), "https://fcdn.example.com/a.png");
  assert.equal(normalizeStageImageUrl("https://fd-assets.example.org/logo.webp"), "https://fd-assets.example.org/logo.webp");
  assert.equal(normalizeStageImageUrl("https://172.32.0.1/public.png"), "https://172.32.0.1/public.png");

  // Unsafe schemes & credentials
  assert.equal(normalizeStageImageUrl("http://cdn.example.com/banner.png"), undefined);
  assert.equal(normalizeStageImageUrl("javascript:alert(1)"), undefined);
  assert.equal(normalizeStageImageUrl("data:image/svg+xml,<svg/>"), undefined);
  assert.equal(normalizeStageImageUrl("https://user:pass@cdn.example.com/a.png"), undefined);

  // Private IPv4 (including decimal/hex encodings), .local/.internal, and localhost variants
  assert.equal(normalizeStageImageUrl("https://127.0.0.1/secret.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://2130706433/secret.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://0x7f000001/secret.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://0.0.0.0/secret.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://10.0.0.5/internal.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://100.64.1.2/cgnat.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://172.16.0.1/private.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://192.168.1.1/router.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://169.254.169.254/latest/meta-data"), undefined);
  assert.equal(normalizeStageImageUrl("https://localhost/img.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://localhost./img.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://app.localhost/img.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://printer.local/img.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://metadata.internal/img.png"), undefined);

  // Bracketed IPv6 loopback, ULA, link-local, and IPv4-mapped private addresses
  assert.equal(normalizeStageImageUrl("https://[::]/a.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://[::1]/a.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://[fc00::1]/a.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://[fd12::1]/a.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://[fe80::1]/a.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://[::ffff:127.0.0.1]/a.png"), undefined);
  assert.equal(normalizeStageImageUrl("https://[::ffff:7f00:1]/a.png"), undefined);
});

test("normalizeCustomSlides clamps count, sanitizes ids/text, and drops empty slides", () => {
  const input = [
    { id: "bad id!!", title: "  Wi-Fi & Lab Rules \u0007 ", badge: "ONSITE", body: "- No phones\n- Ask runners", placement: "after_welcome" },
    { id: "empty", title: "   ", body: "  " },
    { id: "img", title: "Sponsor", body: "Thanks!", imageUrl: "javascript:alert(1)", placement: "invalid_slot" },
  ];
  const out = normalizeCustomSlides(input);
  assert.equal(out.length, 2);
  assert.equal(out[0]!.id, "badid");
  assert.equal(out[0]!.title, "Wi-Fi & Lab Rules");
  assert.equal(out[0]!.placement, "after_welcome");
  assert.equal(out[1]!.imageUrl, undefined);
  assert.equal(out[1]!.placement, "after_rules");

  const many = Array.from({ length: 20 }, (_, i) => ({ id: `s-${i}`, title: `Slide ${i}`, body: "hi" }));
  assert.equal(normalizeCustomSlides(many).length, MAX_CUSTOM_SLIDES);
});

test("buildStageDrawCards is deterministic across reloads, handles odd-player BYE, rehearsal override on locked brackets, and seats", () => {
  const base: Pick<StageContestSnapshot, "lockedMatchups" | "participants" | "drawSeed" | "drawLocked" | "participantNoun"> = {
    drawSeed: "locked-seed-42",
    drawLocked: false,
    participantNoun: "players",
    lockedMatchups: [],
    participants: [
      { id: "u3", label: "charlie", seatLabel: "Lab-03" },
      { id: "u1", label: "alice", seatLabel: "Lab-01" },
      { id: "u4", label: "dana", seatLabel: "Lab-04" },
      { id: "u2", label: "bob", seatLabel: "Lab-02" },
    ],
  };

  assert.deepEqual(availableStageDrawModes(base), ["matchups", "seats", "spotlight"]);

  const run1 = buildStageDrawCards(base, "matchups");
  const run2 = buildStageDrawCards({ ...base, participants: [...base.participants].reverse() }, "matchups");
  assert.deepEqual(run1, run2);
  assert.equal(run1.length, 2);

  // Odd number of participants produces a BYE card
  const oddCards = buildStageDrawCards({ ...base, participants: base.participants.slice(0, 3) }, "matchups");
  assert.equal(oddCards.length, 2);
  assert.equal(oddCards[1]!.rightLabel, "BYE");

  // Rehearsal override produces rehearsal-badged cards without altering locked mode
  const rehearsal = buildStageDrawCards(base, "matchups", "rehearsal-999");
  assert.ok(rehearsal[0]!.badge.includes("REHEARSAL"));

  // Seats mode preserves every seated participant
  const seatCards = buildStageDrawCards(base, "seats");
  assert.equal(seatCards.length, 4);
  assert.equal(new Set(seatCards.map((c) => c.leftLabel)).size, 4);

  // Locked matchups take priority over preview pairing when not in rehearsal
  const lockedSnapshot = {
    ...base,
    drawLocked: true,
    lockedMatchups: [
      { id: "m1", roundLabel: "Quarterfinals", labelA: "alice", labelB: "bob", seedA: 1, seedB: 4, seatA: "Lab-01", seatB: "Lab-04" },
    ],
  };
  const withLocked = buildStageDrawCards(lockedSnapshot, "matchups");
  assert.equal(withLocked.length, 1);
  assert.equal(withLocked[0]!.headline, "alice vs bob");
  assert.ok(withLocked[0]!.leftMeta?.includes("#1"));

  // Rehearsal override on a locked bracket previews fresh pairings without showing locked matches
  const lockedRehearsal = buildStageDrawCards(lockedSnapshot, "matchups", "rehearsal-locked-1");
  assert.equal(lockedRehearsal.length, 2);
  assert.ok(lockedRehearsal[0]!.badge.includes("REHEARSAL"));
});

test("isStageDrawLocked, buildContestStageDeck, reel builder, body blocks, and reveal ceiling", () => {
  assert.equal(isStageDrawLocked({ kind: "tournament", status: "registration", hasLockedSeed: false }), false);
  assert.equal(isStageDrawLocked({ kind: "tournament", status: "registration", hasLockedSeed: true }), true);
  assert.equal(isStageDrawLocked({ kind: "tournament", status: "cancelled", hasLockedSeed: false }), true);
  assert.equal(isStageDrawLocked({ kind: "icpc", status: "scheduled" }), false);
  assert.equal(isStageDrawLocked({ kind: "icpc", status: "running" }), true);
  assert.equal(isStageDrawLocked({ kind: "icpc", status: "archived" }), true);
  assert.equal(isStageDrawLocked({ kind: "minidiv", status: "lobby" }), false);
  assert.equal(isStageDrawLocked({ kind: "minidiv", status: "cancelled" }), true);

  const deck = buildContestStageDeck({
    status: "archived",
    participants: [],
    lockedMatchups: [],
    podium: [{ rank: 1, label: "Team Alpha" }],
    customSlides: [
      { id: "c1", title: "Welcome Note", body: "Hello", placement: "after_welcome" },
      { id: "c2", title: "Wi-Fi", body: "Pass: psut", placement: "after_rules" },
      { id: "c3", title: "Prizes", body: "Swag", placement: "after_draw" },
    ],
  });

  assert.deepEqual(
    deck.map((s) => s.id),
    ["welcome", "custom-c1", "rules", "custom-c2", "roster", "draw", "custom-c3", "action"],
  );
  assert.equal(deck[deck.length - 1]!.navLabel, "Podium");
  assert.equal(isStageFinishedStatus("archived"), true);
  assert.equal(isStageFinishedStatus("running"), false);

  const reel = buildReelSequence(["alice", "bob", "charlie"], "bob", "seed-1", 8);
  assert.equal(reel.length, 8);
  assert.equal(reel[reel.length - 1], "bob");

  const blocks = parseStageBodyBlocks("# Lab Rules\n- No AI tools\n* Bring student ID\nGood luck!");
  assert.deepEqual(blocks, [
    { type: "heading", text: "Lab Rules" },
    { type: "bullet", text: "No AI tools" },
    { type: "bullet", text: "Bring student ID" },
    { type: "paragraph", text: "Good luck!" },
  ]);

  assert.equal(clampRevealCount(99, 5), 5);
  assert.equal(clampRevealCount(-3, 5), 0);
  assert.equal(clampRevealCount(3_000_000_000, 3_000_000_000), MAX_STAGE_REVEAL_COUNT);
});
