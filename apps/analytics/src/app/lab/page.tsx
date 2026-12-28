import type { Metadata } from "next";
import Link from "next/link";
import { QueryLabClient } from "@/components/lab/QueryLabClient";
import { requireAnalyticsUser } from "@/lib/auth";
import { listAccessibleDashboards } from "@/lib/dashboards";
import { listRecentQueryAuditLog, listSavedQueries } from "@/lib/query-lab";

export const metadata: Metadata = {
  title: "Query Lab",
};

export default async function QueryLabPage() {
  const user = await requireAnalyticsUser("analytics.sql_lab");

  if (!user.access.featuresEnabled["analytics.sql_lab"]) {
    return (
      <div className="mx-auto max-w-lg py-14">
        <section className="panel p-6 text-center">
          <p className="kicker text-acm-dark">Policy Notice</p>
          <h1 className="mt-2 text-xl font-bold text-title">Query Lab is currently paused</h1>
          <p className="mt-2 text-xs leading-relaxed text-ink/80">
            An administrator has temporarily disabled the Query Lab feature in Arena Policy settings. Built-in and custom dashboards remain available.
          </p>
          <div className="mt-5">
            <Link href="/" className="btn text-xs">
              Back to Dashboards
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const [savedQueries, auditLog, dashboards] = await Promise.all([
    listSavedQueries(user),
    listRecentQueryAuditLog(user, 40),
    listAccessibleDashboards(user),
  ]);

  const editableDashboards = dashboards.filter((d) => d.canEdit);

  return (
    <QueryLabClient
      initialSavedQueries={savedQueries}
      initialAuditLog={auditLog}
      editableDashboards={editableDashboards}
    />
  );
}
