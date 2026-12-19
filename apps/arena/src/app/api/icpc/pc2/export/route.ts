import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { icpcProblems, icpcTeams } from "@/db/schema";
import { currentUser } from "@/lib/auth";
import { decryptPasscode, getIcpcContestBySlug, hasAnyIcpcPermission } from "@/lib/icpc";
import { buildZip } from "@/lib/icpc-package";
import { buildPc2AccountsTsv, buildPc2CdpFiles, buildPc2RosterRows } from "@/lib/pc2-config";

export const dynamic = "force-dynamic";

const exportSchema = z.object({
  slug: z.string().trim().min(1).max(120),
  format: z.enum(["accounts", "cdp"]),
  scoreboardAccount: z.string().trim().min(1).max(40).optional(),
  scoreboardPassword: z.string().max(128).optional(),
  judgeCount: z.number().int().min(0).max(20).optional(),
  judgePassword: z.string().max(128).optional(),
});

/**
 * POST /api/icpc/pc2/export
 * Exports an Arena ICPC contest as either PC² native `accounts.tsv` or a PC² Contest Data Package (`.zip`).
 * Uses POST so optional scoreboard/judge passwords never appear in URLs or access logs.
 */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = exportSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Invalid export parameters." }, { status: 400 });
  }

  const { slug, format, scoreboardAccount, scoreboardPassword, judgeCount, judgePassword } = parsed.data;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    const canManageAny = await hasAnyIcpcPermission(user, ["icpc.manage", "policy.manage"]);
    return Response.json(
      { ok: false, error: canManageAny ? "Contest not found." : "Forbidden." },
      { status: canManageAny ? 404 : 403 },
    );
  }

  const allowed = await hasAnyIcpcPermission(user, ["icpc.manage", "policy.manage"], contest.id);
  if (!allowed) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const teamsQuery = db
    .select({
      name: icpcTeams.name,
      passcodeEncrypted: icpcTeams.passcodeEncrypted,
      category: icpcTeams.category,
      affiliation: icpcTeams.affiliation,
    })
    .from(icpcTeams)
    .where(eq(icpcTeams.contestId, contest.id))
    .orderBy(asc(icpcTeams.createdAt), asc(icpcTeams.name));

  const [teams, problems] =
    format === "cdp"
      ? await Promise.all([
          teamsQuery,
          db
            .select({
              letter: icpcProblems.letter,
              title: icpcProblems.title,
              balloonColor: icpcProblems.balloonColor,
              balloonLabel: icpcProblems.balloonLabel,
            })
            .from(icpcProblems)
            .where(eq(icpcProblems.contestId, contest.id))
            .orderBy(asc(icpcProblems.letter)),
        ])
      : [await teamsQuery, []];

  const safeSlug = contest.slug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
  const mappedTeams = teams.map((t, idx) => ({
    name: t.name,
    password: decryptPasscode(t.passcodeEncrypted) || `team${idx + 1}`,
    category: t.category,
    affiliation: t.affiliation,
  }));

  if (format === "accounts") {
    const groupLabel = (cat: "official" | "unofficial" | "guest") =>
      cat === "unofficial" ? "Unofficial" : cat === "guest" ? "Guest" : "Official";
    const rows = buildPc2RosterRows({
      teams: mappedTeams.map((t) => ({
        name: t.name,
        password: t.password,
        group: groupLabel(t.category),
        affiliation: t.affiliation,
      })),
      scoreboardAccount,
      scoreboardPassword,
      judgeCount,
      judgePassword,
    });
    const tsv = buildPc2AccountsTsv(rows);
    return new Response(tsv, {
      status: 200,
      headers: {
        "Content-Type": "text/tab-separated-values; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeSlug}-pc2-accounts.tsv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const cdpFiles = buildPc2CdpFiles({
    slug: safeSlug,
    title: contest.title,
    startsAt: contest.startsAt,
    endsAt: contest.endsAt,
    freezeMinutesBeforeEnd: contest.freezeMinutesBeforeEnd,
    teams: mappedTeams,
    problems,
    scoreboardAccount,
    scoreboardPassword,
    judgeCount,
    judgePassword,
  });

  const zipBytes = buildZip(cdpFiles);
  return new Response(Buffer.from(zipBytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${safeSlug}-pc2-cdp.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
