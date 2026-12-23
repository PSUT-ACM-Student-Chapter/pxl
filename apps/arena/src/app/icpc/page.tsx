import type { Metadata } from "next";
import Link from "next/link";
import { dateTimeFmt } from "@/components/format";
import { ICPC_TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { currentUser } from "@/lib/auth";
import { hasIcpcPermission, listIcpcContests } from "@/lib/icpc";
import { listSeatMapTemplates } from "@/lib/icpc-seat-map-store";
import { currentPolicy } from "@/lib/policy";
import { CreateContestForm } from "./CreateContestForm";
import { DomjudgeTab } from "./DomjudgeTab";
import { Pc2Tab } from "./Pc2Tab";
import { SeatMapsTab } from "./SeatMapsTab";

export const metadata: Metadata = { title: "ICPC Contests · PXL Arena" };

const STATUS_STYLE: Record<string, string> = {
  running: "bg-phosphor text-console border-line",
  scheduled: "bg-sky text-ink border-line",
  draft: "bg-surface text-ink/70 border-line/50",
  ended: "bg-panel text-ink/80 border-line/50",
  archived: "bg-panel text-ink/50 border-line/30",
};

export default async function IcpcDirectoryPage({ searchParams }: PageProps<"/icpc">) {
  const [user, policy, allContests, sp] = await Promise.all([
    currentUser(),
    currentPolicy(),
    listIcpcContests(),
    searchParams,
  ]);
  const canManage = await hasIcpcPermission(user, "icpc.manage");
  const canManagePolicy = policy.can("policy.manage");
  const canAccessDomjudge = policy.can("judge.access") || canManagePolicy;
  const seatMapTemplates = canManage ? await listSeatMapTemplates() : [];

  const str = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");
  const rawTab = str(sp.tab);
  const tab =
    canAccessDomjudge && rawTab === "domjudge"
      ? "domjudge"
      : canAccessDomjudge && rawTab === "pc2"
        ? "pc2"
        : canManage && rawTab === "seat-maps"
          ? "seat-maps"
          : "contests";
  const err = str(sp.err) || undefined;
  const contests = canManage ? allContests : allContests.filter((c) => c.status !== "draft");
  const showTabs = canManage || canAccessDomjudge;

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="font-term text-base uppercase tracking-wider text-ink/70">PXL ARENA / ICPC PLATFORM</p>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">ICPC CONTESTS</h1>
            <p className="font-term text-lg text-acm-dark">
              &gt; hosted ICPC team contests powered by PXL Native Judging, PXL IDE, live balloon queues, and optional DOMjudge / PC² backups.
            </p>
          </div>
          {canManage && tab === "contests" && (
            <CreateContestForm seatMapTemplates={seatMapTemplates} />
          )}
        </div>

        {showTabs && (
          <Tabs
            label="ICPC platform tabs"
            tabs={[
              {
                href: "/icpc",
                icon: ICPC_TABS.contests.icon,
                label: ICPC_TABS.contests.label,
                current: tab === "contests",
              },
              ...(canManage
                ? [
                    {
                      href: "/icpc?tab=seat-maps",
                      icon: ICPC_TABS.seatMaps.icon,
                      label: `${ICPC_TABS.seatMaps.label}${seatMapTemplates.length > 0 ? ` (${seatMapTemplates.length})` : ""}`,
                      current: tab === "seat-maps",
                    },
                  ]
                : []),
              ...(canAccessDomjudge
                ? [
                    {
                      href: "/icpc?tab=domjudge",
                      icon: ICPC_TABS.domjudge.icon,
                      label: ICPC_TABS.domjudge.label,
                      current: tab === "domjudge",
                    },
                    {
                      href: "/icpc?tab=pc2",
                      icon: ICPC_TABS.pc2.icon,
                      label: ICPC_TABS.pc2.label,
                      current: tab === "pc2",
                    },
                  ]
                : []),
            ]}
          />
        )}
      </div>

      {tab === "domjudge" ? (
        <DomjudgeTab
          canManagePolicy={canManagePolicy}
          canManage={canManage}
          contests={
            canManage
              ? allContests.map((c) => ({
                  slug: c.slug,
                  title: c.title,
                  status: c.status,
                  judgeBackend: c.judgeBackend,
                  domjudgeContestId: c.domjudgeContestId,
                }))
              : []
          }
          err={err}
        />
      ) : tab === "pc2" ? (
        <Pc2Tab
          canManage={canManage || canManagePolicy}
          contests={
            canManage || canManagePolicy
              ? allContests.map((c) => ({ slug: c.slug, title: c.title, status: c.status }))
              : []
          }
        />
      ) : tab === "seat-maps" ? (
        <SeatMapsTab templates={seatMapTemplates} />
      ) : contests.length === 0 ? (
        <div className="border-2 border-line bg-panel p-8 text-center space-y-2">
          <p className="font-pixel text-sm text-title">NO ICPC CONTESTS YET</p>
          <p className="font-term text-base text-ink/70">
            {canManage
              ? "Create your first contest above to import teams, upload Polygon/ICPC problems, and print desk packets."
              : "Check back soon for upcoming chapter ICPC contests."}
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {contests.map((c) => (
            <div key={c.id} className="border-2 border-line bg-panel p-5 shadow-hard flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`border px-2 py-0.5 font-mono text-xs font-bold uppercase ${STATUS_STYLE[c.status] ?? ""}`}>
                    {c.status}
                  </span>
                  <span className="font-mono text-xs text-ink/60">
                    /c/{c.shortCode} · {c.idePolicy === "strict_ide" ? "Strict IDE" : "Open IDE"}
                    {canManage && ` · ${c.judgeBackend === "native" ? "Native" : c.judgeBackend === "shadow" ? "Shadow" : "DOMjudge"}`}
                  </span>
                </div>
                <h2 className="font-pixel text-base leading-snug text-title">{c.title}</h2>
                {c.description && <p className="font-term text-base text-ink/75">{c.description}</p>}
                <p className="font-term text-sm text-ink/65">
                  {dateTimeFmt.format(c.startsAt)} → {dateTimeFmt.format(c.endsAt)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line/30 pt-3">
                <Link href={`/c/${c.shortCode}`} className="btn btn-primary text-xs">
                  LAB LOGIN
                </Link>
                <Link href={`/icpc/${c.slug}`} className="btn btn-ghost text-xs">
                  CONTEST HUB
                </Link>
                {canManage && (
                  <>
                    <Link href={`/icpc/${c.slug}/admin`} className="btn btn-ghost text-xs">
                      ADMIN STUDIO
                    </Link>
                    <Link href={`/icpc/${c.slug}/print`} className="btn btn-ghost text-xs">
                      PRINT PACKETS
                    </Link>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
