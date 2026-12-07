// Pure builders and parsers for the Discord Arena Control Panel (buttons & modals).
// Kept free of `server-only` and DB imports so unit tests can exercise it directly.

export type ModalField = {
  type: 4;
  custom_id: string;
  style: 1 | 2;
  label: string;
  required?: boolean;
  min_length?: number;
  max_length?: number;
  value?: string;
  placeholder?: string;
};

export type ModalPayload = {
  custom_id: string;
  title: string;
  components: { type: 1; components: [ModalField] }[];
};

export type ModalSubmitRow = {
  type?: number;
  components?: { custom_id?: string; value?: string }[];
};

const button = (label: string, custom_id: string, style: 1 | 2 | 3 | 4 = 2, emoji?: string) => ({
  type: 2 as const,
  style,
  label,
  custom_id,
  ...(emoji ? { emoji: { name: emoji } } : {}),
});

export const actionRow = (...components: unknown[]) => ({ type: 1 as const, components });

/** The persistent 2-row Arena Control Panel embed and buttons. */
export function opsPanelMessage() {
  return {
    embeds: [
      {
        title: "🛠 PXL Arena · Ops Control Panel",
        color: 0x0085ca,
        description: [
          "Control **PXL Arena** releases, GitHub issues, and live ops directly from Discord.",
          "Restricted to linked **Admins & Developers**; high-impact actions ask for confirmation and log to `/admin → LOG`.",
          "",
          "**Releases & Infra** · Check status, roll out prod, freeze/resume scheduled deploys, or trigger a DB backup.",
          "**GitHub & Arena** · Open a GitHub issue, run a Codeforces sync, update the homepage banner, or reroll today's Daily Gud.",
        ].join("\n"),
        footer: { text: "Tip: you can also run /ops or /issue in this channel." },
      },
    ],
    components: [
      actionRow(
        button("Status", "ops:status", 2, "🩺"),
        button("Rollout Prod", "ops:deploy:ask", 3, "🚀"),
        button("Freeze / Resume", "ops:freeze:ask", 2, "⏸️"),
        button("Backup DB", "ops:backup:ask", 2, "💾"),
      ),
      actionRow(
        button("Open Issue", "ops:issue:modal", 1, "🐛"),
        button("Sync CF", "ops:sync:ask", 2, "🔄"),
        button("Banner", "ops:banner:modal", 2, "📢"),
        button("Reroll Daily", "ops:daily:ask", 4, "🎲"),
      ),
    ],
  };
}

/** Modal for opening a GitHub issue in PSUT-ACM-Student-Chapter/pxl. */
export function issueModal(): ModalPayload {
  return {
    custom_id: "ops:issue:submit",
    title: "Open GitHub Issue",
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: "kind",
            style: 1,
            label: "Type (bug or idea)",
            value: "bug",
            placeholder: "bug or idea",
            required: true,
            min_length: 3,
            max_length: 10,
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: "title",
            style: 1,
            label: "Title",
            placeholder: "Short summary of the bug or idea",
            required: true,
            min_length: 3,
            max_length: 120,
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: "body",
            style: 2,
            label: "Description",
            placeholder: "Steps to reproduce, context, or details...",
            required: true,
            min_length: 3,
            max_length: 2000,
          },
        ],
      },
    ],
  };
}

/** Modal for setting or clearing the site-wide Arena announcement banner. */
export function bannerModal(): ModalPayload {
  return {
    custom_id: "ops:banner:submit",
    title: "Arena Announcement Banner",
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: "text",
            style: 2,
            label: "Message (leave blank to clear banner)",
            placeholder: "Shown on every page of PXL Arena. Leave empty to remove the current banner.",
            required: false,
            max_length: 280,
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: "tone",
            style: 1,
            label: "Tone (info, warning, or celebrate)",
            value: "info",
            placeholder: "info, warning, or celebrate",
            required: false,
            max_length: 20,
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: "link",
            style: 1,
            label: "Optional https:// link",
            placeholder: "https://arena.psutacm.com/...",
            required: false,
            max_length: 300,
          },
        ],
      },
    ],
  };
}

/** Flatten Discord modal submit components into a `{ custom_id: value }` map. */
export function extractModalFields(rows: ModalSubmitRow[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows ?? []) {
    for (const c of r.components ?? []) {
      if (c.custom_id) out[c.custom_id] = c.value ?? "";
    }
  }
  return out;
}

export function parseIssueFields(fields: Record<string, string>): { ok: true; kind: "bug" | "idea"; title: string; body: string } | { ok: false; error: string } {
  const rawKind = (fields.kind ?? "bug").trim().toLowerCase();
  const kind = rawKind === "idea" || rawKind === "feature" ? "idea" : rawKind === "bug" ? "bug" : null;
  if (!kind) return { ok: false, error: "Type must be **bug** or **idea**." };
  const title = (fields.title ?? "").trim();
  if (title.length < 3) return { ok: false, error: "Title must be at least 3 characters." };
  const body = (fields.body ?? "").trim();
  if (body.length < 3) return { ok: false, error: "Description must be at least 3 characters." };
  return { ok: true, kind, title: title.slice(0, 120), body: body.slice(0, 2000) };
}

export type ParsedBanner =
  | { ok: true; clear: true }
  | { ok: true; clear: false; text: string; tone: "info" | "warning" | "celebrate"; link: string | null }
  | { ok: false; error: string };

export function parseBannerFields(fields: Record<string, string>): ParsedBanner {
  const text = (fields.text ?? "").trim();
  if (!text) return { ok: true, clear: true };
  if (text.length < 3 || text.length > 280) return { ok: false, error: "Message must be between 3 and 280 characters (or blank to clear)." };
  const rawTone = (fields.tone ?? "info").trim().toLowerCase() || "info";
  if (rawTone !== "info" && rawTone !== "warning" && rawTone !== "celebrate") {
    return { ok: false, error: "Tone must be **info**, **warning**, or **celebrate**." };
  }
  const rawLink = (fields.link ?? "").trim();
  if (rawLink) {
    try {
      const u = new URL(rawLink);
      if (u.protocol !== "https:") return { ok: false, error: "Link must start with `https://`." };
    } catch {
      return { ok: false, error: "Link must be a valid `https://` URL." };
    }
  }
  return { ok: true, clear: false, text, tone: rawTone, link: rawLink || null };
}

export type ChannelCheck = { ok: true; bind?: string } | { ok: false; error: string };

/**
 * Enforce that ops commands/buttons only run in one specific Discord channel.
 * `envChannelId` (DISCORD_OPS_CHANNEL_ID) takes precedence over `savedChannelId`.
 * When neither is set, only `/ops post:true` (`allowBind: true`) in the configured
 * club server (`guildId` present and matching `configuredGuildId`) can bind the channel.
 */
export function checkAllowedOpsChannel(
  channelId: string | undefined,
  envChannelId: string | undefined,
  savedChannelId: string | null,
  options: { allowBind?: boolean; guildId?: string; configuredGuildId?: string | null } = {},
): ChannelCheck {
  const locked = envChannelId?.trim() || savedChannelId || null;
  if (locked) {
    if (channelId === locked) return { ok: true };
    return { ok: false, error: `🔒 Ops controls can only be used in <#${locked}>.` };
  }
  if (options.allowBind && channelId) {
    if (!options.guildId) return { ok: false, error: "🔒 Ops panel can only be bound inside a server channel, not DMs." };
    if (options.configuredGuildId && options.guildId !== options.configuredGuildId) {
      return { ok: false, error: "🔒 Ops panel can only be bound in the configured club server." };
    }
    return { ok: true, bind: channelId };
  }
  return {
    ok: false,
    error: "⚠ Ops channel isn't set yet. Set `DISCORD_OPS_CHANNEL_ID` in Coolify, or run `/ops post:true` inside your private ops channel to lock it there.",
  };
}

const SAFE_OPS_ERRORS = /^(GitHub answered \d{3}|GITHUB_(?:OPS|ISSUES)_TOKEN is not configured|GitHub token is not configured)$/;

/** Return only known safe operational errors to Discord; hide internal DB/network details. */
export function safeOpsError(err: unknown, fallback = "Something went wrong. Try again in a minute."): string {
  const msg = err instanceof Error ? err.message.trim() : "";
  if (SAFE_OPS_ERRORS.test(msg)) return `⚠ ${msg}`;
  return fallback;
}

export { button as opsButton };
