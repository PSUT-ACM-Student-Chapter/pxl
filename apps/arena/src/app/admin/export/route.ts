import { logAdmin, MEMBER_STATUSES, type MemberStatus, searchMembers } from "@/lib/admin";
import { currentUser, isTestUser } from "@/lib/auth";
import { policyForUser } from "@/lib/policy";

// GET /admin/export: members as CSV (same filters as the Members search). Requires admin.export.

/** One CSV cell: quoted, and with a leading ' when it could run as a spreadsheet formula. */
function cell(v: unknown) {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export async function GET(request: Request) {
  const admin = await currentUser();
  if (!admin) return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  if (isTestUser(admin)) {
    return Response.json({ error: "Forbidden for test accounts" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const policy = await policyForUser(admin);
  if (!policy.can("admin.export")) {
    return Response.json({ error: "Forbidden" }, { status: 403, headers: { "cache-control": "no-store" } });
  }
  const p = new URL(request.url).searchParams;
  const status = (MEMBER_STATUSES as readonly string[]).includes(p.get("status") ?? "") ? (p.get("status") as MemberStatus) : "all";
  const filters = { q: (p.get("q") ?? "").slice(0, 80), kind: p.get("kind") ?? "", status };

  const header = ["handle", "name", "email", "type", "batch", "admin", "hidden", "banned", "rating", "max_rating", "joined", "last_synced"];
  const lines = [header.join(",")];
  for (let page = 1; ; page++) {
    const { rows, pages } = await searchMembers({ ...filters, page });
    for (const m of rows) {
      lines.push([m.cfHandle, m.name, m.email, m.kind, m.batch, m.isAdmin, m.hidden, m.banned, m.cfRating, m.cfMaxRating, m.createdAt, m.cfSyncedAt].map(cell).join(","));
    }
    if (page >= pages) break;
  }
  await logAdmin(admin, "members.export", null, `${lines.length - 1} rows`);

  return new Response(`${lines.join("\r\n")}\r\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="pxl-arena-members-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
