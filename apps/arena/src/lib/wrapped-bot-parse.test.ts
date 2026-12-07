import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildClubBotAndPetsSummary,
  buildPersonalBotAndPetsInsights,
  createEmptyBotDetails,
  isPetMediaAttachment,
  parseTleCommand,
  recordMessageContentVibes,
  recordPetMessageContent,
  recordPetPost,
  recordTleCommand,
} from "./wrapped-bot-parse";

describe("parseTleCommand", () => {
  it("recognizes all TLE bot categories, aliases, gitgud deltas (including 0/50) and stalk targets", () => {
    const gg = parseTleCommand(";gitgud +200");
    assert.ok(gg);
    assert.equal(gg.name, "gitgud");
    assert.equal(gg.category, "gitgud");
    assert.equal(gg.gitgudDelta, 200);

    assert.equal(parseTleCommand(";GG 0")?.gitgudDelta, 0);
    assert.equal(parseTleCommand(";gitgud 50")?.gitgudDelta, 50);
    assert.equal(parseTleCommand(";gotgud")?.category, "gitgud");
    assert.equal(parseTleCommand(";dgg")?.category, "gitgud");
    assert.equal(parseTleCommand(";dailyfair")?.category, "gitgud");
    assert.equal(parseTleCommand(";duel challenge @bob")?.category, "duels");
    assert.equal(parseTleCommand(";relay start")?.category, "duels");
    assert.equal(parseTleCommand(";tle 1400")?.category, "grind");
    assert.equal(parseTleCommand(";slackers")?.category, "grind");
    assert.equal(parseTleCommand(";ask should I sleep?")?.category, "fun");
    assert.equal(parseTleCommand(";where are the prizes")?.category, "fun");
    assert.equal(parseTleCommand(";farewell bye pxl")?.category, "farewell");
    assert.equal(parseTleCommand(";stay pls")?.category, "farewell");
    assert.equal(parseTleCommand(";whereispxl")?.category, "farewell");

    const stalkOther = parseTleCommand(";stalk tourist +dp");
    assert.equal(stalkOther?.stalkTarget, "tourist");
    assert.equal(parseTleCommand(";stalk")?.stalkTarget, "__self__");
  });

  it("ignores emoticons, punctuation-wrapped prose, prototype keys, and unknown commands", () => {
    assert.equal(parseTleCommand(";)"), null);
    assert.equal(parseTleCommand(";)no"), null);
    assert.equal(parseTleCommand(";;;help"), null);
    assert.equal(parseTleCommand(";where?"), null);
    assert.equal(parseTleCommand("; gitgud"), null);
    assert.equal(parseTleCommand(";notarealcmd"), null);
    assert.equal(parseTleCommand(";stalk __proto__")?.stalkTarget, null);
    assert.equal(parseTleCommand(";stalk constructor")?.stalkTarget, null);
  });
});

describe("isPetMediaAttachment & club/personal bot + pets aggregation", () => {
  it("tracks TLE bot commands, ChristmasFarewell, signature lift, hidden privacy, and #pets stats", () => {
    assert.equal(isPetMediaAttachment({ content_type: "image/jpeg", filename: "cat.jpg" }), true);
    assert.equal(isPetMediaAttachment({ filename: "dog.webp" }), true);
    assert.equal(isPetMediaAttachment({ content_type: "application/pdf", filename: "a.pdf" }), false);

    const d1 = createEmptyBotDetails();
    for (let i = 0; i < 5; i++) recordTleCommand(d1, "u1", parseTleCommand(";where are the prizes")!);
    recordTleCommand(d1, "u1", parseTleCommand(";gitgud +200")!);
    recordTleCommand(d1, "u1", parseTleCommand(";gotgud")!);
    recordTleCommand(d1, "u1", parseTleCommand(";farewell bye")!);
    recordTleCommand(d1, "u1", parseTleCommand(";gift hat")!);
    recordTleCommand(d1, "u1", parseTleCommand(";pxl")!);
    recordTleCommand(d1, "u1", parseTleCommand(";whereispxl")!);
    recordTleCommand(d1, "u1", parseTleCommand(";stalk <@999888777>")!, new Map([["999888777", "bob_cf"]]));
    recordPetPost(d1, {
      messageId: "m1",
      channelId: "pets",
      authorId: "u1",
      authorName: "alice",
      at: "2026-05-02T12:00:00Z",
      month: 4,
      mediaCount: 2,
      reactions: [{ emoji: "❤️", count: 14 }, { emoji: "🐱", count: 6 }],
      url: "https://discord.com/channels/g/pets/m1",
    });

    const dHidden = createEmptyBotDetails();
    recordPetPost(dHidden, {
      messageId: "m-hidden",
      channelId: "pets",
      authorId: "u-hidden",
      authorName: "secret",
      at: "2026-05-03T12:00:00Z",
      month: 4,
      mediaCount: 1,
      reactions: [{ emoji: "❤️", count: 999 }],
      url: "https://discord.com/channels/g/pets/m-hidden",
    });

    const d2 = createEmptyBotDetails();
    for (let i = 0; i < 10; i++) recordTleCommand(d2, "u2", parseTleCommand(";gitgud +100")!);
    for (let i = 0; i < 8; i++) recordTleCommand(d2, "u2", parseTleCommand(";gotgud")!);
    for (let i = 0; i < 2; i++) recordTleCommand(d2, "u2", parseTleCommand(";nogud")!);

    const club = buildClubBotAndPetsSummary([
      { discordId: "u1", username: "alice", handle: "alice_cf", details: d1 },
      { discordId: "u2", username: "bob", handle: "bob_cf", details: d2 },
      { discordId: "u-hidden", username: "secret", handle: "secret_cf", isHidden: true, details: dHidden },
    ]);

    assert.equal(club.gitgudEconomy.gitguds, 11);
    assert.equal(club.gitgudEconomy.gotguds, 9);
    assert.equal(club.gitgudEconomy.noguds, 2);
    assert.equal(club.gitgudEconomy.followThroughPct, 82);
    // Hidden member's pet post must NOT appear in public topPosts, though totals still count
    assert.equal(club.pets.totalPosts, 2);
    assert.equal(club.pets.topPosts.length, 1);
    assert.equal(club.pets.topPosts[0].messageId, "m1");

    const personal = buildPersonalBotAndPetsInsights(d1, club);
    assert.ok(personal);
    assert.equal(personal.signatureCommand?.cmd, ";where");
    assert.equal(personal.topStalked?.target, "bob_cf");
    assert.equal(personal.pets.topEmoji, "❤️");
    assert.ok(personal.pxlBotQuote.includes(";where"));

    // Verify farewell quote never prints "0× ;stay"
    const dFarewellOnly = createEmptyBotDetails();
    recordTleCommand(dFarewellOnly, "u3", parseTleCommand(";farewell")!);
    recordTleCommand(dFarewellOnly, "u3", parseTleCommand(";gift mug")!);
    recordTleCommand(dFarewellOnly, "u3", parseTleCommand(";pxl")!);
    recordTleCommand(dFarewellOnly, "u3", parseTleCommand(";whereispxl")!);
    const fwPersonal = buildPersonalBotAndPetsInsights(dFarewellOnly, club);
    assert.ok(fwPersonal && !fwPersonal.pxlBotQuote.includes("0×"));
  });

  it("extracts privacy-safe chat vibes and #pets species, moods & hype comments", () => {
    const d = createEmptyBotDetails();
    recordMessageContentVibes(d, "LETS GOOOOO FINALLY ACCEPTED!! 😂 <:pxl_hype:123456789012345678>");
    recordMessageContentVibes(d, "got WA on test 2 again lmao 😭");
    recordMessageContentVibes(d, "ههههه need coffee at 3am?");
    recordMessageContentVibes(d, "```cpp\nint main() {}\n```");

    recordPetMessageContent(d, "look at my sleepy cat loaf بسة", [{ emoji: "🐱", count: 5 }], true);
    recordPetMessageContent(d, "my puppy has crazy zoomies!", [{ emoji: "🐶", count: 4 }], true);

    const hypeOnly = createEmptyBotDetails();
    recordPetMessageContent(hypeOnly, "aww so cute!! ❤️", [], false);
    recordPetMessageContent(hypeOnly, "ما شاء الله يجنن", [], false);
    recordPetMessageContent(hypeOnly, "adorable baby 🥺", [], false);

    const club = buildClubBotAndPetsSummary([
      { discordId: "u1", username: "alice", handle: "alice_cf", details: d },
      { discordId: "u2", username: "bob", handle: "bob_cf", details: hypeOnly },
    ]);

    assert.equal(club.chatCulture?.totalLaughs, 3);
    assert.equal(club.chatCulture?.totalCodeBlocks, 1);
    assert.equal(club.chatCulture?.totalWaRants, 1);
    assert.equal(club.chatCulture?.totalAcHype, 1);
    assert.equal(club.chatCulture?.totalCaffeineTalk, 1);
    assert.equal(club.chatCulture?.totalQuestions, 1);
    assert.equal(club.chatCulture?.totalAllCaps, 1);
    assert.equal(club.chatCulture?.topSentEmojis[0]?.emoji, ":pxl_hype:");

    assert.equal(club.pets.speciesCensus?.cats, 1);
    assert.equal(club.pets.speciesCensus?.dogs, 1);
    assert.equal(club.pets.moods?.sleepy, 1);
    assert.equal(club.pets.moods?.chonk, 1);
    assert.equal(club.pets.moods?.chaotic, 1);
    assert.equal(club.pets.totalHypeComments, 3);

    const hypePersonal = buildPersonalBotAndPetsInsights(hypeOnly, club, undefined, 5);
    assert.ok(hypePersonal);
    assert.equal(hypePersonal.pets.hypeComments, 3);
    assert.ok(hypePersonal.pxlPetsQuote.includes("3×"));
  });
});
