import type { PersonalWrappedPayload } from "./wrapped-types";

// Pure Discord share builders for PXL Rewind: supports sharing either the full
// year Overview or any specific metric highlight — every share attaches a
// custom PXL-themed 16:9 PNG card matching the user's chosen costume & theme.

export type WrappedShareKind = "overview" | "solves" | "rating" | "arena" | "bot" | "pets" | "cp31" | "twin";

export type WrappedShareStyle = {
  costume?: string;
  theme?: string;
};

export type WrappedShareOption = {
  id: WrappedShareKind;
  label: string;
  icon: string;
  hint: string;
};

const ALL_SHARE_KINDS = new Set<string>(["overview", "solves", "rating", "arena", "bot", "pets", "cp31", "twin"]);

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
    { id: "overview", label: "Full Overview", icon: "✦", hint: "Full trading card PNG + top stats" },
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
  if (p.cp31 && p.cp31.totalAllTime > 0) {
    opts.push({
      id: "cp31",
      label: "CP-31 Sheet",
      icon: "📘",
      hint: `${p.cp31.totalAllTime} solved · ${p.cp31.solvedInYear} in ${p.year}`,
    });
  }
  if (p.codingTwin) {
    opts.push({
      id: "twin",
      label: "Coding Twin",
      icon: "👯",
      hint: `@${p.codingTwin.handle} (${p.codingTwin.matchPct}% sync)`,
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
  cp31: 0x0085ca, // ACM blue
  twin: 0xe0457b, // Vapor pink
  arena: 0xd7263d, // Signal red
  bot: 0x6b4cb8, // Grape purple
  pets: 0xe07b24, // Warm orange
};

const THEME_EMBED_COLOR: Record<string, number> = {
  crt: 0x3ddc5f,
  navy: 0x0085ca,
  sunset: 0xe0457b,
  gold: 0xf2b134,
};

const VALID_COSTUMES = new Set([
  "eoy",
  "winter",
  "christmas",
  "summer",
  "spring",
  "silly",
  "champion",
  "wizard",
  "knight",
  "owl",
  "sensei",
  "retro",
]);

function buildCardImageUrl(
  base: string,
  year: number,
  handle: string,
  kind: WrappedShareKind,
  style?: WrappedShareStyle,
): string {
  const qs = new URLSearchParams({
    handle,
    format: "og",
  });
  if (kind !== "overview") qs.set("kind", kind);
  if (style?.costume && VALID_COSTUMES.has(style.costume)) qs.set("costume", style.costume);
  if (style?.theme && Object.hasOwn(THEME_EMBED_COLOR, style.theme)) qs.set("theme", style.theme);
  return `${base}/api/wrapped/${year}/card?${qs.toString()}`;
}

/** Build the Discord embed payload for posting to #arena via PXL Bot. */
export function buildDiscordShareEmbed(
  p: PersonalWrappedPayload,
  kind: WrappedShareKind,
  siteUrl: string,
  style?: WrappedShareStyle,
): WrappedDiscordEmbed {
  const base = siteUrl.replace(/\/+$/, "");
  const pageUrl = `${base}/wrapped/${p.year}/${encodeURIComponent(p.handle)}`;
  const safeCostume = style?.costume && VALID_COSTUMES.has(style.costume) ? style.costume : undefined;
  const safeTheme = style?.theme && Object.hasOwn(THEME_EMBED_COLOR, style.theme) ? style.theme : undefined;
  const cardImgUrl = buildCardImageUrl(base, p.year, p.handle, kind, { costume: safeCostume, theme: safeTheme });
  const color = (safeTheme && THEME_EMBED_COLOR[safeTheme]) || EMBED_COLOR[kind];
  const safeHandle = escMd(p.handle);
  const styleSuffix = safeCostume ? ` · PXL ${safeCostume.toUpperCase()}` : "";
  const footer = { text: `PXL Rewind ${p.year} · PSUT ACM Arena${styleSuffix}` };

  if (kind === "solves") {
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "Unique Solves", value: `**${p.cf.uniqueSolves.toLocaleString()}**`, inline: true },
      { name: "Best Streak", value: `**${p.cf.longestStreak} days** (${p.cf.activeDays} active)`, inline: true },
      { name: "First-Try AC", value: `**${p.cf.firstTryRate}%**`, inline: true },
    ];
    if (p.cf.hardestSolve) {
      fields.push({
        name: "Hardest Boss Slain",
        value: `**${escMd(p.cf.hardestSolve.key.replace("-", ""))}** · ${escMd(p.cf.hardestSolve.name)} ${p.cf.hardestSolve.rating ? `\`[${p.cf.hardestSolve.rating}]\`` : ""}`,
        inline: false,
      });
    }
    const upsolves = p.cf.modes.practice + p.cf.modes.outOfComp;
    if (upsolves > 0) {
      fields.push({
        name: "Upsolves & Practice",
        value: `**${upsolves.toLocaleString()}** practice ACs · **${p.cf.modes.contestant}** live contest ACs`,
        inline: false,
      });
    }
    return {
      title: `✓ ${safeHandle}'s ${p.year} Solves & Streak`,
      description: `> ${p.clockArchetype.title} — ${p.clockArchetype.blurb}`,
      url: pageUrl,
      color,
      fields,
      image: { url: cardImgUrl },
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
      color,
      fields,
      image: { url: cardImgUrl },
      footer,
    };
  }

  if (kind === "cp31" && p.cp31 && p.cp31.totalAllTime > 0) {
    const pct = Math.round((p.cp31.totalAllTime / Math.max(1, p.cp31.totalSheetProblems)) * 100);
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "Total CP-31 Solved", value: `**${p.cp31.totalAllTime}** / ${p.cp31.totalSheetProblems} (${pct}%)`, inline: true },
      { name: `Solved in ${p.year}`, value: `**${p.cp31.solvedInYear}** problems`, inline: true },
      { name: "Highest Tier", value: p.cp31.topRating ? `**${p.cp31.topRating}**` : "—", inline: true },
    ];
    if (p.cp31.fullClearedRatings.length > 0) {
      fields.push({
        name: "Full-Cleared Tiers (31/31)",
        value: p.cp31.fullClearedRatings.map((r) => `\`${r}\``).join(" · "),
        inline: false,
      });
    }
    return {
      title: `📘 ${safeHandle}'s TLE CP-31 Sheet Progress`,
      description: `> Grinding the TLE Eliminators CP-31 Sheet — **${p.cp31.totalAllTime}** problems conquered!`,
      url: pageUrl,
      color,
      fields,
      image: { url: cardImgUrl },
      footer,
    };
  }

  if (kind === "twin" && p.codingTwin) {
    const fields: WrappedDiscordEmbed["fields"] = [
      { name: "PSUT Coding Twin", value: `**@${escMd(p.codingTwin.handle)}**`, inline: true },
      { name: "Sync Score", value: `**${p.codingTwin.matchPct}%**`, inline: true },
      { name: "Twin Rating", value: p.codingTwin.rating ? `**${p.codingTwin.rating}**` : "Unrated", inline: true },
    ];
    if (p.codingTwin.reasons.length > 0) {
      fields.push({
        name: "Why You're Twins",
        value: p.codingTwin.reasons.slice(0, 3).join(" · "),
        inline: false,
      });
    }
    return {
      title: `👯 ${safeHandle} × ${escMd(p.codingTwin.handle)} — PSUT Coding Twins`,
      description: `> **${p.codingTwin.matchPct}% coding wavelength sync** in ${p.year}!`,
      url: pageUrl,
      color,
      fields,
      image: { url: cardImgUrl },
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
      color,
      fields,
      image: { url: cardImgUrl },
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
      color,
      fields,
      image: { url: cardImgUrl },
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
      color,
      fields,
      image: { url: cardImgUrl },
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
    color,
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
  style?: WrappedShareStyle,
): string {
  const embed = buildDiscordShareEmbed(p, kind, siteUrl, style);
  const lines = [
    `**${embed.title}**`,
    embed.description,
    ...embed.fields.map((f) => `• **${f.name}:** ${f.value}`),
    embed.url,
  ];
  return lines.join("\n");
}
