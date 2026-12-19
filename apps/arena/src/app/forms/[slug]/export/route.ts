import { NextResponse } from "next/server";
import { logAdmin } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { allQuestions, buildResponsesExport } from "@/lib/form-schema";
import { mergeFormedTeamsIntoResponses } from "@/lib/form-teams-projection";
import { canManageForms, getFormBySlug, listFormResponses, listFormTeams } from "@/lib/forms";

// GET /forms/[slug]/export?format=csv|tsv: download all responses as formula-safe CSV or TSV.
// Accessible to admins, heads of training, and committee members.

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const user = await currentUser();
  if (!(await canManageForms(user))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const { slug } = await params;
  const found = await getFormBySlug(slug);
  if (!found) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "tsv" ? "tsv" : "csv";
  const includeDeclined = url.searchParams.get("includeDeclined") === "1";
  const delimiter = format === "tsv" ? "\t" : ",";

  const { form } = found;
  const questions = allQuestions(form.schema);
  const [responses, formedTeams] = await Promise.all([
    listFormResponses(form.id),
    listFormTeams(form.id),
  ]);

  const mergedRows = mergeFormedTeamsIntoResponses(
    form.schema,
    responses.map((r) => ({
      id: r.id,
      userId: r.userId,
      submittedAt: r.submittedAt,
      accountHandle: r.userHandle,
      accountName: r.userName ?? r.respondentName,
      accountEmail: r.userEmail ?? r.respondentEmail,
      answers: r.answers,
      assignedTeam: null as string | null,
      assignedTeammates: null as string | null,
      attendanceStatus: r.attendanceStatus,
      attendanceDeclineScope: r.attendanceDeclineScope,
      attendanceNote: r.attendanceNote,
    })),
    formedTeams,
    (team, answers, lead) => ({
      id: lead?.id ?? `team:${team.id}`,
      userId: lead?.userId ?? team.membersSnapshot[0]?.userId ?? null,
      submittedAt: team.createdAt,
      accountHandle: lead?.accountHandle ?? team.membersSnapshot[0]?.handle ?? null,
      accountName: lead?.accountName ?? team.membersSnapshot[0]?.name ?? team.name,
      accountEmail: lead?.accountEmail ?? team.membersSnapshot[0]?.email ?? null,
      answers,
      assignedTeam: team.name,
      assignedTeammates: team.membersSnapshot
        .map((m) => `${m.name}${m.studentId ? ` (${m.studentId})` : ""}`)
        .join(", "),
      attendanceStatus: lead?.attendanceStatus ?? null,
      attendanceDeclineScope: lead?.attendanceDeclineScope ?? null,
      attendanceNote: lead?.attendanceNote ?? null,
    }),
  );

  const exportRows = includeDeclined
    ? mergedRows
    : mergedRows.filter((r) => r.attendanceStatus !== "declined");

  const body = buildResponsesExport(questions, exportRows, delimiter);

  if (user) {
    await logAdmin(
      user,
      "form.export",
      form.slug,
      `${exportRows.length} rows (${format.toUpperCase()}${includeDeclined ? ", incl. declined" : ""})`,
    );
  }

  const ext = format === "tsv" ? "tsv" : "csv";
  const contentType = format === "tsv" ? "text/tab-separated-values; charset=utf-8" : "text/csv; charset=utf-8";
  const filename = `${form.slug}-responses-${new Date().toISOString().slice(0, 10)}.${ext}`;
  return new Response(body, {
    headers: {
      "content-type": contentType,
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
