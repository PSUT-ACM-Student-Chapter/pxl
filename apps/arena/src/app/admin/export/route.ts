import { csvResponse, type CsvCell } from "@pxl/server/csv";
import { logAdmin, MEMBER_STATUSES, type MemberStatus, searchMembers } from "@/lib/admin";
import { currentUser, isTestUser } from "@/lib/auth";
import { policyForUser } from "@/lib/policy";

// GET /admin/export: members as CSV (same filters as the Members search). Requires admin.export.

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

  const rowsOut: CsvCell[][] = [
    ["handle", "name", "email", "type", "batch", "admin", "hidden", "banned", "rating", "max_rating", "joined", "last_synced"],
  ];
  for (let page = 1; ; page++) {
    const { rows, pages } = await searchMembers({ ...filters, page });
    for (const m of rows) {
      rowsOut.push([
        m.cfHandle,
        m.name,
        m.email,
        m.kind,
        m.batch,
        m.isAdmin,
        m.hidden,
        m.banned,
        m.cfRating,
        m.cfMaxRating,
        m.createdAt,
        m.cfSyncedAt,
      ]);
    }
    if (page >= pages) break;
  }
  await logAdmin(admin, "members.export", null, `${rowsOut.length - 1} rows`);

  const filename = `pxl-arena-members-${new Date().toISOString().slice(0, 10)}.csv`;
  return csvResponse(filename, rowsOut, { bom: true, lineEnding: "\r\n" });
}
