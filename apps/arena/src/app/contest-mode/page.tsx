import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { canManageIdeContest, contestFormOptions, listContestSessions } from "@/lib/ide-contest";
import { ContestModeWorkspace } from "./ContestModeWorkspace";

export const metadata: Metadata = { title: "IDE Contest Mode · PXL Arena" };

export default async function ContestModePage({ searchParams }: PageProps<"/contest-mode">) {
  const user = await requireUser();
  if (!(await canManageIdeContest(user))) notFound();

  const params = await searchParams;
  const [sessions, options, nowMs] = await Promise.all([listContestSessions(user), contestFormOptions(user), serverNow()]);

  const scopeParam = typeof params.scope === "string" && ["global", "users", "track", "minidiv"].includes(params.scope)
    ? (params.scope as "global" | "users" | "track" | "minidiv")
    : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-term text-lg text-ink/70">PXL IDE / PROCTORING</p>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">IDE CONTEST MODE</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; monitor targeted students in PXL IDE, lock file uploads, and review color-coded audits (live or archived).
          </p>
        </div>
        <a href="/api/ide/launch" target="_blank" rel="noreferrer" className="btn btn-ghost">
          OPEN PXL IDE ↗
        </a>
      </div>

      <ContestModeWorkspace
        sessions={sessions.map((s) => ({
          ...s,
          startsAt: s.startsAt.toISOString(),
          endsAt: s.endsAt.toISOString(),
          archivedAt: s.archivedAt?.toISOString() ?? null,
        }))}
        options={options}
        prefill={{
          scope: scopeParam,
          title: typeof params.title === "string" ? params.title : undefined,
          track: typeof params.track === "string" ? params.track : undefined,
          minidiv: typeof params.minidiv === "string" ? params.minidiv : undefined,
        }}
        nowMs={nowMs}
      />
    </div>
  );
}
