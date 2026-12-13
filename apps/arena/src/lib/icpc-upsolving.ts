// Pure Post-Contest Practice / Upsolving policy helpers (stored per-contest in `kv`).

export type IcpcUpsolvingPolicy = {
  /** Keep contest problems open for post-contest submissions after the contest ends. */
  enabled: boolean;
  /** Optional validated Codeforces / Polygon Gym URL for external upsolving. */
  codeforcesUrl: string | null;
  /** Optional short note shown to contestants in the upsolving banner (e.g. editorial link). */
  note: string | null;
};

export const DEFAULT_UPSOLVING_POLICY: IcpcUpsolvingPolicy = {
  enabled: false,
  codeforcesUrl: null,
  note: null,
};

const ALLOWED_CF_HOSTS = new Set([
  "codeforces.com",
  "www.codeforces.com",
  "polygon.codeforces.com",
  "mirror.codeforces.com",
  "m1.codeforces.com",
  "m2.codeforces.com",
  "m3.codeforces.com",
]);

export function upsolvingPolicyKvKey(contestId: string): string {
  return `icpc:upsolving:${contestId}`;
}

/** Validate and normalize an optional Codeforces/Polygon URL (HTTPS only, allowlisted hosts). */
export function sanitizeCodeforcesUrl(
  raw: string | null | undefined,
): { ok: true; url: string | null } | { ok: false; error: string } {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return { ok: true, url: null };
  if (trimmed.length > 300) {
    return { ok: false, error: "Codeforces URL is too long (max 300 characters)." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid Codeforces URL format." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Codeforces URL must use https://." };
  }
  if (parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: "Codeforces URL must not include credentials or custom ports." };
  }
  if (!ALLOWED_CF_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      error: "URL must point to codeforces.com or polygon.codeforces.com.",
    };
  }
  return { ok: true, url: parsed.toString() };
}

export function validateUpsolvingPolicy(
  input: unknown,
): { ok: true; policy: IcpcUpsolvingPolicy } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Invalid upsolving policy." };
  }
  const obj = input as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);
  const urlRes = sanitizeCodeforcesUrl(typeof obj.codeforcesUrl === "string" ? obj.codeforcesUrl : null);
  if (!urlRes.ok) return urlRes;

  const rawNote = typeof obj.note === "string" ? obj.note.trim().slice(0, 300) : "";
  return {
    ok: true,
    policy: {
      enabled,
      codeforcesUrl: urlRes.url,
      note: rawNote || null,
    },
  };
}

export function parseUpsolvingPolicy(raw: string | null | undefined): IcpcUpsolvingPolicy {
  if (!raw) return DEFAULT_UPSOLVING_POLICY;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const res = validateUpsolvingPolicy(parsed);
    return res.ok ? res.policy : DEFAULT_UPSOLVING_POLICY;
  } catch {
    return DEFAULT_UPSOLVING_POLICY;
  }
}

/** True when a contest has ended/archived AND the admin has enabled post-contest upsolving. */
export function isUpsolvingActive(contestStatus: string, policy: IcpcUpsolvingPolicy): boolean {
  return (contestStatus === "ended" || contestStatus === "archived") && policy.enabled;
}
