export type Pc2IniTarget = "wti" | "server";

export type Pc2IniFields = {
  server: string;
  wtiport: string;
  wtiwsName: string;
  scoreboardAccount: string;
  scoreboardPassword: string;
  extraServerLines: string;
};

export const DEFAULT_PC2_INI_FIELDS: Pc2IniFields = {
  server: "pc2-server:50002",
  wtiport: "8080",
  wtiwsName: "/websocket",
  scoreboardAccount: "scoreboard2",
  scoreboardPassword: "",
  extraServerLines: "",
};

/** Validate an HTTPS PC² endpoint URL (allowing http://localhost in non-production). */
export function resolvePc2Url(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (
      parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && isLocal && process.env.NODE_ENV !== "production")
    ) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return cleanPath ? `${parsed.origin}${cleanPath}` : parsed.origin;
  } catch {
    return null;
  }
}

/** Sanitize a single INI value so user input cannot inject extra lines or headers. */
function cleanValue(raw: string, fallback: string): string {
  const singleLine = raw.replace(/[\r\n]+/g, "").trim();
  return singleLine || fallback;
}

/** Build a clean LF-terminated pc2v9.ini file for pc2-wti or pc2-server. */
export function buildPc2Ini(target: Pc2IniTarget, fields: Pc2IniFields): string {
  const server = cleanValue(fields.server, DEFAULT_PC2_INI_FIELDS.server);
  const wtiport = cleanValue(fields.wtiport, DEFAULT_PC2_INI_FIELDS.wtiport);
  const wtiwsName = cleanValue(fields.wtiwsName, DEFAULT_PC2_INI_FIELDS.wtiwsName);

  const lines: string[] = [
    "[client]",
    `server=${server}`,
    "",
    "[server]",
    `wtiport=${wtiport}`,
    `wtiwsName=${wtiwsName}`,
  ];

  if (target === "wti") {
    const account = cleanValue(fields.scoreboardAccount, DEFAULT_PC2_INI_FIELDS.scoreboardAccount);
    const password = fields.scoreboardPassword.replace(/[\r\n]+/g, "");
    lines.push(`wtiscoreboardaccount=${account}`);
    lines.push(`wtiscoreboardpassword=${password || "<set-WTI_SCOREBOARD_PASSWORD>"}`);
  }

  const extras = fields.extraServerLines
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("["));

  for (const extra of extras) {
    lines.push(extra);
  }

  return `${lines.join("\n")}\n`;
}

export function pc2IniFilename(target: Pc2IniTarget): string {
  return target === "wti" ? "wti.pc2v9.ini" : "server.pc2v9.ini";
}

// ---------------------------------------------------------------------------
// PC² accounts.tsv & Contest Data Package (CDP) generators
// ---------------------------------------------------------------------------

/** Strip tabs and newlines so a single TSV cell cannot break columns or inject rows. */
export function cleanTsvCell(raw: string): string {
  return raw.replace(/[\t\r\n]+/g, " ").trim();
}

/** Quote a YAML scalar safely using double quotes. */
function yamlQuote(raw: string): string {
  const cleaned = raw.replace(/[\r\n]+/g, " ").trim();
  return JSON.stringify(cleaned);
}

export type Pc2AccountRow = {
  site?: number;
  account: string;
  displayName: string;
  password: string;
  group?: string;
  permDisplay?: boolean;
  permLogin?: boolean;
};

/**
 * Build PC² native `accounts.tsv` (compatible with PC² Admin → Accounts → Load
 * and CDP `config/accounts.tsv`).
 */
export function buildPc2AccountsTsv(rows: readonly Pc2AccountRow[]): string {
  const lines = ["site\taccount\tdisplayname\tpassword\tgroup\tpermdisplay\tpermlogin"];
  for (const row of rows) {
    const site = String(row.site ?? 1);
    const account = cleanTsvCell(row.account);
    if (!account) continue;
    const displayName = cleanTsvCell(row.displayName) || account;
    const password = cleanTsvCell(row.password);
    const group = cleanTsvCell(row.group ?? "");
    const permDisplay = row.permDisplay ?? account.startsWith("team") ? "true" : "false";
    const permLogin = row.permLogin ?? true ? "true" : "false";
    lines.push([site, account, displayName, password, group, permDisplay, permLogin].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

export type Pc2RosterOptions = {
  teams: ReadonlyArray<{
    name: string;
    password: string;
    group?: string;
    affiliation?: string | null;
  }>;
  scoreboardAccount?: string;
  scoreboardPassword?: string;
  judgeCount?: number;
  judgePassword?: string;
};

/** Parse trailing numeric ID from a PC² scoreboard login like `scoreboard2` → 2. */
function parseScoreboardNumber(account: string): number {
  const match = /^scoreboard(\d+)$/i.exec(account.trim());
  const num = match ? Number.parseInt(match[1], 10) : 2;
  return Number.isFinite(num) && num >= 1 && num <= 20 ? num : 2;
}

/** Build full PC² account rows (teams + judges + scoreboard up to target Account Id). */
export function buildPc2RosterRows(opts: Pc2RosterOptions): Pc2AccountRow[] {
  const rows: Pc2AccountRow[] = [];

  opts.teams.forEach((team, idx) => {
    const num = idx + 1;
    rows.push({
      site: 1,
      account: `team${num}`,
      displayName: team.name || `Team ${num}`,
      password: team.password,
      group: team.group || "Official",
      permDisplay: true,
      permLogin: true,
    });
  });

  const judgeCount = Math.max(0, Math.min(20, Math.floor(opts.judgeCount ?? 1)));
  for (let i = 1; i <= judgeCount; i++) {
    rows.push({
      site: 1,
      account: `judge${i}`,
      displayName: `Judge ${i}`,
      password: opts.judgePassword?.trim() || `judge${i}`,
      group: "",
      permDisplay: false,
      permLogin: true,
    });
  }

  const sbTarget = parseScoreboardNumber(opts.scoreboardAccount ?? "scoreboard2");
  const sbPassword = opts.scoreboardPassword?.trim() || `scoreboard${sbTarget}`;
  // PC² assigns Account Ids sequentially per type; include disabled filler rows 1..sbTarget-1 so Account Id matches.
  for (let i = 1; i <= sbTarget; i++) {
    const isTarget = i === sbTarget;
    rows.push({
      site: 1,
      account: `scoreboard${i}`,
      displayName: `Scoreboard ${i}`,
      password: isTarget ? sbPassword : `disabled-slot-${i}`,
      group: "",
      permDisplay: false,
      permLogin: isTarget,
    });
  }

  return rows;
}

export type Pc2CdpContestInput = {
  slug: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  freezeMinutesBeforeEnd: number;
  teams: ReadonlyArray<{
    name: string;
    password: string;
    category: "official" | "unofficial" | "guest";
    affiliation: string | null;
  }>;
  problems: ReadonlyArray<{
    letter: string;
    title: string;
    balloonColor: string;
    balloonLabel: string;
  }>;
  scoreboardAccount?: string;
  scoreboardPassword?: string;
  judgeCount?: number;
  judgePassword?: string;
};

const CATEGORY_GROUP_ID: Record<"official" | "unofficial" | "guest", { id: string; label: string }> = {
  official: { id: "1", label: "Official" },
  unofficial: { id: "2", label: "Unofficial" },
  guest: { id: "3", label: "Guest" },
};

function formatHms(totalMinutes: number): string {
  const safeMin = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safeMin / 60);
  const mins = safeMin % 60;
  return `${hours}:${String(mins).padStart(2, "0")}:00`;
}

export function buildPc2ContestYaml(input: Pick<Pc2CdpContestInput, "slug" | "title" | "startsAt" | "endsAt" | "freezeMinutesBeforeEnd">): string {
  const durationMin = Math.max(1, Math.round((input.endsAt.getTime() - input.startsAt.getTime()) / 60_000));
  const freezeMin = Math.max(0, Math.min(durationMin, input.freezeMinutesBeforeEnd));
  return [
    `id: ${yamlQuote(input.slug)}`,
    `name: ${yamlQuote(input.title)}`,
    `short-name: ${yamlQuote(input.slug)}`,
    `start-time: ${yamlQuote(input.startsAt.toISOString())}`,
    `duration: ${formatHms(durationMin)}`,
    `scoreboard-freeze-length: ${formatHms(freezeMin)}`,
    `penalty-time: 20`,
    "",
  ].join("\n");
}

export function buildPc2ProblemsetYaml(problems: Pc2CdpContestInput["problems"]): string {
  if (problems.length === 0) {
    return "problems: []\n";
  }
  const lines = ["problems:"];
  for (const p of problems) {
    const letter = cleanTsvCell(p.letter).toUpperCase();
    const shortName = letter.toLowerCase();
    lines.push(`  - letter: ${yamlQuote(letter)}`);
    lines.push(`    short-name: ${yamlQuote(shortName)}`);
    lines.push(`    name: ${yamlQuote(p.title)}`);
    lines.push(`    color: ${yamlQuote(p.balloonLabel || "Blue")}`);
    lines.push(`    rgb: ${yamlQuote(p.balloonColor || "#3B82F6")}`);
  }
  return `${lines.join("\n")}\n`;
}

export function buildPc2GroupsTsv(): string {
  return [
    "File_Version\t1",
    "1\tOfficial",
    "2\tUnofficial",
    "3\tGuest",
    "",
  ].join("\n");
}

export function buildPc2TeamsTsv(teams: Pc2CdpContestInput["teams"]): string {
  const lines = ["File_Version\t2"];
  teams.forEach((team, idx) => {
    const num = String(idx + 1);
    const groupId = CATEGORY_GROUP_ID[team.category]?.id ?? "1";
    const name = cleanTsvCell(team.name) || `Team ${num}`;
    const inst = cleanTsvCell(team.affiliation ?? "") || "PSUT";
    lines.push([num, num, groupId, name, inst, inst.slice(0, 12), "JOR", ""].join("\t"));
  });
  return `${lines.join("\n")}\n`;
}

/** Build the map of files for a PC² Contest Data Package (CDP) zip archive. */
export function buildPc2CdpFiles(input: Pc2CdpContestInput): Map<string, Uint8Array> {
  const enc = new TextEncoder();
  const rosterRows = buildPc2RosterRows({
    teams: input.teams.map((t) => ({
      name: t.name,
      password: t.password,
      group: CATEGORY_GROUP_ID[t.category]?.label ?? "Official",
      affiliation: t.affiliation,
    })),
    scoreboardAccount: input.scoreboardAccount,
    scoreboardPassword: input.scoreboardPassword,
    judgeCount: input.judgeCount,
    judgePassword: input.judgePassword,
  });

  const readme = [
    `PC^2 Contest Data Package (CDP) — ${input.title}`,
    "",
    "How to load in PC^2 Admin:",
    "1. Upload this .zip to PC^2 Files (https://pc2-files.psutacm.com), then unzip it in pc2-admin Terminal:",
    `   cd /home/pc2/files && unzip -o ${input.slug}-pc2-cdp.zip -d ${input.slug}-cdp`,
    "2. In PC^2 Admin -> Import Config -> select config/contest.yaml to load contest metadata & groups.",
    "3. In PC^2 Admin -> Accounts -> Load -> select config/accounts.tsv to import teams, judges, and scoreboard accounts.",
    "4. Upload problem test-data zips under Problems if not already loaded.",
    "",
  ].join("\n");

  const files = new Map<string, Uint8Array>();
  files.set("config/contest.yaml", enc.encode(buildPc2ContestYaml(input)));
  files.set("config/problemset.yaml", enc.encode(buildPc2ProblemsetYaml(input.problems)));
  files.set("config/groups.tsv", enc.encode(buildPc2GroupsTsv()));
  files.set("config/teams.tsv", enc.encode(buildPc2TeamsTsv(input.teams)));
  files.set("config/accounts.tsv", enc.encode(buildPc2AccountsTsv(rosterRows)));
  files.set("README.txt", enc.encode(readme));
  return files;
}

// ---------------------------------------------------------------------------
// Read-only health status classification
// ---------------------------------------------------------------------------

export type Pc2ServiceKey = "wti" | "admin" | "files";
export type Pc2HealthState = "online" | "down" | "degraded" | "unconfigured";

export type Pc2HealthCheckResult = {
  key: Pc2ServiceKey;
  state: Pc2HealthState;
  httpStatus: number | null;
  label: string;
  latencyMs: number | null;
};

/**
 * Classify an HTTP response from a PC² endpoint.
 * `admin` and `files` sit behind Traefik HTTP Basic Auth, so 401 confirms
 * Traefik routed to a healthy backend container.
 */
export function classifyPc2HealthResponse(
  key: Pc2ServiceKey,
  httpStatus: number | null,
  latencyMs: number | null,
): Pc2HealthCheckResult {
  if (httpStatus === null) {
    return { key, state: "down", httpStatus: null, label: "UNREACHABLE", latencyMs };
  }
  if (httpStatus >= 200 && httpStatus < 400) {
    return { key, state: "online", httpStatus, label: "ONLINE", latencyMs };
  }
  if (httpStatus === 401 && (key === "admin" || key === "files")) {
    return { key, state: "online", httpStatus, label: "ONLINE (AUTH)", latencyMs };
  }
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    return { key, state: "down", httpStatus, label: `DOWN (${httpStatus})`, latencyMs };
  }
  return { key, state: "degraded", httpStatus, label: `HTTP ${httpStatus}`, latencyMs };
}
