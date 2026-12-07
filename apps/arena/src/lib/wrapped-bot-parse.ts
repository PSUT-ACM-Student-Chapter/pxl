// Pure TLE Discord Bot command parser, #pets channel analyzer,
// personal bot insights, and global superlatives / Pets Hall of Fame builder.

export type TleCommandCategory =
  | "gitgud"
  | "duels"
  | "grind"
  | "stalk"
  | "fun"
  | "farewell";

export type PetPostHighlight = {
  messageId: string;
  channelId: string;
  authorId: string;
  authorName: string;
  reactions: number;
  topEmoji: string | null;
  at: string;
  attachmentCount: number;
  url: string;
};

export type PetSpeciesKey = "cats" | "dogs" | "birds" | "other";
export type PetMoodKey = "sleepy" | "chaotic" | "chonk";

export type ChatVibeCounters = {
  wordCount: number;
  laughs: number;
  allCapsHype: number;
  codeBlocks: number;
  waRants: number;
  acHype: number;
  caffeineTalk: number;
  ggCount: number;
  questions: number;
  customEmojisSent: Record<string, number>;
};

/** Stored per (year, discordId) in wrapped_discord_stats.bot_details JSONB. */
export type DiscordBotAndPetsDetails = {
  /** Normalized command name (without prefix, e.g. "gitgud") -> count. */
  commands: Record<string, number>;
  categories: Record<TleCommandCategory, number>;
  gitgudDeltaSum: number;
  gitgudDeltaCount: number;
  stalkTargets: Record<string, number>;
  selfStalks: number;
  farewellSigned: boolean;
  pxlGifts: number;
  pxlStayBribes: number;
  pxlChecks: number;
  // Pets channel
  petPosts: number;
  petMediaCount: number;
  petReactionsReceived: number;
  petPostsByMonth: number[]; // length 12 (Amman)
  petEmojis: Record<string, number>;
  topPetPosts: PetPostHighlight[];
  /** Message-content-powered #pets enrichments (optional for older snapshots). */
  petSpecies?: Record<PetSpeciesKey, number>;
  petMoods?: Record<PetMoodKey, number>;
  petHypeComments?: number;
  /** Message-content-powered general chat vibes (in-memory counters only, never raw text). */
  chatVibes?: ChatVibeCounters;
};

export type PersonalChatVibes = {
  wordCount: number;
  novelPct: number; // % of a 50,000-word novel
  avgWordsPerMsg: number;
  styleBadge: { icon: string; title: string; detail: string };
  laughs: number;
  allCapsHype: number;
  codeBlocks: number;
  waRants: number;
  acHype: number;
  caffeineTalk: number;
  ggCount: number;
  questions: number;
  topSentEmoji: { emoji: string; count: number } | null;
};

export type PersonalBotAndPetsInsights = {
  signatureCommand: { cmd: string; count: number; lift: number } | null;
  topCommands: { cmd: string; category: TleCommandCategory; count: number }[];
  gotgudCount: number;
  nogudCount: number;
  followThroughPct: number | null;
  avgGitgudDelta: number | null;
  leaderboardChecks: number;
  oracleCount: number; // ;ask + ;no
  prizeHunterCount: number; // ;where
  topStalked: { target: string; count: number; isSelf: boolean } | null;
  farewell: {
    total: number;
    signed: boolean;
    gifts: number;
    stayBribes: number;
    checks: number;
  };
  pets: {
    posts: number;
    media: number;
    reactions: number;
    topEmoji: string | null;
    topPost: PetPostHighlight | null;
    hypeComments?: number;
    topSpecies?: { key: PetSpeciesKey; label: string; icon: string; count: number } | null;
    speciesCounts?: Record<PetSpeciesKey, number>;
    moods?: Record<PetMoodKey, number>;
  };
  chatVibes?: PersonalChatVibes | null;
  pxlBotQuote: string;
  pxlPetsQuote: string;
};

export type ClubChatCulture = {
  totalWords: number;
  novelsEquivalent: number; // totalWords / 50000, rounded to 1 decimal
  totalLaughs: number;
  totalAllCaps: number;
  totalCodeBlocks: number;
  totalWaRants: number;
  totalAcHype: number;
  totalCaffeineTalk: number;
  totalGgs: number;
  totalQuestions: number;
  topSentEmojis: { emoji: string; count: number }[];
};

export type TleEraHighlights = {
  topCommanders: { name: string; handle: string | null; count: number }[];
  biggestEgoLifter: { name: string; handle: string | null; avgDelta: number; count: number } | null;
  topRetreater: { name: string; handle: string | null; noguds: number; gotguds: number } | null;
  topSelfStalker: { name: string; handle: string | null; count: number } | null;
  avgClubGitgudDelta: number | null;
};

export type ClubBotAndPetsSummary = {
  totalCommands: number;
  topCommands: { cmd: string; category: TleCommandCategory; count: number }[];
  gitgudEconomy: {
    gitguds: number;
    gotguds: number;
    noguds: number;
    followThroughPct: number | null;
  };
  farewellLore: {
    total: number;
    farewells: number;
    gifts: number;
    stayBribes: number;
    whereispxl: number;
  };
  mostStalked: { target: string; count: number } | null;
  tleHighlights?: TleEraHighlights;
  pets: {
    totalPosts: number;
    totalMedia: number;
    totalReactions: number;
    peakMonth: number | null;
    topEmojis: { emoji: string; count: number }[];
    topPosts: PetPostHighlight[];
    speciesCensus?: Record<PetSpeciesKey, number>;
    moods?: Record<PetMoodKey, number>;
    totalHypeComments?: number;
  };
  chatCulture?: ClubChatCulture;
  /** Normalized command -> server count for personal Signature Command lift. */
  serverCommandCounts: Record<string, number>;
};

// ---------------------------------------------------------------------------
// Prototype-safe record helpers
// ---------------------------------------------------------------------------

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_STALK_TARGETS = 100;

function isSafeKey(key: string): boolean {
  return key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function safeInc(obj: Record<string, number>, key: string, by = 1, maxKeys?: number) {
  if (!isSafeKey(key)) return;
  if (Object.hasOwn(obj, key)) {
    obj[key] = (typeof obj[key] === "number" ? obj[key] : 0) + by;
  } else if (!maxKeys || Object.keys(obj).length < maxKeys) {
    obj[key] = by;
  }
}

function safeEntries(obj: Record<string, number> | null | undefined): [string, number][] {
  if (!obj) return [];
  const out: [string, number][] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isSafeKey(k) && typeof v === "number" && Number.isFinite(v)) out.push([k, v]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Complete TLE Bot `;help` command catalog
// ---------------------------------------------------------------------------

const COMMAND_CATEGORY: Record<string, TleCommandCategory> = {
  // GitGud & leaderboards
  gitgud: "gitgud",
  gotgud: "gitgud",
  nogud: "gitgud",
  gitlog: "gitgud",
  nogudlog: "gitgud",
  gimme: "gitgud",
  dgg: "gitgud",
  wgg: "gitgud",
  mgg: "gitgud",
  gudgitters: "gitgud",
  monthlygudgitters: "gitgud",
  dailyfair: "gitgud",
  weeklyfair: "gitgud",
  monthlyfair: "gitgud",
  gitgudplot: "gitgud",
  ggplot: "gitgud",

  // Duels, contests, VCs & tournaments
  duel: "duels",
  fair_duel: "duels",
  relay: "duels",
  bracket: "duels",
  vc: "duels",
  ratedvc: "duels",
  get_ratedvc_channel: "duels",
  vcperformance: "duels",
  vcrating: "duels",
  vcratings: "duels",
  mashup: "duels",
  teamrate: "duels",
  round: "duels",
  clist: "duels",
  ranklist: "duels",
  problemratings: "duels",
  remind: "duels",
  firstblood: "duels",

  // Grind, CP-31, streaks, training & unfinished business
  tle: "grind",
  tle_handle: "grind",
  tle_leaderboard: "grind",
  streak: "grind",
  badge: "grind",
  upsolve: "grind",
  retry: "grind",
  fullsolve: "grind",
  todo: "grind",
  training: "grind",
  slackers: "grind",
  wrapup: "grind",

  // Stalking, graphs & handles
  stalk: "stalk",
  plot: "stalk",
  handle: "stalk",
  role: "stalk",
  roleupdate: "stalk",

  // Fun, decision & community
  ask: "fun",
  no: "fun",
  where: "fun",
  interactive: "fun",
  starboard: "fun",
  meta: "fun",
  help: "fun",

  // ChristmasFarewell & PXL lore
  card: "farewell",
  farewell: "farewell",
  gift: "farewell",
  stay: "farewell",
  whereispxl: "farewell",
  pxl: "farewell",
};

const COMMAND_ALIASES: Record<string, string> = {
  gg: "gitgud",
  yesno: "no",
  yn: "no",
  fb: "firstblood",
  sb: "starboard",
  cp31: "tle",
};

export const LEADERBOARD_CHECK_CMDS = new Set([
  "dgg",
  "wgg",
  "mgg",
  "gudgitters",
  "monthlygudgitters",
  "dailyfair",
  "weeklyfair",
  "monthlyfair",
  "tle_leaderboard",
]);

export function tleCommandCategory(name: string): TleCommandCategory {
  return Object.hasOwn(COMMAND_CATEGORY, name) ? COMMAND_CATEGORY[name] : "fun";
}

export type ParsedTleCommand = {
  name: string;
  category: TleCommandCategory;
  gitgudDelta: number | null;
  stalkTarget: string | null;
};

/**
 * Parse a Discord message starting with `prefix` (default ";") into a known TLE bot command.
 * Requires an exact known command token (no leading/trailing punctuation) so prose/emoticons never false-positive.
 */
export function parseTleCommand(content: string | undefined, prefix = ";"): ParsedTleCommand | null {
  if (!content || !prefix) return null;
  const trimmed = content.trim();
  if (!trimmed.startsWith(prefix)) return null;
  const rest = trimmed.slice(prefix.length);
  if (!rest || /^\s/.test(rest)) return null;

  const parts = rest.split(/\s+/);
  const raw = parts[0].toLowerCase();
  if (!/^[a-z0-9_]+$/.test(raw)) return null;

  const name = Object.hasOwn(COMMAND_ALIASES, raw) ? COMMAND_ALIASES[raw] : raw;
  if (!Object.hasOwn(COMMAND_CATEGORY, name)) return null;
  const category = COMMAND_CATEGORY[name];

  const args = parts.slice(1);
  let gitgudDelta: number | null = null;
  let stalkTarget: string | null = null;

  if (name === "gitgud" && args[0]) {
    const tok = args[0];
    if (/^[+-]\d{1,4}$/.test(tok)) {
      const n = Number(tok);
      if (n >= -1000 && n <= 1000) gitgudDelta = n;
    } else if (/^\d{1,4}$/.test(tok)) {
      const n = Number(tok);
      if (n >= 0 && n <= 600) gitgudDelta = n;
    }
  }

  if (name === "stalk") {
    const firstArg = args.find((a) => !a.startsWith("+") && !a.startsWith("-") && !a.startsWith("~"));
    if (firstArg) {
      const mention = firstArg.match(/^<@!?(\d{5,25})>$/);
      if (mention) {
        stalkTarget = `user:${mention[1]}`;
      } else {
        const lower = firstArg.toLowerCase();
        if (/^[a-z0-9_.-]{1,40}$/.test(lower) && isSafeKey(lower)) {
          stalkTarget = lower;
        }
      }
    } else {
      stalkTarget = "__self__";
    }
  }

  return { name, category, gitgudDelta, stalkTarget };
}

const PET_MEDIA_EXT = /\.(png|jpe?g|gif|webp|avif|mp4|mov|webm|m4v)(\?|$)/i;

export function isPetMediaAttachment(att: unknown): boolean {
  if (!att || typeof att !== "object") return false;
  const a = att as { content_type?: string | null; filename?: string | null };
  if (typeof a.content_type === "string" && (a.content_type.startsWith("image/") || a.content_type.startsWith("video/"))) {
    return true;
  }
  if (typeof a.filename === "string" && PET_MEDIA_EXT.test(a.filename)) return true;
  return false;
}

export function createEmptyChatVibes(): ChatVibeCounters {
  return {
    wordCount: 0,
    laughs: 0,
    allCapsHype: 0,
    codeBlocks: 0,
    waRants: 0,
    acHype: 0,
    caffeineTalk: 0,
    ggCount: 0,
    questions: 0,
    customEmojisSent: {},
  };
}

export function createEmptyBotDetails(): DiscordBotAndPetsDetails {
  return {
    commands: {},
    categories: { gitgud: 0, duels: 0, grind: 0, stalk: 0, fun: 0, farewell: 0 },
    gitgudDeltaSum: 0,
    gitgudDeltaCount: 0,
    stalkTargets: {},
    selfStalks: 0,
    farewellSigned: false,
    pxlGifts: 0,
    pxlStayBribes: 0,
    pxlChecks: 0,
    petPosts: 0,
    petMediaCount: 0,
    petReactionsReceived: 0,
    petPostsByMonth: Array<number>(12).fill(0),
    petEmojis: {},
    topPetPosts: [],
    petSpecies: { cats: 0, dogs: 0, birds: 0, other: 0 },
    petMoods: { sleepy: 0, chaotic: 0, chonk: 0 },
    petHypeComments: 0,
    chatVibes: createEmptyChatVibes(),
  };
}

export function cloneBotDetails(raw: DiscordBotAndPetsDetails | null | undefined): DiscordBotAndPetsDetails {
  if (!raw) return createEmptyBotDetails();
  const commands: Record<string, number> = {};
  for (const [k, v] of safeEntries(raw.commands)) commands[k] = v;
  const stalkTargets: Record<string, number> = {};
  for (const [k, v] of safeEntries(raw.stalkTargets)) stalkTargets[k] = v;
  const petEmojis: Record<string, number> = {};
  for (const [k, v] of safeEntries(raw.petEmojis)) petEmojis[k] = v;
  const customEmojisSent: Record<string, number> = {};
  for (const [k, v] of safeEntries(raw.chatVibes?.customEmojisSent)) customEmojisSent[k] = v;

  return {
    commands,
    categories: {
      gitgud: raw.categories?.gitgud ?? 0,
      duels: raw.categories?.duels ?? 0,
      grind: raw.categories?.grind ?? 0,
      stalk: raw.categories?.stalk ?? 0,
      fun: raw.categories?.fun ?? 0,
      farewell: raw.categories?.farewell ?? 0,
    },
    gitgudDeltaSum: raw.gitgudDeltaSum ?? 0,
    gitgudDeltaCount: raw.gitgudDeltaCount ?? 0,
    stalkTargets,
    selfStalks: raw.selfStalks ?? 0,
    farewellSigned: Boolean(raw.farewellSigned),
    pxlGifts: raw.pxlGifts ?? 0,
    pxlStayBribes: raw.pxlStayBribes ?? 0,
    pxlChecks: raw.pxlChecks ?? 0,
    petPosts: raw.petPosts ?? 0,
    petMediaCount: raw.petMediaCount ?? 0,
    petReactionsReceived: raw.petReactionsReceived ?? 0,
    petPostsByMonth:
      Array.isArray(raw.petPostsByMonth) && raw.petPostsByMonth.length === 12
        ? [...raw.petPostsByMonth]
        : Array<number>(12).fill(0),
    petEmojis,
    topPetPosts: Array.isArray(raw.topPetPosts) ? [...raw.topPetPosts] : [],
    petSpecies: {
      cats: raw.petSpecies?.cats ?? 0,
      dogs: raw.petSpecies?.dogs ?? 0,
      birds: raw.petSpecies?.birds ?? 0,
      other: raw.petSpecies?.other ?? 0,
    },
    petMoods: {
      sleepy: raw.petMoods?.sleepy ?? 0,
      chaotic: raw.petMoods?.chaotic ?? 0,
      chonk: raw.petMoods?.chonk ?? 0,
    },
    petHypeComments: raw.petHypeComments ?? 0,
    chatVibes: {
      wordCount: raw.chatVibes?.wordCount ?? 0,
      laughs: raw.chatVibes?.laughs ?? 0,
      allCapsHype: raw.chatVibes?.allCapsHype ?? 0,
      codeBlocks: raw.chatVibes?.codeBlocks ?? 0,
      waRants: raw.chatVibes?.waRants ?? 0,
      acHype: raw.chatVibes?.acHype ?? 0,
      caffeineTalk: raw.chatVibes?.caffeineTalk ?? 0,
      ggCount: raw.chatVibes?.ggCount ?? 0,
      questions: raw.chatVibes?.questions ?? 0,
      customEmojisSent,
    },
  };
}

// ---------------------------------------------------------------------------
// Privacy-safe in-memory message content analytics (raw text is NEVER stored)
// ---------------------------------------------------------------------------

const MAX_SENT_EMOJIS = 40;
const LAUGH_RE = /(?:^|[\s.,!?])(?:ha(?:ha)+|he(?:he)+|lmao+|lmfao+|rofl|lol+|xd+|kekw?|هههه+|ههه)(?:$|[\s.,!?])|[😂🤣💀😭]/iu;
const WA_RANT_UPPER_RE = /\b(?:WA|TLE|MLE)\b/;
const WA_RANT_RE = /\b(?:wrong answer|time limit|pretest|systest|hacked|corner case|edge case|test\s+\d+|segfault|runtime error)\b/i;
const AC_HYPE_RE = /\b(?:ac|accepted|let'?s\s*go+|ez|ezz|finally|solved it|got it|first try|clutch)\b/i;
const CAFFEINE_RE = /\b(?:coffee|espresso|latte|caffeine|monster|red\s*bull|sleep|sleepy|tired|insomnia|all[- ]?nighter|3\s*am|4\s*am|5\s*am)\b|☕|😴|قهوة|نعسان|تعبان|سهران/iu;
const GG_RE = /\b(?:gg|ggs|wp|ggwp|good game|well played)\b/i;
const CUSTOM_EMOJI_RE = /<a?:([a-zA-Z0-9_]{2,32}):\d{15,25}>/g;
const URL_RE = /https?:\/\/\S+/gi;
const MENTION_OR_EMOJI_RE = /<a?:[a-zA-Z0-9_]+:\d+>|<[@#][!&]?\d+>/g;

const PET_CAT_RE = /\b(?:cat|cats|kitty|kitten|meow|mew|purr|tabby|calico|persian|siamese|car)\b|بسة|بسس|قطة|قطط|قط|🐱|🐈|😺|😸|😻|😼|😽|🙀|😿|😾/iu;
const PET_DOG_RE = /\b(?:dog|dogs|doggo|puppy|puppies|pup|woof|bark|pupper|husky|golden|retriever|poodle)\b|كلب|جرو|🐶|🐕|🐩|🦮|🐕‍🦺/iu;
const PET_BIRD_RE = /\b(?:bird|birds|birb|parrot|cockatiel|budgie|canary|owl|duck|chicken)\b|عصفور|ببغاء|طير|🐦|🦜|🐤|🐥|🦆|🦉/iu;
const PET_OTHER_RE = /\b(?:hamster|bunny|rabbit|turtle|tortoise|fish|goldfish|gecko|lizard|frog|guinea|ferret|hedgehog|snake)\b|أرنب|ارنب|سلحفاة|سمك|هامستر|🐹|🐰|🐇|🐢|🐟|🐠|🦎|🐸|🦔/iu;

const PET_SLEEPY_RE = /\b(?:sleep|sleeping|sleepy|eepy|nap|napping|zzz|snooze|tired|bed)\b|نايم|نوم|😴|💤/iu;
const PET_CHAOTIC_RE = /\b(?:chaos|chaotic|crazy|bite|biting|zoomies|menace|evil|demon|attack|crime|goblin|scream)\b|مجنون|عض|😈|⚡/iu;
const PET_CHONK_RE = /\b(?:loaf|chonk|chonky|fat|round|fluffy|fluff|unit|potato)\b|دبدوب|سمين/iu;
const PET_HYPE_RE = /\b(?:aww+|cute+|adorable|precious|baby|fluffy|sweet|angel|good boy|good girl|best boy|best girl|majestic|gorgeous|handsome|pretty|love)\b|كيوت|يجنن|يعمري|ما\s*شاء\s*الله|بسم\s*الله|حلو|جميل|❤️|🧡|💛|💚|💙|💜|🥹|🥺|😍|🥰|🐾|✨/iu;

/** Extract aggregate chat-vibe counters from a single human message in memory. */
export function recordMessageContentVibes(details: DiscordBotAndPetsDetails, content: string | undefined) {
  if (!content) return;
  const trimmed = content.trim();
  if (!trimmed) return;
  const vibes = (details.chatVibes ??= createEmptyChatVibes());

  // Custom server emotes sent inside the message
  CUSTOM_EMOJI_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CUSTOM_EMOJI_RE.exec(trimmed)) !== null) {
    const key = `:${m[1]}:`;
    safeInc(vibes.customEmojisSent, key, 1, MAX_SENT_EMOJIS);
  }

  // Strip URLs & mentions/custom emoji tags before counting words & caps
  const cleaned = trimmed.replace(URL_RE, " ").replace(MENTION_OR_EMOJI_RE, " ").trim();
  const words = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
  vibes.wordCount += words.length;

  if (trimmed.includes("```")) vibes.codeBlocks += 1;
  if (LAUGH_RE.test(trimmed)) vibes.laughs += 1;
  if (WA_RANT_UPPER_RE.test(cleaned) || WA_RANT_RE.test(cleaned)) vibes.waRants += 1;
  if (AC_HYPE_RE.test(cleaned)) vibes.acHype += 1;
  if (CAFFEINE_RE.test(cleaned)) vibes.caffeineTalk += 1;
  if (GG_RE.test(cleaned)) vibes.ggCount += 1;
  if (trimmed.endsWith("?") || trimmed.endsWith("؟")) vibes.questions += 1;

  // ALL-CAPS hype detector: >= 6 Latin letters, none lowercase, Latin-dominant, not a code block
  if (!trimmed.includes("```")) {
    const nonSpace = cleaned.replace(/\s+/g, "");
    const letters = cleaned.replace(/[^A-Za-z]/g, "");
    if (letters.length >= 6 && letters.length * 2 >= nonSpace.length && letters === letters.toUpperCase()) {
      vibes.allCapsHype += 1;
    }
  }
}

/** Extract #pets species, mood, and hype-comment counters from a #pets channel message. */
export function recordPetMessageContent(
  details: DiscordBotAndPetsDetails,
  content: string | undefined,
  reactions: { emoji: string; count: number }[],
  hasMedia: boolean,
) {
  const species = (details.petSpecies ??= { cats: 0, dogs: 0, birds: 0, other: 0 });
  const moods = (details.petMoods ??= { sleepy: 0, chaotic: 0, chonk: 0 });
  const text = content?.trim() ?? "";

  if (hasMedia) {
    const rxEmojis = reactions.map((r) => r.emoji).join(" ");
    const combined = `${text} ${rxEmojis}`;
    if (PET_CAT_RE.test(combined)) species.cats += 1;
    if (PET_DOG_RE.test(combined)) species.dogs += 1;
    if (PET_BIRD_RE.test(combined)) species.birds += 1;
    if (PET_OTHER_RE.test(combined)) species.other += 1;

    if (text) {
      if (PET_SLEEPY_RE.test(text)) moods.sleepy += 1;
      if (PET_CHAOTIC_RE.test(text)) moods.chaotic += 1;
      if (PET_CHONK_RE.test(text)) moods.chonk += 1;
    }
  } else if (text && PET_HYPE_RE.test(text)) {
    details.petHypeComments = (details.petHypeComments ?? 0) + 1;
  }
}

export function pushTopPetPost(list: PetPostHighlight[], post: PetPostHighlight, limit = 3): PetPostHighlight[] {
  const next = list.filter((p) => p.messageId !== post.messageId);
  next.push(post);
  next.sort((a, b) => b.reactions - a.reactions || b.attachmentCount - a.attachmentCount || a.at.localeCompare(b.at));
  return next.slice(0, limit);
}

/** Record one parsed TLE command into a member's details accumulator. */
export function recordTleCommand(
  details: DiscordBotAndPetsDetails,
  authorId: string,
  parsed: ParsedTleCommand,
  mentionNames?: Map<string, string>,
) {
  safeInc(details.commands, parsed.name);
  details.categories[parsed.category] = (details.categories[parsed.category] ?? 0) + 1;

  if (parsed.gitgudDelta !== null) {
    details.gitgudDeltaSum += parsed.gitgudDelta;
    details.gitgudDeltaCount += 1;
  }
  if (parsed.stalkTarget) {
    if (parsed.stalkTarget === "__self__" || parsed.stalkTarget === `user:${authorId}`) {
      details.selfStalks += 1;
    } else {
      let target = parsed.stalkTarget;
      if (target.startsWith("user:") && mentionNames) {
        const resolved = mentionNames.get(target.slice(5));
        if (resolved && isSafeKey(resolved)) target = resolved.slice(0, 40);
      }
      safeInc(details.stalkTargets, target, 1, MAX_STALK_TARGETS);
    }
  }
  if (parsed.name === "farewell") details.farewellSigned = true;
  else if (parsed.name === "gift") details.pxlGifts += 1;
  else if (parsed.name === "stay") details.pxlStayBribes += 1;
  else if (parsed.name === "whereispxl" || parsed.name === "pxl" || parsed.name === "card") details.pxlChecks += 1;
}

/** Record one #pets post with image/video attachments into a member's details accumulator. */
export function recordPetPost(
  details: DiscordBotAndPetsDetails,
  post: {
    messageId: string;
    channelId: string;
    authorId: string;
    authorName: string;
    at: string;
    month: number; // 0..11 Amman
    mediaCount: number;
    reactions: { emoji: string; count: number }[];
    url: string;
  },
) {
  let totalRx = 0;
  let topEmoji: string | null = null;
  let topCount = 0;
  for (const r of post.reactions) {
    if (r.count <= 0) continue;
    totalRx += r.count;
    safeInc(details.petEmojis, r.emoji, r.count);
    if (r.count > topCount) {
      topCount = r.count;
      topEmoji = r.emoji;
    }
  }
  details.petPosts += 1;
  details.petMediaCount += post.mediaCount;
  details.petReactionsReceived += totalRx;
  if (post.month >= 0 && post.month < 12) details.petPostsByMonth[post.month] += 1;
  details.topPetPosts = pushTopPetPost(
    details.topPetPosts,
    {
      messageId: post.messageId,
      channelId: post.channelId,
      authorId: post.authorId,
      authorName: post.authorName,
      reactions: totalRx,
      topEmoji,
      at: post.at,
      attachmentCount: post.mediaCount,
      url: post.url,
    },
    3,
  );
}

export function leaderboardChecksCount(d: DiscordBotAndPetsDetails): number {
  let n = 0;
  for (const cmd of LEADERBOARD_CHECK_CMDS) {
    if (Object.hasOwn(d.commands, cmd)) n += d.commands[cmd] ?? 0;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Global Club Bot + Pets aggregation
// ---------------------------------------------------------------------------

const SPECIES_META: Record<PetSpeciesKey, { label: string; icon: string; badge: string }> = {
  cats: { label: "Cats", icon: "🐱", badge: "Certified Cat Ambassador" },
  dogs: { label: "Dogs", icon: "🐶", badge: "Good Boy Enthusiast" },
  birds: { label: "Birds", icon: "🦜", badge: "Birb Whisperer" },
  other: { label: "Smol & Exotic", icon: "🐹", badge: "Rare Companion Keeper" },
};

export function buildClubBotAndPetsSummary(
  rows: {
    discordId: string;
    username: string;
    handle: string | null;
    isHidden?: boolean;
    details: DiscordBotAndPetsDetails | null;
  }[],
): ClubBotAndPetsSummary {
  const cmdCounts: Record<string, number> = {};
  const stalkedCounts: Record<string, number> = {};
  const petEmojis: Record<string, number> = {};
  const sentEmojis: Record<string, number> = {};
  const petPostsByMonth = Array<number>(12).fill(0);
  const speciesCensus: Record<PetSpeciesKey, number> = { cats: 0, dogs: 0, birds: 0, other: 0 };
  const petMoods: Record<PetMoodKey, number> = { sleepy: 0, chaotic: 0, chonk: 0 };
  let topPetPosts: PetPostHighlight[] = [];
  let totalCommands = 0;
  let farewellTotal = 0;
  let petPosts = 0;
  let petMedia = 0;
  let petReactions = 0;
  let totalHypeComments = 0;
  let totalWords = 0;
  let totalLaughs = 0;
  let totalAllCaps = 0;
  let totalCodeBlocks = 0;
  let totalWaRants = 0;
  let totalAcHype = 0;
  let totalCaffeineTalk = 0;
  let totalGgs = 0;
  let totalQuestions = 0;
  let clubDeltaSum = 0;
  let clubDeltaCount = 0;
  const commanderRows: { name: string; handle: string | null; count: number }[] = [];
  let biggestEgoLifter: TleEraHighlights["biggestEgoLifter"] = null;
  let topRetreater: TleEraHighlights["topRetreater"] = null;
  let topSelfStalker: TleEraHighlights["topSelfStalker"] = null;

  const publicNameById = new Map<string, string>();
  const hiddenDiscordIds = new Set<string>();
  const hiddenNamesLower = new Set<string>();
  for (const r of rows) {
    if (r.isHidden) {
      hiddenDiscordIds.add(r.discordId);
      if (r.username) hiddenNamesLower.add(r.username.toLowerCase());
      if (r.handle) hiddenNamesLower.add(r.handle.toLowerCase());
    } else {
      publicNameById.set(r.discordId, r.handle || r.username);
    }
  }

  for (const r of rows) {
    const d = r.details;
    if (!d) continue;
    let userCmdTotal = 0;
    for (const [cmd, cnt] of safeEntries(d.commands)) {
      safeInc(cmdCounts, cmd, cnt);
      totalCommands += cnt;
      userCmdTotal += cnt;
    }
    clubDeltaSum += d.gitgudDeltaSum ?? 0;
    clubDeltaCount += d.gitgudDeltaCount ?? 0;
    if (!r.isHidden) {
      const displayName = r.handle || r.username;
      if (userCmdTotal > 0) {
        commanderRows.push({ name: displayName, handle: r.handle, count: userCmdTotal });
      }
      if ((d.gitgudDeltaCount ?? 0) >= 3) {
        const avg = Math.round((d.gitgudDeltaSum ?? 0) / d.gitgudDeltaCount);
        if (!biggestEgoLifter || avg > biggestEgoLifter.avgDelta) {
          biggestEgoLifter = { name: displayName, handle: r.handle, avgDelta: avg, count: d.gitgudDeltaCount };
        }
      }
      const userNoguds = d.commands?.nogud ?? 0;
      const userGotguds = d.commands?.gotgud ?? 0;
      if (userNoguds >= 2 && (!topRetreater || userNoguds > topRetreater.noguds)) {
        topRetreater = { name: displayName, handle: r.handle, noguds: userNoguds, gotguds: userGotguds };
      }
      if ((d.selfStalks ?? 0) >= 2 && (!topSelfStalker || d.selfStalks > topSelfStalker.count)) {
        topSelfStalker = { name: displayName, handle: r.handle, count: d.selfStalks };
      }
    }
    farewellTotal += d.categories?.farewell ?? 0;
    for (const [target, cnt] of safeEntries(d.stalkTargets)) {
      if (target.startsWith("user:") && hiddenDiscordIds.has(target.slice(5))) continue;
      if (hiddenNamesLower.has(target.toLowerCase())) continue;
      safeInc(stalkedCounts, target, cnt);
    }
    petPosts += d.petPosts ?? 0;
    petMedia += d.petMediaCount ?? 0;
    petReactions += d.petReactionsReceived ?? 0;
    totalHypeComments += d.petHypeComments ?? 0;
    speciesCensus.cats += d.petSpecies?.cats ?? 0;
    speciesCensus.dogs += d.petSpecies?.dogs ?? 0;
    speciesCensus.birds += d.petSpecies?.birds ?? 0;
    speciesCensus.other += d.petSpecies?.other ?? 0;
    petMoods.sleepy += d.petMoods?.sleepy ?? 0;
    petMoods.chaotic += d.petMoods?.chaotic ?? 0;
    petMoods.chonk += d.petMoods?.chonk ?? 0;
    for (let m = 0; m < 12; m++) petPostsByMonth[m] += d.petPostsByMonth?.[m] ?? 0;
    for (const [e, cnt] of safeEntries(d.petEmojis)) {
      safeInc(petEmojis, e, cnt);
    }
    if (!r.isHidden) {
      for (const p of d.topPetPosts ?? []) {
        topPetPosts = pushTopPetPost(topPetPosts, p, 3);
      }
    }
    if (d.chatVibes) {
      totalWords += d.chatVibes.wordCount ?? 0;
      totalLaughs += d.chatVibes.laughs ?? 0;
      totalAllCaps += d.chatVibes.allCapsHype ?? 0;
      totalCodeBlocks += d.chatVibes.codeBlocks ?? 0;
      totalWaRants += d.chatVibes.waRants ?? 0;
      totalAcHype += d.chatVibes.acHype ?? 0;
      totalCaffeineTalk += d.chatVibes.caffeineTalk ?? 0;
      totalGgs += d.chatVibes.ggCount ?? 0;
      totalQuestions += d.chatVibes.questions ?? 0;
      for (const [e, cnt] of safeEntries(d.chatVibes.customEmojisSent)) {
        safeInc(sentEmojis, e, cnt);
      }
    }
  }

  const topCommands = safeEntries(cmdCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([cmd, count]) => ({ cmd: `;${cmd}`, category: tleCommandCategory(cmd), count }));

  const gitguds = cmdCounts.gitgud ?? 0;
  const gotguds = cmdCounts.gotgud ?? 0;
  const noguds = cmdCounts.nogud ?? 0;
  const finished = gotguds + noguds;
  const followThroughPct = finished > 0 ? Math.round((gotguds / finished) * 100) : null;

  const topStalked = safeEntries(stalkedCounts).sort((a, b) => b[1] - a[1])[0];
  const mostStalked = topStalked
    ? {
        target: topStalked[0].startsWith("user:")
          ? publicNameById.get(topStalked[0].slice(5)) ?? "a server member"
          : topStalked[0],
        count: topStalked[1],
      }
    : null;

  let peakMonth: number | null = null;
  for (let m = 0; m < 12; m++) {
    if (petPostsByMonth[m] > 0 && (peakMonth === null || petPostsByMonth[m] > petPostsByMonth[peakMonth])) {
      peakMonth = m;
    }
  }

  const topCommanders = commanderRows.sort((a, b) => b.count - a.count).slice(0, 3);
  const avgClubGitgudDelta = clubDeltaCount > 0 ? Math.round(clubDeltaSum / clubDeltaCount) : null;

  return {
    totalCommands,
    topCommands,
    gitgudEconomy: { gitguds, gotguds, noguds, followThroughPct },
    farewellLore: {
      total: farewellTotal,
      farewells: cmdCounts.farewell ?? 0,
      gifts: cmdCounts.gift ?? 0,
      stayBribes: cmdCounts.stay ?? 0,
      whereispxl: cmdCounts.whereispxl ?? 0,
    },
    mostStalked,
    tleHighlights: {
      topCommanders,
      biggestEgoLifter,
      topRetreater,
      topSelfStalker,
      avgClubGitgudDelta,
    },
    pets: {
      totalPosts: petPosts,
      totalMedia: petMedia,
      totalReactions: petReactions,
      peakMonth,
      topEmojis: safeEntries(petEmojis)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([emoji, count]) => ({ emoji, count })),
      topPosts: topPetPosts,
      speciesCensus,
      moods: petMoods,
      totalHypeComments,
    },
    chatCulture: {
      totalWords,
      novelsEquivalent: Math.round((totalWords / 50_000) * 10) / 10,
      totalLaughs,
      totalAllCaps,
      totalCodeBlocks,
      totalWaRants,
      totalAcHype,
      totalCaffeineTalk,
      totalGgs,
      totalQuestions,
      topSentEmojis: safeEntries(sentEmojis)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([emoji, count]) => ({ emoji, count })),
    },
    serverCommandCounts: cmdCounts,
  };
}

// ---------------------------------------------------------------------------
// Personal Bot + Pets insights & witty PXL quotes
// ---------------------------------------------------------------------------

function pickChatStyleBadge(v: ChatVibeCounters, avgWords: number): PersonalChatVibes["styleBadge"] {
  if (v.codeBlocks >= 8) {
    return { icon: "💻", title: "CODE DROPPER", detail: `${v.codeBlocks} code blocks pasted right into chat` };
  }
  if (v.allCapsHype >= 15) {
    return { icon: "📣", title: "CAPS LOCK HYPE MACHINE", detail: `${v.allCapsHype} ALL-CAPS moments — volume permanently at 11` };
  }
  if (v.laughs >= 40) {
    return { icon: "😂", title: "CHIEF LAUGH OFFICER", detail: `Kept the server smiling ${v.laughs} times` };
  }
  if (v.waRants >= 8 && v.waRants > v.acHype) {
    return { icon: "🔥", title: "TEST-2 PHILOSOPHER", detail: `${v.waRants} WA/TLE vents — we feel your pain` };
  }
  if (v.acHype >= 8) {
    return { icon: "🚀", title: "PURE AC ENERGY", detail: `${v.acHype} victory shouts in chat` };
  }
  if (avgWords >= 16) {
    return { icon: "📜", title: "ESSAY WRITER", detail: `Averaging ${avgWords} words/msg — thorough & lore-rich` };
  }
  if (avgWords > 0 && avgWords <= 4) {
    return { icon: "🎯", title: "O(1) SNIPER", detail: `Averaging ${avgWords} words/msg — maximum signal, zero fluff` };
  }
  if (v.questions >= 20) {
    return { icon: "❓", title: "CURIOUS MIND", detail: `Asked ${v.questions} questions across the server` };
  }
  return { icon: "💬", title: "SERVER REGULAR", detail: `${v.wordCount.toLocaleString()} words typed across PSUT ACM` };
}

export function buildPersonalBotAndPetsInsights(
  details: DiscordBotAndPetsDetails | null,
  clubBot: ClubBotAndPetsSummary | null,
  resolveDiscordName?: (discordId: string) => string | null,
  messageCount = 0,
): PersonalBotAndPetsInsights | null {
  if (!details) return null;
  const cmdEntries = safeEntries(details.commands);
  const totalUserCmds = cmdEntries.reduce((a, [, b]) => a + b, 0);
  const hypeComments = details.petHypeComments ?? 0;
  const hasVibes = Boolean(details.chatVibes && details.chatVibes.wordCount > 0);
  if (totalUserCmds === 0 && details.petPosts === 0 && hypeComments === 0 && !hasVibes) return null;

  const topCommands = cmdEntries
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({ cmd: `;${name}`, category: tleCommandCategory(name), count }));

  // Signature command: highest lift vs server average (requires >= 3 uses).
  let signatureCommand: PersonalBotAndPetsInsights["signatureCommand"] = null;
  if (totalUserCmds >= 5 && clubBot && clubBot.totalCommands > 0) {
    for (const [name, count] of cmdEntries) {
      if (count < 3) continue;
      const serverCnt =
        Object.hasOwn(clubBot.serverCommandCounts, name) ? clubBot.serverCommandCounts[name] : count;
      const lift = Math.round(((count / totalUserCmds) / (serverCnt / clubBot.totalCommands)) * 10) / 10;
      if (lift >= 1.5 && (!signatureCommand || lift > signatureCommand.lift)) {
        signatureCommand = { cmd: `;${name}`, count, lift };
      }
    }
  }

  const gotgudCount = details.commands.gotgud ?? 0;
  const nogudCount = details.commands.nogud ?? 0;
  const finished = gotgudCount + nogudCount;
  const followThroughPct = finished > 0 ? Math.round((gotgudCount / finished) * 100) : null;
  const avgGitgudDelta =
    details.gitgudDeltaCount > 0 ? Math.round(details.gitgudDeltaSum / details.gitgudDeltaCount) : null;
  const leaderboardChecks = leaderboardChecksCount(details);
  const oracleCount = (details.commands.ask ?? 0) + (details.commands.no ?? 0);
  const prizeHunterCount = details.commands.where ?? 0;

  const topTarget = safeEntries(details.stalkTargets).sort((a, b) => b[1] - a[1])[0];
  let topStalked: PersonalBotAndPetsInsights["topStalked"] = null;
  if (details.selfStalks > 0 && (!topTarget || details.selfStalks >= topTarget[1])) {
    topStalked = { target: "yourself", count: details.selfStalks, isSelf: true };
  } else if (topTarget) {
    const rawTarget = topTarget[0];
    const displayTarget = rawTarget.startsWith("user:")
      ? resolveDiscordName?.(rawTarget.slice(5)) ?? "a teammate"
      : rawTarget;
    topStalked = { target: displayTarget, count: topTarget[1], isSelf: false };
  }

  const topPetEmoji = safeEntries(details.petEmojis).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const speciesCounts: Record<PetSpeciesKey, number> = {
    cats: details.petSpecies?.cats ?? 0,
    dogs: details.petSpecies?.dogs ?? 0,
    birds: details.petSpecies?.birds ?? 0,
    other: details.petSpecies?.other ?? 0,
  };
  const topSpeciesEntry = (Object.entries(speciesCounts) as [PetSpeciesKey, number][])
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])[0];
  const topSpecies = topSpeciesEntry
    ? {
        key: topSpeciesEntry[0],
        label: SPECIES_META[topSpeciesEntry[0]].badge,
        icon: SPECIES_META[topSpeciesEntry[0]].icon,
        count: topSpeciesEntry[1],
      }
    : null;
  const moods: Record<PetMoodKey, number> = {
    sleepy: details.petMoods?.sleepy ?? 0,
    chaotic: details.petMoods?.chaotic ?? 0,
    chonk: details.petMoods?.chonk ?? 0,
  };

  let chatVibes: PersonalChatVibes | null = null;
  if (details.chatVibes && details.chatVibes.wordCount > 0) {
    const v = details.chatVibes;
    const avgWordsPerMsg = messageCount > 0 ? Math.max(1, Math.round(v.wordCount / messageCount)) : 0;
    const topSent = safeEntries(v.customEmojisSent).sort((a, b) => b[1] - a[1])[0];
    chatVibes = {
      wordCount: v.wordCount,
      novelPct: Math.max(1, Math.round((v.wordCount / 50_000) * 100)),
      avgWordsPerMsg,
      styleBadge: pickChatStyleBadge(v, avgWordsPerMsg),
      laughs: v.laughs,
      allCapsHype: v.allCapsHype,
      codeBlocks: v.codeBlocks,
      waRants: v.waRants,
      acHype: v.acHype,
      caffeineTalk: v.caffeineTalk,
      ggCount: v.ggCount,
      questions: v.questions,
      topSentEmoji: topSent ? { emoji: topSent[0], count: topSent[1] } : null,
    };
  }

  const pxlBotQuote = pickPxlBotQuote({
    prizeHunterCount,
    oracleCount,
    farewellTotal: details.categories.farewell,
    stayBribes: details.pxlStayBribes,
    nogudCount,
    gotgudCount,
    leaderboardChecks,
    topStalked,
    avgGitgudDelta,
  });

  const pxlPetsQuote =
    details.petPosts >= 5
      ? `${topSpecies ? `${topSpecies.icon} ${topSpecies.label}! ` : "Certified Petfluencer! "}${details.petPosts} pet drops and ${details.petReactionsReceived} awws — my CRT screen is literally melting.`
      : details.petPosts > 0
        ? `Thank you for paying your ${details.petPosts}× pet tax (${details.petReactionsReceived} awws${hypeComments > 0 ? ` + ${hypeComments} hype comments` : ""}). Best debug rubber duck on campus.`
        : hypeComments >= 3
          ? `Zero pet drops, ${hypeComments}× pure #pets hype! Every pet parent in PSUT owes you a thank-you meow.`
          : "Zero pet photos dropped this year — PXL is sending the Pet Tax Collector next semester.";

  return {
    signatureCommand,
    topCommands,
    gotgudCount,
    nogudCount,
    followThroughPct,
    avgGitgudDelta,
    leaderboardChecks,
    oracleCount,
    prizeHunterCount,
    topStalked,
    farewell: {
      total: details.categories.farewell,
      signed: details.farewellSigned,
      gifts: details.pxlGifts,
      stayBribes: details.pxlStayBribes,
      checks: details.pxlChecks,
    },
    pets: {
      posts: details.petPosts,
      media: details.petMediaCount,
      reactions: details.petReactionsReceived,
      topEmoji: topPetEmoji,
      topPost: details.topPetPosts[0] ?? null,
      hypeComments,
      topSpecies,
      speciesCounts,
      moods,
    },
    chatVibes,
    pxlBotQuote,
    pxlPetsQuote,
  };
}

function pickPxlBotQuote(ctx: {
  prizeHunterCount: number;
  oracleCount: number;
  farewellTotal: number;
  stayBribes: number;
  nogudCount: number;
  gotgudCount: number;
  leaderboardChecks: number;
  topStalked: { target: string; count: number; isSelf: boolean } | null;
  avgGitgudDelta: number | null;
}): string {
  if (ctx.prizeHunterCount >= 4) {
    return `You asked ;where ${ctx.prizeHunterCount} times. Legend says the prizes are still compiling on test 47.`;
  }
  if (ctx.stayBribes >= 2) {
    return `You tried to bribe PXL to ;stay ${ctx.stayBribes}× during Christmas Farewell. Honestly? It almost worked.`;
  }
  if (ctx.farewellTotal >= 4) {
    return `You showed up ${ctx.farewellTotal}× during PXL's Christmas Farewell. Core PSUT lore unlocked.`;
  }
  if (ctx.oracleCount >= 5) {
    return `${ctx.oracleCount} calls to ;ask and ;no. At this point the Magic 8-Ball should be listed as your ICPC teammate.`;
  }
  if (ctx.topStalked?.isSelf && ctx.topStalked.count >= 2) {
    return `Self-stalked ${ctx.topStalked.count}× with ;stalk. Admiring your own AC log is valid self-care.`;
  }
  if (ctx.nogudCount >= 4 && ctx.nogudCount > ctx.gotgudCount) {
    return `${ctx.nogudCount}× ;nogud vs ${ctx.gotgudCount}× ;gotgud. Tactical retreats are still an O(1) strategy.`;
  }
  if (ctx.avgGitgudDelta !== null && ctx.avgGitgudDelta >= 200) {
    return `Average ;gitgud delta: +${ctx.avgGitgudDelta}. Certified ego lifter — PXL respects the audacity.`;
  }
  if (ctx.leaderboardChecks >= 10) {
    return `Refreshed ;dgg / ;wgg / ;mgg ${ctx.leaderboardChecks} times. Watching the scoreboard like it's crypto.`;
  }
  return "From old TLE bot semicolon muscle memory to PXL Arena — your keyboard never cooled down.";
}
