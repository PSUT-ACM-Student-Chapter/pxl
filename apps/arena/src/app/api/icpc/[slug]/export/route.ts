import { getIcpcContestBySlug } from "@/lib/icpc";
import { getDomjudgeClient } from "@/lib/icpc-client";
import {
  authorizeIcpcExport,
  loadIcpcExportBundle,
  loadNativeClicsEventFeed,
} from "@/lib/icpc-export-access";
import {
  buildJsonContestExport,
  buildXmlContestExport,
  resolveFilterOptions,
  type IcpcExportFormat,
} from "@/lib/icpc-export-formats";
import { buildGhostDatExport } from "@/lib/icpc-ghost-export";
import { isNativeBackedContest } from "@/lib/icpc-native-judge";

export const dynamic = "force-dynamic";

/**
 * GET /api/icpc/[slug]/export?format=ghost|xml|json|event-feed&includeUnofficial=0|1&includeGuests=0|1&includeDisqualified=0|1
 * Customizable permission-gated contest export endpoint supporting Ghost .dat (Codeforces/PC²/S4RIS),
 * ICPC XML, Structured JSON, and Official ICPC Tools CLICS Event Feed (.ndjson).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const contest = await getIcpcContestBySlug(slug);
  if (!contest) {
    return Response.json({ ok: false, error: "Contest not found." }, { status: 404 });
  }

  const { allowed, isStaff, policy } = await authorizeIcpcExport(request, contest);
  if (!allowed) {
    return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
  }

  const url = new URL(request.url);
  const rawFormat = (url.searchParams.get("format") ?? "ghost").trim().toLowerCase();
  const format: IcpcExportFormat =
    rawFormat === "xml" || rawFormat === "json" || rawFormat === "event-feed"
      ? rawFormat
      : "ghost";

  const safeSlug = contest.slug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
  const rawFilters = resolveFilterOptions(url.searchParams, policy);
  const filters = isStaff ? rawFilters : { ...rawFilters, includeDisqualified: false };

  if (format === "event-feed") {
    // Raw event-feed contains unfrozen/private timing data — staff only.
    if (!isStaff) {
      return Response.json({ ok: false, error: "Forbidden." }, { status: 403 });
    }
    if (isNativeBackedContest(contest.judgeBackend)) {
      try {
        const ndjson = await loadNativeClicsEventFeed(contest, {
          ...filters,
          includeUnofficial: true,
          includeGuests: true,
          includeDisqualified: true,
        });
        return new Response(ndjson, {
          status: 200,
          headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Content-Disposition": `attachment; filename="${safeSlug}-event-feed.ndjson"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (err) {
        console.error("[icpc/export] native event-feed error:", (err as Error).message);
        return Response.json(
          { ok: false, error: "Could not build native CLICS event feed." },
          { status: 500 },
        );
      }
    }
    const dj = getDomjudgeClient();
    if (!dj || !contest.domjudgeContestId) {
      return Response.json(
        { ok: false, error: "DOMjudge is not linked for this contest." },
        { status: 400 },
      );
    }
    try {
      const ndjson = await dj.getEventFeedSnapshot(contest.domjudgeContestId);
      return new Response(ndjson, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}-event-feed.ndjson"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (err) {
      console.error("[icpc/export] event-feed error:", (err as Error).message);
      return Response.json(
        { ok: false, error: "Could not export CLICS event feed from DOMjudge." },
        { status: 502 },
      );
    }
  }

  const bundle = await loadIcpcExportBundle(contest, filters);
  if (!bundle.ok) {
    return Response.json({ ok: false, error: bundle.error }, { status: 502 });
  }

  if (format === "xml") {
    const xml = buildXmlContestExport(bundle.data);
    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeSlug}-contest.xml"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (format === "json") {
    const json = buildJsonContestExport(bundle.data);
    return new Response(json, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeSlug}-contest.json"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const dat = buildGhostDatExport({
    contestTitle: bundle.data.contestTitle,
    durationMin: bundle.data.durationMin,
    problems: bundle.data.problems,
    teams: bundle.data.teams.map((t) => ({ teamKey: t.teamKey, name: t.name })),
    submissions: bundle.data.submissions,
  });

  return new Response(dat, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug}-ghost.dat"`,
      "Cache-Control": "no-store",
    },
  });
}
