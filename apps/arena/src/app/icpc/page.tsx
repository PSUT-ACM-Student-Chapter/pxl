import type { Metadata } from "next";
import { ContestClassBadge } from "@/components/ArenaRatingUi";
import { dateTimeFmt } from "@/components/format";
import { ICPC_TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, Card, PageHeader, type BadgeTone } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { hasIcpcPermission, listIcpcContests } from "@/lib/icpc";
import { listSeatMapTemplates } from "@/lib/icpc-seat-map-store";
import { currentPolicy } from "@/lib/policy";
import { CreateContestForm } from "./CreateContestForm";
import { DomjudgeTab } from "./DomjudgeTab";
import { Pc2Tab } from "./Pc2Tab";
import { SeatMapsTab } from "./SeatMapsTab";

export const metadata: Metadata = { title: "ICPC Contests · PXL Arena" };

const STATUS_TONE: Record<string, BadgeTone> = {
  running: "live",
  scheduled: "info",
  draft: "neutral",
  ended: "warning",
  archived: "neutral",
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
    <div className="space-y-6">
      <PageHeader
        title="ICPC Contests"
        subtitle="Hosted ICPC team contests powered by PXL Native Judging, PXL IDE, live balloon queues, and optional DOMjudge / PC² backups."
        actions={canManage && tab === "contests" ? <CreateContestForm seatMapTemplates={seatMapTemplates} /> : undefined}
      />

      {showTabs && (
        <Tabs
          label="ICPC platform tabs"
          tabs={[
            {
              href: "/icpc",
              icon: ICPC_TABS.contests.icon,
              label: ICPC_TABS.contests.label,
              current: tab === "contests",
              count: contests.length > 0 ? contests.length : undefined,
            },
            ...(canManage
              ? [
                  {
                    href: "/icpc?tab=seat-maps",
                    icon: ICPC_TABS.seatMaps.icon,
                    label: ICPC_TABS.seatMaps.label,
                    current: tab === "seat-maps",
                    count: seatMapTemplates.length > 0 ? seatMapTemplates.length : undefined,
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
        <Card padding="none" className="space-y-2 p-6 text-center sm:p-8">
          <p className="font-pixel text-sm text-title">No ICPC contests yet</p>
          <p className="text-sm text-ink/75">
            {canManage
              ? "Create your first contest above to import teams, upload Polygon/ICPC problems, and print desk packets."
              : "Check back soon for upcoming chapter ICPC contests."}
          </p>
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {contests.map((c) => (
            <Card key={c.id} padding="md" className="flex flex-col justify-between gap-4 transition-colors hover:border-control">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={STATUS_TONE[c.status] ?? "neutral"} className="uppercase">
                      {c.status === "running" ? "● LIVE" : c.status}
                    </Badge>
                    {c.participantMode === "solo" && (
                      <ContestClassBadge contestClass={c.contestClass ?? "bo"} rated={c.arenaRated} />
                    )}
                  </div>
                  <span className="font-mono text-xs text-ink/65">
                    {c.registrationMode === "self_register" ? "Online Solo" : `/c/${c.shortCode}`} ·{" "}
                    {c.idePolicy === "strict_ide" ? "Strict IDE" : "Open IDE"}
                    {canManage && ` · ${c.judgeBackend === "native" ? "Native" : c.judgeBackend === "shadow" ? "Shadow" : "DOMjudge"}`}
                  </span>
                </div>
                <h2 className="font-pixel text-sm leading-snug text-title sm:text-base">{c.title}</h2>
                {c.description && <p className="text-sm text-ink/80">{c.description}</p>}
                <p className="font-mono text-xs text-ink/65">
                  {dateTimeFmt.format(c.startsAt)} → {dateTimeFmt.format(c.endsAt)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
                {c.participantMode === "solo" && c.registrationMode === "self_register" ? (
                  <ButtonLink href={`/icpc/${encodeURIComponent(c.slug)}`} variant="primary" size="sm">
                    {c.status === "ended" || c.status === "archived" ? "View results" : "Register / Enter"}
                  </ButtonLink>
                ) : (
                  <>
                    <ButtonLink href={`/c/${encodeURIComponent(c.shortCode)}`} variant="primary" size="sm">
                      Lab login
                    </ButtonLink>
                    <ButtonLink href={`/icpc/${encodeURIComponent(c.slug)}`} variant="secondary" size="sm">
                      Contest hub
                    </ButtonLink>
                  </>
                )}
                {canManage && (
                  <>
                    <ButtonLink href={`/icpc/${encodeURIComponent(c.slug)}/admin`} variant="ghost" size="sm">
                      Admin studio
                    </ButtonLink>
                    {c.registrationMode !== "self_register" && (
                      <ButtonLink href={`/icpc/${encodeURIComponent(c.slug)}/print`} variant="ghost" size="sm">
                        Print packets
                      </ButtonLink>
                    )}
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
