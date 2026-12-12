import { NextResponse } from "next/server";
import { logAdmin } from "@/lib/admin";
import { currentUser } from "@/lib/auth";
import { allQuestions, buildResponsesExport } from "@/lib/form-schema";
import { canManageForms, getAssignedTeamByUserMap, getFormBySlug, listFormResponses } from "@/lib/forms";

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

  const format = new URL(request.url).searchParams.get("format") === "tsv" ? "tsv" : "csv";
  const delimiter = format === "tsv" ? "\t" : ",";

  const { form } = found;
  const questions = allQuestions(form.schema);
  const [responses, assignedByUser] = await Promise.all([
    listFormResponses(form.id),
    getAssignedTeamByUserMap(form.id),
  ]);

  const body = buildResponsesExport(
    questions,
    responses.map((r) => {
      const assigned = r.userId ? assignedByUser.get(r.userId) : undefined;
      const teammates = assigned
        ? assigned.membersSnapshot
            .filter((m) => m.userId !== r.userId)
            .map((m) => `${m.name}${m.studentId ? ` (${m.studentId})` : ""}`)
            .join(", ")
        : null;
      return {
        submittedAt: r.submittedAt,
        accountHandle: r.userHandle,
        accountName: r.userName ?? r.respondentName,
        accountEmail: r.userEmail ?? r.respondentEmail,
        answers: r.answers,
        assignedTeam: assigned?.teamName ?? null,
        assignedTeammates: teammates,
      };
    }),
    delimiter,
  );

  if (user) {
    await logAdmin(user, "form.export", form.slug, `${responses.length} responses (${format.toUpperCase()})`);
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
