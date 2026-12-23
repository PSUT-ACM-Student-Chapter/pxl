// Pure policy, sanitization, merge, ZIP layout, and IDE import helpers for
// post-contest ICPC team code archives & public Accepted solutions.
// Zero DB/Next.js imports so it can be unit-tested directly with node:test.

import {
  IDE_WORKSPACE_LIMITS,
  normalizeFolderPath,
  type IdeCloudFile,
  type IdeCloudLanguage,
  type IdeCloudTemplate,
  type IdeCloudTrashItem,
} from "./ide-workspace";

export type IcpcCodeArchivePolicy = {
  /** Allow each team to view, download, and import their own IDE files & submitted solutions after contest end. */
  allowOwnTeamCode: boolean;
  /** Allow viewers to inspect Accepted (AC) solutions after contest end. Unsubmitted IDE drafts remain strictly private. */
  allowPublicAccepted: boolean;
};

export const DEFAULT_CODE_ARCHIVE_POLICY: IcpcCodeArchivePolicy = {
  allowOwnTeamCode: true,
  allowPublicAccepted: false,
};

export const ICPC_TEAM_FILE_LIMITS = {
  maxFilesPerTeam: 40,
  maxCodeChars: 64_000,
  maxPathChars: 120,
  maxBatchFiles: 25,
  maxZipBytes: 5 * 1024 * 1024,
} as const;

export function codeArchivePolicyKvKey(contestId: string): string {
  return `icpc:code-archive:${contestId}`;
}

export function validateCodeArchivePolicy(
  input: unknown,
): { ok: true; policy: IcpcCodeArchivePolicy } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Invalid code archive policy." };
  }
  const obj = input as Record<string, unknown>;
  return {
    ok: true,
    policy: {
      allowOwnTeamCode: obj.allowOwnTeamCode === undefined ? true : Boolean(obj.allowOwnTeamCode),
      allowPublicAccepted: Boolean(obj.allowPublicAccepted),
    },
  };
}

export function parseCodeArchivePolicy(raw: string | null | undefined): IcpcCodeArchivePolicy {
  if (!raw) return DEFAULT_CODE_ARCHIVE_POLICY;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const res = validateCodeArchivePolicy(parsed);
    return res.ok ? res.policy : DEFAULT_CODE_ARCHIVE_POLICY;
  } catch {
    return DEFAULT_CODE_ARCHIVE_POLICY;
  }
}

export function isContestEndedOrArchived(contestStatus: string): boolean {
  return contestStatus === "ended" || contestStatus === "archived";
}

/** True when a team can access its own post-contest code archive (IDE files + submissions). */
export function isOwnTeamCodeAvailable(
  contestStatus: string,
  policy: IcpcCodeArchivePolicy,
): boolean {
  return isContestEndedOrArchived(contestStatus) && policy.allowOwnTeamCode;
}

/** True when Accepted (AC) submissions from non-disqualified teams are publicly viewable after contest end. */
export function isPublicAcceptedAvailable(
  contestStatus: string,
  policy: IcpcCodeArchivePolicy,
): boolean {
  return isContestEndedOrArchived(contestStatus) && policy.allowPublicAccepted;
}

export function normalizeTeamFileLanguage(raw: string | null | undefined): IdeCloudLanguage {
  const clean = (raw ?? "").trim().toLowerCase();
  if (clean === "java") return "java";
  if (clean === "python" || clean === "python3" || clean === "py") return "python";
  return "cpp";
}

export function fileExtensionForLanguage(language: string | null | undefined): string {
  const norm = normalizeTeamFileLanguage(language);
  if (norm === "java") return "java";
  if (norm === "python") return "py";
  return "cpp";
}

/**
 * Normalize an untrusted IDE file path (e.g. `A/main.cpp` or `solution.cpp`) into a safe
 * relative POSIX path with no traversal, control chars, or leading slashes.
 */
export function normalizeTeamFilePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleanedSegments = raw
    .replace(/\\/g, "/")
    .split("/")
    .map((seg) =>
      seg
        .trim()
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/[^A-Za-z0-9._ -]+/g, "_")
        .replace(/^\.+/, ""),
    )
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..")
    .slice(0, 4);

  if (cleanedSegments.length === 0) return null;
  const sliced = cleanedSegments
    .join("/")
    .slice(0, ICPC_TEAM_FILE_LIMITS.maxPathChars)
    .replace(/\/+$/, "");
  const safeSegments = sliced
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== "." && seg !== "..");
  return safeSegments.length > 0 ? safeSegments.join("/") : null;
}

export type SanitizedTeamFileInput = {
  filePath: string;
  language: IdeCloudLanguage;
  code: string;
};

/** Validate and deduplicate a batch of IDE files submitted by a team during a running ICPC contest. */
export function sanitizeTeamFilesBatch(
  rawFiles: unknown,
): { ok: true; files: SanitizedTeamFileInput[] } | { ok: false; error: string } {
  if (!Array.isArray(rawFiles)) {
    return { ok: false, error: "Expected files array." };
  }
  if (rawFiles.length > ICPC_TEAM_FILE_LIMITS.maxBatchFiles) {
    return {
      ok: false,
      error: `At most ${ICPC_TEAM_FILE_LIMITS.maxBatchFiles} files may be synced per request.`,
    };
  }

  const byPath = new Map<string, SanitizedTeamFileInput>();
  for (const item of rawFiles) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const filePath = normalizeTeamFilePath(obj.filePath ?? obj.fileName ?? obj.name);
    if (!filePath) continue;
    if (typeof obj.code !== "string") continue;
    const code = obj.code.slice(0, ICPC_TEAM_FILE_LIMITS.maxCodeChars);
    if (!code.trim()) continue;
    const language = normalizeTeamFileLanguage(typeof obj.language === "string" ? obj.language : undefined);
    byPath.set(filePath.toLowerCase(), { filePath, language, code });
  }

  return { ok: true, files: [...byPath.values()] };
}

export type TeamWorkspaceFileItem = {
  filePath: string;
  language: IdeCloudLanguage;
  code: string;
  updatedAt: string;
  source: "workspace" | "snapshot";
};

/**
 * Merge primary `icpc_team_files` rows with fallback Contest Mode snapshots (from
 * `ide_contest_snapshots` or decompressed `ide_contest_archives`), deduplicated by
 * normalized path and keeping the most recent version per file.
 * Strictly projects code fields only — never accepts or returns anti-cheat metadata.
 */
export function mergeTeamWorkspaceFiles(
  primaryFiles: ReadonlyArray<{
    filePath: string;
    language: string;
    code: string;
    updatedAt: string;
  }>,
  fallbackSnapshots: ReadonlyArray<{
    fileName: string;
    language: string;
    code: string;
    at: string;
  }>,
): TeamWorkspaceFileItem[] {
  const byKey = new Map<string, TeamWorkspaceFileItem & { ms: number }>();

  const consider = (item: TeamWorkspaceFileItem) => {
    if (!item.code.trim()) return;
    const normPath = normalizeTeamFilePath(item.filePath);
    if (!normPath) return;
    const key = normPath.toLowerCase();
    const ms = Date.parse(item.updatedAt) || 0;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...item, filePath: normPath, ms });
      return;
    }
    if (ms > existing.ms || (ms === existing.ms && item.source === "workspace" && existing.source === "snapshot")) {
      byKey.set(key, { ...item, filePath: normPath, ms });
    }
  };

  for (const f of primaryFiles) {
    consider({
      filePath: f.filePath,
      language: normalizeTeamFileLanguage(f.language),
      code: f.code.slice(0, ICPC_TEAM_FILE_LIMITS.maxCodeChars),
      updatedAt: f.updatedAt,
      source: "workspace",
    });
  }

  for (const s of fallbackSnapshots) {
    consider({
      filePath: s.fileName,
      language: normalizeTeamFileLanguage(s.language),
      code: s.code.slice(0, ICPC_TEAM_FILE_LIMITS.maxCodeChars),
      updatedAt: s.at,
      source: "snapshot",
    });
  }

  return [...byKey.values()]
    .sort((a, b) => a.filePath.localeCompare(b.filePath, undefined, { numeric: true, sensitivity: "base" }))
    .map(({ filePath, language, code, updatedAt, source }) => ({
      filePath,
      language,
      code,
      updatedAt,
      source,
    }));
}

export type TeamSubmissionArchiveItem = {
  id: string;
  problemId: string | null;
  problemLetter: string;
  problemTitle: string;
  language: string;
  filename: string;
  verdict: string;
  maxRunTimeMs: number | null;
  contestTime: string | null;
  submittedAt: string | null;
  code: string | null;
};

/** Pick 1 best submission per problem (preferring AC, then newest submission). */
export function selectBestSubmissionPerProblem(
  submissions: readonly TeamSubmissionArchiveItem[],
): TeamSubmissionArchiveItem[] {
  const sorted = [...submissions].sort((a, b) => {
    const msA = a.submittedAt ? Date.parse(a.submittedAt) || 0 : 0;
    const msB = b.submittedAt ? Date.parse(b.submittedAt) || 0 : 0;
    if (msB !== msA) return msB - msA;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
  const bestByProb = new Map<string, TeamSubmissionArchiveItem>();
  for (const s of sorted) {
    const key = s.problemLetter || s.problemId || s.id;
    const prev = bestByProb.get(key);
    if (!prev) {
      bestByProb.set(key, s);
      continue;
    }
    const prevAc = prev.verdict.toUpperCase() === "AC";
    const curAc = s.verdict.toUpperCase() === "AC";
    if (!prevAc && curAc) {
      bestByProb.set(key, s);
    }
  }
  return [...bestByProb.values()];
}

function dedupZipPath(rawPath: string, used: Set<string>): string {
  const lower = rawPath.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return rawPath;
  }
  const slashIdx = rawPath.lastIndexOf("/");
  const dir = slashIdx >= 0 ? rawPath.slice(0, slashIdx + 1) : "";
  const base = slashIdx >= 0 ? rawPath.slice(slashIdx + 1) : rawPath;
  const dotIdx = base.lastIndexOf(".");
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  const ext = dotIdx > 0 ? base.slice(dotIdx) : "";
  for (let i = 2; i < 1000; i++) {
    const candidate = `${dir}${stem}_${i}${ext}`;
    if (!used.has(candidate.toLowerCase())) {
      used.add(candidate.toLowerCase());
      return candidate;
    }
  }
  const fallback = `${dir}${stem}_${Date.now()}${ext}`;
  used.add(fallback.toLowerCase());
  return fallback;
}

/**
 * Build deterministic, zip-slip-safe ZIP entries for a team's post-contest code download.
 */
export function buildTeamCodeZipEntries(input: {
  contestTitle: string;
  contestSlug: string;
  teamName: string;
  exportedAtIso: string;
  workspaceFiles: readonly TeamWorkspaceFileItem[];
  submissions: readonly TeamSubmissionArchiveItem[];
  maxTotalBytes?: number;
}): { entries: Array<{ path: string; data: Uint8Array }>; truncated: boolean } {
  const maxBytes = input.maxTotalBytes ?? ICPC_TEAM_FILE_LIMITS.maxZipBytes;
  const encoder = new TextEncoder();
  const usedPaths = new Set<string>();
  const codeEntries: Array<{ path: string; data: Uint8Array }> = [];
  // Reserve 8 KB headroom for README.txt so it always fits even on tight budgets.
  const readmeHeadroom = Math.min(8192, Math.floor(maxBytes * 0.25));
  const codeBudget = Math.max(0, maxBytes - readmeHeadroom);
  let codeBytes = 0;
  let truncated = false;

  const pushCodeEntry = (rawPath: string, content: string): void => {
    const data = encoder.encode(content);
    if (codeBytes + data.byteLength > codeBudget) {
      truncated = true;
      return;
    }
    const path = dedupZipPath(rawPath, usedPaths);
    codeBytes += data.byteLength;
    codeEntries.push({ path, data });
  };

  for (const f of input.workspaceFiles) {
    const safeRel = normalizeTeamFilePath(f.filePath);
    if (!safeRel) continue;
    pushCodeEntry(`workspace/${safeRel}`, f.code);
  }

  for (const s of input.submissions) {
    if (!s.code || !s.code.trim()) continue;
    const safeLetter = s.problemLetter.replace(/[^A-Za-z0-9_-]/g, "") || "P";
    const safeId = s.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "sub";
    const safeVerdict = s.verdict.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase() || "SUB";
    const safeFilename =
      normalizeTeamFilePath(s.filename)?.split("/").pop() ||
      `solution.${fileExtensionForLanguage(s.language)}`;
    pushCodeEntry(`submissions/${safeLetter}_${safeId}_${safeVerdict}_${safeFilename}`, s.code);
  }

  const readmeLines: string[] = [
    `${input.contestTitle} (${input.contestSlug})`,
    `Team: ${input.teamName}`,
    `Exported: ${input.exportedAtIso}`,
    "",
    `IDE Workspace Files: ${input.workspaceFiles.length}`,
    `Submitted Solutions: ${input.submissions.length}`,
    ...(truncated
      ? ["", "NOTE: Some large files were omitted because the archive reached the size limit."]
      : []),
    "",
  ];
  if (input.submissions.length > 0) {
    readmeLines.push("=== Submissions ===");
    for (const s of input.submissions) {
      const rt = s.maxRunTimeMs !== null ? `${s.maxRunTimeMs}ms` : "-";
      readmeLines.push(
        `- #${s.id} | Problem ${s.problemLetter} (${s.problemTitle}) | ${s.language.toUpperCase()} | ${s.verdict} | ${rt} | ${s.contestTime ?? s.submittedAt ?? ""}`,
      );
    }
    readmeLines.push("");
  }
  if (input.workspaceFiles.length > 0) {
    readmeLines.push("=== IDE Workspace Files ===");
    for (const f of input.workspaceFiles) {
      readmeLines.push(`- workspace/${f.filePath} (${f.language.toUpperCase()}, updated ${f.updatedAt})`);
    }
  }
  const readmeData = encoder.encode(`${readmeLines.join("\n")}\n`);
  const entries: Array<{ path: string; data: Uint8Array }> = [
    { path: "README.txt", data: readmeData },
    ...codeEntries,
  ];

  return { entries, truncated };
}

function shortFnvHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export type IdeImportCandidate = {
  key: string;
  name: string;
  language: IdeCloudLanguage;
  code: string;
  updatedAtMs?: number;
};

/**
 * Merge a team's contest files & best submissions into a signed-in member's PXL IDE
 * cloud workspace under `ICPC/<contestSlug>`, respecting all `IDE_WORKSPACE_LIMITS`
 * and skipping already-imported deterministic IDs so repeated clicks are idempotent.
 */
export function mergeIcpcCodeIntoIdeWorkspace(
  existing: {
    files: IdeCloudFile[];
    folders: string[];
    templates: IdeCloudTemplate[];
    trash?: IdeCloudTrashItem[];
  } | null,
  contestId: string,
  contestSlug: string,
  candidates: readonly IdeImportCandidate[],
  nowMs = Date.now(),
): {
  files: IdeCloudFile[];
  folders: string[];
  templates: IdeCloudTemplate[];
  trash: IdeCloudTrashItem[];
  targetFolder: string;
  importedCount: number;
  skippedExistingCount: number;
  skippedLimitCount: number;
} {
  const files: IdeCloudFile[] = existing ? existing.files.map((f) => ({ ...f })) : [];
  const folderSet = new Set<string>(existing?.folders ?? []);
  const templates: IdeCloudTemplate[] = existing ? [...existing.templates] : [];
  const trash: IdeCloudTrashItem[] = existing?.trash ? [...existing.trash] : [];

  const cleanSlug =
    contestSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "contest";
  const targetFolder = normalizeFolderPath(`ICPC/${cleanSlug}`) ?? "ICPC/contest";

  const existingIds = new Set(files.map((f) => f.id));
  const usedNamesInFolder = new Set(
    files
      .filter((f) => (f.folder ?? "") === targetFolder)
      .map((f) => f.name.toLowerCase()),
  );

  let currentBytes = Buffer.byteLength(
    JSON.stringify({
      files,
      folders: [...folderSet, "ICPC", targetFolder],
      templates,
      trash,
    }),
    "utf8",
  );

  const contestTag = contestId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "icpc";
  let importedCount = 0;
  let skippedExistingCount = 0;
  let skippedLimitCount = 0;

  for (const item of candidates) {
    if (!item.code.trim()) continue;
    const id = `icpc-${contestTag}-${shortFnvHash(item.key)}`.slice(0, 64);
    if (existingIds.has(id)) {
      skippedExistingCount++;
      continue;
    }
    if (files.length >= IDE_WORKSPACE_LIMITS.maxFiles) {
      skippedLimitCount++;
      continue;
    }

    const baseName = item.name.trim().slice(0, IDE_WORKSPACE_LIMITS.maxNameChars) || "solution.cpp";
    let uniqueName = baseName;
    if (usedNamesInFolder.has(uniqueName.toLowerCase())) {
      const dot = baseName.lastIndexOf(".");
      const rawStem = dot > 0 ? baseName.slice(0, dot) : baseName;
      const ext = dot > 0 ? baseName.slice(dot).slice(0, 12) : "";
      for (let i = 2; i < 100; i++) {
        const suffix = `_${i}${ext}`;
        const maxStem = Math.max(1, IDE_WORKSPACE_LIMITS.maxNameChars - suffix.length);
        const next = `${rawStem.slice(0, maxStem)}${suffix}`;
        if (!usedNamesInFolder.has(next.toLowerCase())) {
          uniqueName = next;
          break;
        }
      }
    }

    const newFile: IdeCloudFile = {
      id,
      name: uniqueName,
      language: item.language,
      code: item.code.slice(0, IDE_WORKSPACE_LIMITS.maxCodeChars),
      input: "",
      expected: "",
      folder: targetFolder,
      updatedAt: item.updatedAtMs ?? nowMs,
    };

    const fileBytes = Buffer.byteLength(JSON.stringify(newFile), "utf8") + 1;
    if (currentBytes + fileBytes > IDE_WORKSPACE_LIMITS.maxTotalBytes) {
      skippedLimitCount++;
      continue;
    }

    files.push(newFile);
    existingIds.add(id);
    usedNamesInFolder.add(uniqueName.toLowerCase());
    currentBytes += fileBytes;
    importedCount++;
  }

  if (importedCount > 0) {
    if (folderSet.size < IDE_WORKSPACE_LIMITS.maxFolders) folderSet.add("ICPC");
    if (folderSet.size < IDE_WORKSPACE_LIMITS.maxFolders) folderSet.add(targetFolder);
  }

  return {
    files,
    folders: [...folderSet],
    templates,
    trash,
    targetFolder,
    importedCount,
    skippedExistingCount,
    skippedLimitCount,
  };
}
