// Pure rules, validation, slug/code helpers, and CSV builders for Arena Teams.
// No DB or server-only imports so unit tests run directly with `npm test`.

import { extractStudentIdFromEmail } from "./form-schema";

export const TEAM_MIN_SIZE = 2;
export const TEAM_MAX_SIZE = 5;
export const TEAM_DEFAULT_SIZE = 3;
export const TEAM_MAX_NAME = 60;
export const TEAM_MAX_CONTEST_LABEL = 48;
export const TEAM_MAX_CF_TEAM = 60;
export const TEAM_MAX_BIO = 300;
export const TEAM_MAX_ROOM_TITLE = 60;
export const TEAM_MAX_ACTIVE_ROOMS = 20;

export type TeamVisibility = "public" | "private";
export type TeamRole = "captain" | "member";

export type ParsedTeamInput = {
  name: string;
  contestLabel: string | null;
  cfTeamName: string | null;
  bio: string | null;
  maxSize: number;
  visibility: TeamVisibility;
};

/** Build a clean URL slug base from a team name. */
export function slugifyTeamName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
  return base || "team";
}

/** Normalize a user-entered join code (uppercase alphanumeric, 4–16 chars). */
export function normalizeJoinCode(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 16);
}

/** Validate a PXL IDE room slug used in `/r/<roomId>` and `/api/ide/launch?room=<roomId>`. */
export function normalizeIdeRoomId(raw: string | null | undefined): string {
  if (!raw) return "";
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return cleaned.length >= 3 ? cleaned : "";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when a string is a valid UUID (guards Postgres queries against 22P02 errors). */
export function isUuid(raw: string | null | undefined): raw is string {
  return typeof raw === "string" && UUID_RE.test(raw.trim());
}

/** Escape SQL LIKE/ILIKE wildcards (% and _) in user search queries. */
export function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

export function formatRatingDelta(delta: number | null): string {
  if (delta === null) return "—";
  return delta > 0 ? `+${delta}` : String(delta);
}

/** Parse and validate team creation / edit fields. */
export function parseTeamInput(raw: {
  name?: string | null;
  contestLabel?: string | null;
  cfTeamName?: string | null;
  bio?: string | null;
  maxSize?: string | number | null;
  visibility?: string | null;
}): { ok: true; data: ParsedTeamInput } | { ok: false; error: string } {
  const name = (raw.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2) return { ok: false, error: "Team name must be at least 2 characters." };
  if (name.length > TEAM_MAX_NAME) return { ok: false, error: `Team name must be ${TEAM_MAX_NAME} characters or fewer.` };

  const contestLabelRaw = (raw.contestLabel ?? "").trim().replace(/\s+/g, " ");
  if (contestLabelRaw.length > TEAM_MAX_CONTEST_LABEL) {
    return { ok: false, error: `Contest label must be ${TEAM_MAX_CONTEST_LABEL} characters or fewer.` };
  }

  const cfTeamRaw = (raw.cfTeamName ?? "").trim().replace(/\s+/g, " ");
  if (cfTeamRaw.length > TEAM_MAX_CF_TEAM) {
    return { ok: false, error: `Codeforces team name must be ${TEAM_MAX_CF_TEAM} characters or fewer.` };
  }

  const bioRaw = (raw.bio ?? "").trim();
  if (bioRaw.length > TEAM_MAX_BIO) {
    return { ok: false, error: `Bio must be ${TEAM_MAX_BIO} characters or fewer.` };
  }

  const parsedSize =
    raw.maxSize === undefined || raw.maxSize === null || raw.maxSize === ""
      ? TEAM_DEFAULT_SIZE
      : Number(raw.maxSize);
  if (!Number.isInteger(parsedSize) || parsedSize < TEAM_MIN_SIZE || parsedSize > TEAM_MAX_SIZE) {
    return { ok: false, error: `Team size must be between ${TEAM_MIN_SIZE} and ${TEAM_MAX_SIZE} members.` };
  }

  const visRaw = (raw.visibility ?? "public").trim().toLowerCase();
  if (visRaw !== "public" && visRaw !== "private") {
    return { ok: false, error: "Visibility must be public or private." };
  }

  return {
    ok: true,
    data: {
      name,
      contestLabel: contestLabelRaw || null,
      cfTeamName: cfTeamRaw || null,
      bio: bioRaw || null,
      maxSize: parsedSize,
      visibility: visRaw,
    },
  };
}

/** Parse and validate a named team IDE room title. */
export function parseIdeRoomTitle(raw: string | null | undefined): { ok: true; title: string } | { ok: false; error: string } {
  const title = (raw ?? "").trim().replace(/\s+/g, " ");
  if (title.length < 2) return { ok: false, error: "Room name must be at least 2 characters." };
  if (title.length > TEAM_MAX_ROOM_TITLE) {
    return { ok: false, error: `Room name must be ${TEAM_MAX_ROOM_TITLE} characters or fewer.` };
  }
  return { ok: true, title };
}

/** Escape a CSV cell safely, neutralizing spreadsheet formula prefixes (=, +, -, @, tab, CR). */
export function csvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  let s = String(raw);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export type TeamExportMember = {
  role: TeamRole;
  name: string;
  email: string;
  cfHandle: string | null;
  cfRating: number | null;
  batch: number | null;
  studentId?: string | null;
  discordLinked: boolean;
  isExternal?: boolean;
};

export type TeamExportRow = {
  name: string;
  slug: string;
  contestLabel: string | null;
  cfTeamName: string | null;
  visibility: TeamVisibility;
  archivedAt: Date | null;
  maxSize: number;
  createdAt: Date;
  members: TeamExportMember[];
};

/** Sort captain first, then alphabetical by name. */
export function sortTeamMembers<T extends { role: TeamRole; name: string }>(members: readonly T[]): T[] {
  return [...members].sort((a, b) => {
    if (a.role !== b.role) return a.role === "captain" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Build "Export by Team" CSV: 1 row per team with Member 1..N columns
 * (matches ICPC / PCPC / JCPC registration sheets).
 */
export function buildTeamsCsvByTeam(rows: readonly TeamExportRow[]): string {
  const maxCols = Math.max(
    TEAM_DEFAULT_SIZE,
    ...rows.map((r) => Math.max(r.maxSize, r.members.length)),
  );

  const headers = [
    "Team Name",
    "Contest / Label",
    "Status",
    "Visibility",
    "CF Team Name",
    "Members",
    "Max Size",
  ];
  for (let i = 1; i <= maxCols; i++) {
    headers.push(
      `Member ${i} Role`,
      `Member ${i} Name`,
      `Member ${i} Email`,
      `Member ${i} Student ID`,
      `Member ${i} CF Handle`,
      `Member ${i} CF Rating`,
      `Member ${i} Batch`,
    );
  }

  const lines = [headers.map(csvCell).join(",")];
  for (const team of rows) {
    const ordered = sortTeamMembers(team.members);
    const cells: (string | number | null)[] = [
      team.name,
      team.contestLabel ?? "",
      team.archivedAt ? "archived" : "active",
      team.visibility,
      team.cfTeamName ?? "",
      ordered.length,
      team.maxSize,
    ];
    for (let i = 0; i < maxCols; i++) {
      const m = ordered[i];
      if (!m) {
        cells.push("", "", "", "", "", "", "");
      } else {
        cells.push(
          m.role,
          m.name,
          m.email,
          m.studentId ?? extractStudentIdFromEmail(m.email) ?? "",
          m.cfHandle ?? "",
          m.cfRating ?? "",
          m.batch ?? "",
        );
      }
    }
    lines.push(cells.map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

/** Build "Export by Member" CSV: 1 row per member with their team context. */
export function buildTeamsCsvByMember(rows: readonly TeamExportRow[]): string {
  const headers = [
    "Team Name",
    "Contest / Label",
    "Team Status",
    "Visibility",
    "Role",
    "Full Name",
    "Email",
    "Student ID",
    "CF Handle",
    "CF Rating",
    "Batch",
    "Discord Linked",
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const team of rows) {
    const ordered = sortTeamMembers(team.members);
    for (const m of ordered) {
      lines.push(
        [
          team.name,
          team.contestLabel ?? "",
          team.archivedAt ? "archived" : "active",
          team.visibility,
          m.role,
          m.name,
          m.email,
          m.studentId ?? extractStudentIdFromEmail(m.email) ?? "",
          m.cfHandle ?? "",
          m.cfRating ?? "",
          m.batch ?? "",
          m.discordLinked ? "yes" : "no",
        ]
          .map(csvCell)
          .join(","),
      );
    }
  }
  return lines.join("\r\n") + "\r\n";
}
