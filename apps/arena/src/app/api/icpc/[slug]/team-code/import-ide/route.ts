import { and, eq } from "drizzle-orm";
import { db, icpcTeams, ideWorkspaces } from "@/db";
import { currentUser } from "@/lib/auth";
import {
  findOrLinkIcpcTeamForUser,
  getCurrentIcpcTeamSession,
  getIcpcContestBySlug,
  hasAnyIcpcPermission,
} from "@/lib/icpc";
import { loadTeamSubmissionsArchive, loadTeamWorkspaceFiles } from "@/lib/icpc-code-archive";
import {
  fileExtensionForLanguage,
  mergeIcpcCodeIntoIdeWorkspace,
  normalizeTeamFileLanguage,
  type IdeImportCandidate,
} from "@/lib/icpc-code-policy";
import { getEffectiveContestState } from "@/lib/icpc-control-plane";
import { isSameOriginPost } from "@/lib/icpc-persist";

export const dynamic = "force-dynamic";

/**
 * POST /api/icpc/[slug]/team-code/import-ide
 * Imports the signed-in teammate's contest IDE files + best submission per problem
 * into `ICPC/<slug>` inside their personal PXL IDE cloud workspace.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const reply = (data: unknown, status = 200) =>
    Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

  if (!isSameOriginPost(request)) {
    return reply({ ok: false, error: "Forbidden." }, 403);
  }

  const user = await currentUser();
  if (!user) {
    return reply({ ok: false, error: "Sign in to your PXL Arena account to import into PXL IDE." }, 401);
  }

  const contest = await getIcpcContestBySlug(slug);
  if (!contest) return reply({ ok: false, error: "Contest not found." }, 404);

  const [effective, teamSession, isStaff] = await Promise.all([
    getEffectiveContestState(contest),
    getCurrentIcpcTeamSession(),
    hasAnyIcpcPermission(user, ["icpc.manage", "icpc.problems.edit", "icpc.judge"], contest.id),
  ]);

  if (!isStaff && !effective.ownTeamCodeAvailable) {
    return reply({ ok: false, error: "Team code import is not available for this contest." }, 403);
  }

  let team: { id: string; name: string; domjudgeTeamId: string | null } | null = null;
  if (teamSession && teamSession.contestId === contest.id) {
    const [row] = await db
      .select({ id: icpcTeams.id, name: icpcTeams.name, domjudgeTeamId: icpcTeams.domjudgeTeamId })
      .from(icpcTeams)
      .where(and(eq(icpcTeams.id, teamSession.teamId), eq(icpcTeams.contestId, contest.id)))
      .limit(1);
    team = row ?? null;
  } else {
    const linked = await findOrLinkIcpcTeamForUser(contest.id, user);
    if (linked) {
      team = { id: linked.id, name: linked.name, domjudgeTeamId: linked.domjudgeTeamId };
    }
  }

  if (!team) {
    return reply({ ok: false, error: "No team is linked to your account for this contest." }, 404);
  }

  const [workspaceFiles, submissions] = await Promise.all([
    loadTeamWorkspaceFiles(contest, team.id),
    loadTeamSubmissionsArchive(contest, team.id, team.domjudgeTeamId, { includeSource: true }),
  ]);

  const candidates: IdeImportCandidate[] = [];
  const seenCodeHashes = new Set<string>();

  // 1. Prefer best submission per problem (earliest/latest AC, else latest attempt with source).
  const bestSubByProblem = new Map<string, (typeof submissions)[number]>();
  for (const s of submissions) {
    if (!s.code || !s.code.trim()) continue;
    const key = s.problemLetter || s.problemId || s.id;
    const prev = bestSubByProblem.get(key);
    if (!prev) {
      bestSubByProblem.set(key, s);
      continue;
    }
    const prevIsAc = prev.verdict.toUpperCase() === "AC";
    const curIsAc = s.verdict.toUpperCase() === "AC";
    if (!prevIsAc && curIsAc) {
      bestSubByProblem.set(key, s);
    }
  }

  for (const s of bestSubByProblem.values()) {
    if (!s.code) continue;
    const lang = normalizeTeamFileLanguage(s.language);
    const ext = fileExtensionForLanguage(lang);
    const verdictTag = s.verdict.toUpperCase() === "AC" ? "AC" : s.verdict.toUpperCase();
    const sig = `${lang}:${s.code.trim()}`;
    seenCodeHashes.add(sig);
    candidates.push({
      key: `sub:${s.problemLetter}:${s.id}`,
      name: `${s.problemLetter}_${verdictTag}.${ext}`,
      language: lang,
      code: s.code,
      updatedAtMs: s.submittedAt ? Date.parse(s.submittedAt) || undefined : undefined,
    });
  }

  // 2. Add IDE workspace files (skipping exact duplicates of an already-added submission).
  for (const f of workspaceFiles) {
    if (!f.code.trim()) continue;
    const sig = `${f.language}:${f.code.trim()}`;
    if (seenCodeHashes.has(sig)) continue;
    seenCodeHashes.add(sig);
    const flatName = f.filePath.replace(/\//g, "_");
    candidates.push({
      key: `ws:${f.filePath.toLowerCase()}`,
      name: flatName,
      language: f.language,
      code: f.code,
      updatedAtMs: Date.parse(f.updatedAt) || undefined,
    });
  }

  if (candidates.length === 0) {
    return reply({ ok: false, error: "No saved code files or submissions were found to import." }, 404);
  }

  // Merge into the member's `ide_workspaces` row with optimistic concurrency retry.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [existing] = await db
      .select()
      .from(ideWorkspaces)
      .where(eq(ideWorkspaces.userId, user.id))
      .limit(1);

    const merged = mergeIcpcCodeIntoIdeWorkspace(
      existing
        ? {
            files: existing.files,
            folders: existing.folders,
            templates: existing.templates,
            trash: existing.trash ?? [],
          }
        : null,
      contest.id,
      contest.slug,
      candidates,
    );

    if (merged.importedCount === 0) {
      return reply({
        ok: true,
        targetFolder: merged.targetFolder,
        importedCount: 0,
        skippedExistingCount: merged.skippedExistingCount,
        skippedLimitCount: merged.skippedLimitCount,
        launchUrl: "/api/ide/launch",
      });
    }

    const now = new Date();
    if (!existing) {
      const [created] = await db
        .insert(ideWorkspaces)
        .values({
          userId: user.id,
          files: merged.files,
          folders: merged.folders,
          templates: merged.templates,
          trash: merged.trash,
          version: 1,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({ userId: ideWorkspaces.userId });
      if (created) {
        return reply({
          ok: true,
          targetFolder: merged.targetFolder,
          importedCount: merged.importedCount,
          skippedExistingCount: merged.skippedExistingCount,
          skippedLimitCount: merged.skippedLimitCount,
          launchUrl: "/api/ide/launch",
        });
      }
      continue;
    }

    const [updated] = await db
      .update(ideWorkspaces)
      .set({
        files: merged.files,
        folders: merged.folders,
        version: existing.version + 1,
        updatedAt: now,
      })
      .where(and(eq(ideWorkspaces.userId, user.id), eq(ideWorkspaces.version, existing.version)))
      .returning({ userId: ideWorkspaces.userId });

    if (updated) {
      return reply({
        ok: true,
        targetFolder: merged.targetFolder,
        importedCount: merged.importedCount,
        skippedExistingCount: merged.skippedExistingCount,
        skippedLimitCount: merged.skippedLimitCount,
        launchUrl: "/api/ide/launch",
      });
    }
  }

  return reply({ ok: false, error: "Could not save to your PXL IDE workspace right now. Please try again." }, 409);
}
