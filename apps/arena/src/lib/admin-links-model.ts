// Pure data model, validation, defaults, and helpers for /admin external dashboard & tool links.
// Kept free of server-only imports so both Server Components, client forms, and unit tests can share it.

export const ADMIN_LINK_CATEGORIES = [
  { id: "analytics", label: "ANALYTICS", icon: "📈", hint: "PostHog dashboards and product metrics" },
  { id: "apps", label: "PXL APPS", icon: "▣", hint: "Other chapter sites and admin panels" },
  { id: "infra", label: "INFRA & OPS", icon: "⚙", hint: "Hosting, DNS, deploys, email and bots" },
  { id: "community", label: "COMMUNITY", icon: "★", hint: "Codeforces, Discord and chapter spaces" },
  { id: "other", label: "OTHER", icon: "↗", hint: "Handy docs, drives and bookmarks" },
] as const;

export type AdminLinkCategory = (typeof ADMIN_LINK_CATEGORIES)[number]["id"];
export type AdminLinkAudience = "staff" | "admin";

export type AdminLink = {
  id: string;
  label: string;
  url: string;
  description: string;
  category: AdminLinkCategory;
  icon: string;
  pinned: boolean;
  audience: AdminLinkAudience;
};

export const ADMIN_LINK_LIMITS = {
  maxCount: 60,
  labelMax: 60,
  descriptionMax: 140,
  urlMax: 500,
  iconMax: 8,
} as const;

const CATEGORY_SET = new Set<string>(ADMIN_LINK_CATEGORIES.map((c) => c.id));

export function isAdminLinkCategory(value: string): value is AdminLinkCategory {
  return CATEGORY_SET.has(value);
}

export function isAdminLinkAudience(value: string): value is AdminLinkAudience {
  return value === "staff" || value === "admin";
}

/**
 * Only allow safe external http(s) URLs or internal `/...` paths.
 * Rejects javascript:, data:, protocol-relative //evil.com, and malformed URLs.
 */
export function sanitizeAdminLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > ADMIN_LINK_LIMITS.urlMax) return null;
  if (trimmed.startsWith("/")) {
    if (/^\/[\/\\]/.test(trimmed) || /[\r\n]/.test(trimmed)) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Friendly display host for a link card (e.g. "eu.posthog.com" or "/admin"). */
export function adminLinkHost(url: string): string {
  if (url.startsWith("/")) return url;
  try {
    const parsed = new URL(url);
    return parsed.host + (parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "");
  } catch {
    return url;
  }
}

export function isExternalAdminLink(url: string): boolean {
  return !url.startsWith("/");
}

/** Starter links shown before an admin customizes the list in /admin. */
export const DEFAULT_ADMIN_LINKS: readonly AdminLink[] = [
  {
    id: "posthog-eu",
    label: "PostHog EU",
    url: "https://eu.posthog.com/",
    description: "Product analytics, funnels, events and dashboards for Arena & IDE.",
    category: "analytics",
    icon: "🦔",
    pinned: true,
    audience: "staff",
  },
  {
    id: "reviews-admin",
    label: "Reviews Admin",
    url: "https://reviews.psutacm.com/admin",
    description: "Lecture reviews dashboard, trainer invites and comment moderation.",
    category: "apps",
    icon: "📝",
    pinned: true,
    audience: "staff",
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    url: "https://dash.cloudflare.com/",
    description: "DNS records, SSL, caching and traffic analytics for psutacm.com.",
    category: "infra",
    icon: "☁",
    pinned: true,
    audience: "admin",
  },
  {
    id: "arena-dev",
    label: "Arena Dev",
    url: "https://dev-arena.psutacm.com/",
    description: "Staging copy of Arena deployed automatically on every merge to main.",
    category: "apps",
    icon: "🧪",
    pinned: true,
    audience: "staff",
  },
  {
    id: "pxl-ide",
    label: "PXL IDE",
    url: "https://ide.psutacm.com/",
    description: "Standalone online C++, Java and Python compiler.",
    category: "apps",
    icon: "💻",
    pinned: false,
    audience: "staff",
  },
  {
    id: "psutacm-site",
    label: "psutacm.com",
    url: "https://psutacm.com/",
    description: "Public PSUT ACM Student Chapter website.",
    category: "apps",
    icon: "🌐",
    pinned: false,
    audience: "staff",
  },
  {
    id: "codeforces",
    label: "Codeforces",
    url: "https://codeforces.com/",
    description: "Contests, problemset and PSUT ACM handles.",
    category: "community",
    icon: "⚔",
    pinned: false,
    audience: "staff",
  },
  {
    id: "discord-dev",
    label: "Discord Dev Portal",
    url: "https://discord.com/developers/applications",
    description: "PXL Bot application settings, OAuth redirects and tokens.",
    category: "infra",
    icon: "◆",
    pinned: false,
    audience: "admin",
  },
  {
    id: "resend",
    label: "Resend",
    url: "https://resend.com/emails",
    description: "Outbound Arena notification email delivery logs and domain status.",
    category: "infra",
    icon: "✉",
    pinned: false,
    audience: "admin",
  },
];

function sanitizeId(raw: unknown, fallbackIndex: number): string {
  const s = typeof raw === "string" ? raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 48) : "";
  return s || `link-${fallbackIndex + 1}`;
}

export function normalizeAdminLinks(input: unknown): AdminLink[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: AdminLink[] = [];

  for (let i = 0; i < input.length && out.length < ADMIN_LINK_LIMITS.maxCount; i++) {
    const item = input[i];
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === "string" ? rec.label.trim().slice(0, ADMIN_LINK_LIMITS.labelMax) : "";
    const url = typeof rec.url === "string" ? sanitizeAdminLinkUrl(rec.url) : null;
    if (!label || !url) continue;

    let id = sanitizeId(rec.id, i);
    while (seen.has(id)) id = `${id}-${out.length + 1}`;
    seen.add(id);

    const description =
      typeof rec.description === "string" ? rec.description.trim().slice(0, ADMIN_LINK_LIMITS.descriptionMax) : "";
    const category = typeof rec.category === "string" && isAdminLinkCategory(rec.category) ? rec.category : "other";
    const icon =
      typeof rec.icon === "string" && rec.icon.trim()
        ? rec.icon.trim().slice(0, ADMIN_LINK_LIMITS.iconMax)
        : (ADMIN_LINK_CATEGORIES.find((c) => c.id === category)?.icon ?? "↗");
    const pinned = Boolean(rec.pinned);
    const audience = typeof rec.audience === "string" && isAdminLinkAudience(rec.audience) ? rec.audience : "staff";

    out.push({ id, label, url, description, category, icon, pinned, audience });
  }
  return out;
}

/** Parse raw KV JSON; returns DEFAULT_ADMIN_LINKS when unset or invalid. */
export function parseAdminLinks(raw: string | null): AdminLink[] {
  if (!raw) return [...DEFAULT_ADMIN_LINKS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_ADMIN_LINKS];
    return normalizeAdminLinks(parsed);
  } catch {
    return [...DEFAULT_ADMIN_LINKS];
  }
}

export function filterAdminLinksForViewer(links: readonly AdminLink[], isSuper: boolean): AdminLink[] {
  if (isSuper) return [...links];
  return links.filter((l) => l.audience !== "admin");
}

export function moveAdminLink(links: readonly AdminLink[], id: string, direction: "up" | "down"): AdminLink[] {
  const idx = links.findIndex((l) => l.id === id);
  if (idx === -1) return [...links];
  const category = links[idx].category;
  const step = direction === "up" ? -1 : 1;
  let target = idx + step;
  while (target >= 0 && target < links.length && links[target].category !== category) {
    target += step;
  }
  if (target < 0 || target >= links.length) return [...links];
  const copy = [...links];
  [copy[idx], copy[target]] = [copy[target], copy[idx]];
  return copy;
}

export function makeAdminLinkId(label: string, existingIds: ReadonlySet<string>): string {
  const base = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36) || "link";
  if (!existingIds.has(base)) return base;
  let n = 2;
  while (existingIds.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
