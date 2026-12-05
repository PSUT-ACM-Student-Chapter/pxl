import type { PersonalWrappedPayload } from "./wrapped-types";

// Pure Discord share builders for PXL Rewind: supports sharing either the full
// year Overview (with the 16:9 Trading Card PNG embedded) or a specific metric
// highlight (Solves & Streak, Rating Arc, Arena Battles, TLE Bot Lore, #pets).

export type WrappedShareKind = "overview" | "solves" | "rating" | "arena" | "bot" | "pets";

export type WrappedShareOption = {
  id: WrappedShareKind;
  label: string;
  icon: string;
  hint: string;
};

const ALL_SHARE_KINDS = new Set<string>(["overview", "solves", "rating", "arena", "bot", "pets"]);

export function isWrappedShareKind(v: string): v is WrappedShareKind {
  return ALL_SHARE_KINDS.has(v);
}

/** Escape Discord markdown characters in untrusted handles/names/tags. */
function escMd(text: string): string {
  return text.replace(/([\\*_~`|>#\-[\]()])/g, "\\$1");
}

/** Return the shareable overview + metric options that actually have data for this member. */
export function availableShareKinds(p: PersonalWrappedPayload): WrappedShareOption[] {
  const opts: WrappedShareOption[] = [
    { id: "overview", label: "Full Overview", icon: "✦", hint: "Trading card PNG + top stats" },
    { id: "solves", label: "Solves & Streak", icon: "✓", hint: `${p.cf.uniqueSolves} solves · ${p.cf.longestStreak}d streak` },
  ];
  if (p.cf.ratedContests > 0) {
    opts.push({
      id: "rating",
      label: "Rating Arc",
      icon: "📈",
      hint: `${p.cf.ratedContests} contests${p.cf.ratingPeak ? ` · peak ${p.cf.ratingPeak}` : ""}`,
    });
  }
  if (p.arena.isArenaActive) {
    opts.push({
      id: "arena",
      label: "Arena Battles",
      icon: "⚔️",
      hint: `${p.arena.gpEarned} GP · ${p.arena.duelWins}W duels`,
    });
  }
  if (p.discord && p.discord.legacyBotCommands > 0) {
    opts.push({
      id: "bot",
      label: "TLE Bot Lore",
      icon: "📼",
      hint: `${p.discord.legacyBotCommands} bot cmds`,
    });
  }
  if (p.discord?.botInsights && p.discord.botInsights.pets.posts > 0) {
    opts.push({
      id: "pets",
      label: "#pets Tax",
      icon: "🐾",
      hint: `${p.discord.botInsights.pets.posts} posts · ${p.discord.botInsights.pets.reactions} awws`,
    });
  }
  return opts;
}

export type WrappedDiscordEmbed = {
  title: string;
  description: string;
  url: string;
  color: number;
  fields: { name: string; value: string; inline?: boolean }[];
  footer: { text: string };
  image?: { url: string };
};

const EMBED_COLOR: Record<WrappedShareKind, number> = {
  overview: 0x0085ca, // ACM blue
  solves: 0x3ddc5f, // Phosphor green
  rating: 0xf2b134, // Amber gold
  arena: 0xd7263d, // Signal red
  bot: 0x6b4cb8, // Grape purple
  pets: 0xe07b24, // Warm orange
};

/** Build the Discord embed payload for posting to #arena via PXL Bot. */
export function buildDiscordShareEmbed(
  p: PersonalWrappedPayload,
  kind: WrappedShareKind,
  siteUrl: string,
): WrappedDiscordEmbed {
  const base = siteUrl.replace(/\/+$/, "");
  const pageUrl = `${base}/wrapped/${p.year}/${encodeURIComponent(p.handle)}`;
  const cardImgUrl = `${base}/api/wrapped/${p.year}/card?handle=${encodeURIComponent(p.handle)}&format=og`;
  const safeHandle = escMd(p.handle);
  const footer = { text: `PXL Rewind ${p.year} · PSUT ACM Arena` };

  if (kind === "solves") {
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "Unique Solves", value: `**${p.cf.uniqueSolves.toLocaleString()}**`, inline: true },
      { name: "Best Streak", value: `**${p.cf.longestStreak} days** (${p.cf.activeDays} active)`, inline: true },
      { name: "First-Try AC", value: `**${p.cf.firstTryRate}%**`, inline: true },
    ];
    if (p.cf.hardestSolve) {
      fields.push({
        name: "Hardest Solve",
        value: `**${escMd(p.cf.hardestSolve.key.replace("-", ""))}** · ${escMd(p.cf.hardestSolve.name)} ${p.cf.hardestSolve.rating ? `\`[${p.cf.hardestSolve.rating}]\`` : ""}`,
        inline: false,
      });
    }
    if (p.cf.topTags.length > 0) {
      fields.push({
        name: "Top Topics",
        value: p.cf.topTags
          .slice(0, 4)
          .map((t) => `\`${escMd(t.tag)}\` (${t.count})`)
          .join(" · "),
        inline: false,
      });
    }
    return {
      title: `✓ ${safeHandle}'s ${p.year} Solves & Streak`,
      description: `> ${p.clockArchetype.title} — ${p.clockArchetype.blurb}`,
      url: pageUrl,
      color: EMBED_COLOR.solves,
      fields,
      footer,
    };
  }

  if (kind === "rating") {
    const deltaStr =
      p.cf.ratingDelta !== null ? `${p.cf.ratingDelta >= 0 ? "+" : ""}${p.cf.ratingDelta}` : "—";
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "Rated Contests", value: `**${p.cf.ratedContests}**`, inline: true },
      { name: "Net Delta", value: `**${deltaStr}**`, inline: true },
      { name: "Peak Rating", value: `**${p.cf.ratingPeak ?? "—"}**`, inline: true },
    ];
    if (p.cf.biggestGain) {
      fields.push({
        name: "Best Single Round",
        value: `**+${p.cf.biggestGain.delta}** → ${p.cf.biggestGain.newRating} (${escMd(p.cf.biggestGain.contestName)})`,
        inline: false,
      });
    }
    if (p.cf.rankUps.length > 0) {
      const topUp = p.cf.rankUps[p.cf.rankUps.length - 1];
      fields.push({
        name: "Rank-Up Milestone",
        value: `${escMd(topUp.from)} → **${escMd(topUp.to)}** (${topUp.rating})`,
        inline: false,
      });
    }
    return {
      title: `📈 ${safeHandle}'s ${p.year} Rating Arc`,
      description: `> ${p.cf.ratingStart ?? "?"} → **${p.cf.ratingEnd ?? "?"}** across ${p.cf.ratedContests} rated rounds.`,
      url: pageUrl,
      color: EMBED_COLOR.rating,
      fields,
      footer,
    };
  }

  if (kind === "arena") {
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "GitGud GP", value: `**${p.arena.gpEarned.toLocaleString()} GP** (${p.arena.questsSolved} solved)`, inline: true },
      { name: "1v1 Duels", value: `**${p.arena.duelWins}W – ${p.arena.duelLosses}L** (${p.arena.duelRating})`, inline: true },
      { name: "Daily Guds", value: `**${p.arena.dailySolves}** (${p.arena.dailyFirstBloods}× First Blood)`, inline: true },
    ];
    if (p.arena.topRival) {
      fields.push({
        name: "Top Duel Rival",
        value: `**${escMd(p.arena.topRival.handle)}** (${p.arena.topRival.wins}W–${p.arena.topRival.losses}L in ${p.arena.topRival.played} duels)`,
        inline: false,
      });
    }
    if (p.arena.minidivsPlayed > 0 || p.arena.ideRuns > 0) {
      fields.push({
        name: "Mini Divs & PXL IDE",
        value: `${p.arena.minidivsPlayed} Mini Divs (${p.arena.minidivsWon} wins) · ${p.arena.ideRuns} IDE runs`,
        inline: false,
      });
    }
    return {
      title: `⚔️ ${safeHandle}'s ${p.year} Arena Battles`,
      description: `> Best GitGud combo: **${p.arena.bestQuestCombo}×** · ${p.arena.badgesUnlocked} badges unlocked.`,
      url: pageUrl,
      color: EMBED_COLOR.arena,
      fields,
      footer,
    };
  }

  if (kind === "bot" && p.discord) {
    const bi = p.discord.botInsights;
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "TLE Bot Commands", value: `**${p.discord.legacyBotCommands.toLocaleString()}**`, inline: true },
      {
        name: "GitGud Follow-Through",
        value: bi && bi.followThroughPct !== null ? `**${bi.followThroughPct}%** (${bi.gotgudCount}/${bi.gotgudCount + bi.nogudCount})` : "—",
        inline: true,
      },
      {
        name: "Top Command",
        value: p.discord.legacyBotTopCommands[0]
          ? `\`${p.discord.legacyBotTopCommands[0].cmd}\` (${p.discord.legacyBotTopCommands[0].count}×)`
          : "—",
        inline: true,
      },
    ];
    if (bi?.signatureCommand) {
      fields.push({
        name: "Signature Command",
        value: `\`${bi.signatureCommand.cmd}\` — **${bi.signatureCommand.lift}×** more than the server average!`,
        inline: false,
      });
    }
    if (bi && bi.farewell.total > 0) {
      fields.push({
        name: "🎄 PXL Christmas Farewell Lore",
        value: `${bi.farewell.signed ? "Signed the card · " : ""}${bi.farewell.gifts} gifts · ${bi.farewell.stayBribes}× \`;stay\` bribes`,
        inline: false,
      });
    }
    return {
      title: `📼 ${safeHandle}'s ${p.year} TLE Bot Lore`,
      description: `> ${bi?.pxlBotQuote ?? "From semicolon muscle memory to PXL Arena."}`,
      url: pageUrl,
      color: EMBED_COLOR.bot,
      fields,
      footer,
    };
  }

  if (kind === "pets" && p.discord?.botInsights && p.discord.botInsights.pets.posts > 0) {
    const pets = p.discord.botInsights.pets;
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "Pet Tax Paid", value: `**${pets.posts} posts** (${pets.media} photos/vids)`, inline: true },
      { name: "Total Awws", value: `**${pets.reactions.toLocaleString()}**`, inline: true },
      { name: "Top Reaction", value: pets.topEmoji ?? "❤️", inline: true },
    ];
    if (pets.topPost) {
      fields.push({
        name: "Most-Loved Pet Post",
        value: `**${pets.topPost.reactions} reactions** ${pets.topPost.topEmoji ?? "❤️"} — [Jump to post](${pets.topPost.url})`,
        inline: false,
      });
    }
    return {
      title: `🐾 ${safeHandle}'s ${p.year} #pets Tax Report`,
      description: `> ${p.discord.botInsights.pxlPetsQuote}`,
      url: pageUrl,
      color: EMBED_COLOR.pets,
      fields,
      footer,
    };
  }

  // Default: Full Year Overview with embedded 16:9 Trading Card PNG!
  const deltaStr =
    p.cf.ratingDelta !== null ? `${p.cf.ratingDelta >= 0 ? "+" : ""}${p.cf.ratingDelta}` : "—";
  const fields: WrappedDiscordEmbed["fields"] = [
    { name: "Solves & Streak", value: `**${p.cf.uniqueSolves.toLocaleString()}** solves · **${p.cf.longestStreak}d** streak`, inline: true },
    { name: "Rating", value: `${p.cf.rating ?? "Unrated"} (${deltaStr})`, inline: true },
  ];
  if (p.arena.isArenaActive) {
    fields.push({ name: "Arena", value: `**${p.arena.gpEarned} GP** · ${p.arena.duelWins}W duels`, inline: true });
  }
  if (p.discord) {
    const petPart = p.discord.botInsights && p.discord.botInsights.pets.posts > 0 ? ` · ${p.discord.botInsights.pets.posts} 🐾` : "";
    fields.push({
      name: "Discord & Bot",
      value: `**${p.discord.messageCount.toLocaleString()}** msgs · **${p.discord.legacyBotCommands}** TLE cmds${petPart}`,
      inline: true,
    });
  }
  if (p.championTitles.length > 0) {
    fields.push({
      name: `👑 ${p.year} PXL Champion`,
      value: p.championTitles.slice(0, 3).join(" · "),
      inline: false,
    });
  }

  return {
    title: `✦ ${safeHandle}'s ${p.year} PXL Rewind`,
    description: `**${p.archetype.icon} ${p.archetype.title}** — *“${p.archetype.tagline}”*`,
    url: pageUrl,
    color: EMBED_COLOR.overview,
    fields,
    image: { url: cardImgUrl },
    footer,
  };
}

/** Build a clean, paste-ready Discord markdown summary for the Copy button. */
export function buildDiscordCopyText(
  p: PersonalWrappedPayload,
  kind: WrappedShareKind,
  siteUrl: string,
): string {
  const embed = buildDiscordShareEmbed(p, kind, siteUrl);
  const lines = [
    `**${embed.title}**`,
    embed.description,
    ...embed.fields.map((f) => `• **${f.name}:** ${f.value}`),
    embed.url,
  ];
  return lines.join("\n");
}
