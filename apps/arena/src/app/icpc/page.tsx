import type { Metadata } from "next";
import { and, inArray, isNull, ne } from "drizzle-orm";
import { ContestClassBadge } from "@/components/ArenaRatingUi";
import { dateTimeFmt } from "@/components/format";
import { ICPC_TABS } from "@/components/sections";
import { Tabs } from "@/components/Tabs";
import { Badge, ButtonLink, Card, PageHeader, type BadgeTone } from "@/components/ui";
import { db, forms } from "@/db";
import { currentUser } from "@/lib/auth";
import { hasIcpcPermission, listIcpcContests } from "@/lib/icpc";
import { getUserRegisteredIcpcContestMap } from "@/lib/icpc-form-sync";
import {
  formatParticipantModeLabel,
  normalizeParticipantMode,
  normalizeRegistrationMode,
  supportsSoloSelfRegister,
} from "@/lib/icpc-registration";
import { listSeatMapTemplates } from "@/lib/icpc-seat-map-store";
import { currentPolicy } from "@/lib/policy";
import { contestMetaBadges } from "@/lib/contests-unified-rules";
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

  const sourceFormIds = Array.from(
    new Set(contests.map((c) => c.sourceFormId).filter((id): id is string => Boolean(id))),
  );
  const [registeredMap, linkedFormRows] =
    tab === "contests" && contests.length > 0
      ? await Promise.all([
          getUserRegisteredIcpcContestMap(
            user,
            contests.map((c) => c.id),
          ),
          sourceFormIds.length > 0
            ? db
                .select({ id: forms.id, slug: forms.slug, status: forms.status })
                .from(forms)
                .where(and(inArray(forms.id, sourceFormIds), isNull(forms.deletedAt), ne(forms.status, "draft")))
            : Promise.resolve([]),
        ])
      : [new Map(), []];
  const linkedFormById = new Map(linkedFormRows.map((f) => [f.id, f]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="ICPC Contests"
        subtitle="Hosted PSUT contests powered by PXL Native Judging, PXL IDE, live balloon queues, and optional DOMjudge / PC² backups."
        actions={
          <>
            <ButtonLink href="/contests?tab=club&kind=icpc" variant="ghost" size="sm">
              ← All Contests
            </ButtonLink>
            {canManage && tab === "contests" && (
              <CreateContestForm
                seatMapTemplates={seatMapTemplates}
                pastContests={allContests.slice(0, 20).map((c) => ({
                  id: c.id,
                  slug: c.slug,
                  title: c.title,
                  participantMode: normalizeParticipantMode(c.participantMode),
                  registrationMode: normalizeRegistrationMode(c.registrationMode),
                  durationHours: Math.max(
                    0.5,
                    (c.endsAt.getTime() - c.startsAt.getTime()) / 3_600_000,
                  ),
                  freezeMinutesBeforeEnd: c.freezeMinutesBeforeEnd,
                  idePolicy: c.idePolicy === "open_ide" ? "open_ide" : "strict_ide",
                  judgingMode:
                    c.judgingMode === "auto_manual" || c.judgingMode === "manual"
                      ? c.judgingMode
                      : "auto",
                  judgeBackend:
                    c.judgeBackend === "shadow" || c.judgeBackend === "domjudge"
                      ? c.judgeBackend
                      : "native",
                  arenaRated: c.arenaRated,
                  contestClass:
                    c.contestClass === "socks" ||
                    c.contestClass === "whiskers" ||
                    c.contestClass === "luna" ||
                    c.contestClass === "bo"
                      ? c.contestClass
                      : null,
                  deliveryMode: c.deliveryMode,
                  venue: c.venue ?? "",
                }))}
              />
            )}
          </>
        }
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
          {contests.map((c) => {
            const pMode = normalizeParticipantMode(c.participantMode);
            const rMode = normalizeRegistrationMode(c.registrationMode);
            const isOpenReg = rMode === "self_register";
            const isEnded = c.status === "ended" || c.status === "archived";
            const reg = registeredMap.get(c.id);
            const linkedForm = c.sourceFormId ? linkedFormById.get(c.sourceFormId) : undefined;
            const formIsOpen = Boolean(linkedForm && linkedForm.status === "open");
            const canRegisterNow =
              c.status !== "draft" &&
              !isEnded &&
              (formIsOpen || supportsSoloSelfRegister(pMode, rMode, Boolean(linkedForm)));
            const contestHubHref = `/icpc/${encodeURIComponent(c.slug)}`;
            const directRegisterHref =
              !reg && canRegisterNow && pMode === "team" && formIsOpen && linkedForm
                ? `/forms/${encodeURIComponent(linkedForm.slug)}`
                : contestHubHref;
            const metaBadges = contestMetaBadges("icpc", c.deliveryMode, c.venue, c.problemSource);

            return (
              <Card key={c.id} padding="md" className="flex flex-col justify-between gap-4 transition-colors hover:border-control">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={STATUS_TONE[c.status] ?? "neutral"} className="uppercase">
                        {c.status === "running" ? "● LIVE" : c.status}
                      </Badge>
                      <Badge tone="neutral">{formatParticipantModeLabel(pMode)}</Badge>
                      {metaBadges.map((b) => (
                        <Badge key={b.label} tone={b.tone}>
                          {b.label}
                        </Badge>
                      ))}
                      {pMode === "solo" && (
                        <ContestClassBadge contestClass={c.contestClass ?? "bo"} rated={c.arenaRated} />
                      )}
                      {reg && <Badge tone="success">Registered ✓</Badge>}
                    </div>
                    <span className="font-mono text-xs text-ink/65">
                      {isOpenReg ? "Open Reg" : `/c/${c.shortCode}`} ·{" "}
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
                  {isEnded ? (
                    <ButtonLink href={contestHubHref} variant="primary" size="sm">
                      View results
                    </ButtonLink>
                  ) : reg ? (
                    <ButtonLink href={contestHubHref} variant="primary" size="sm">
                      {c.status === "running" ? "Enter Contest" : "Contest hub"}
                    </ButtonLink>
                  ) : canRegisterNow ? (
                    <>
                      <ButtonLink href={directRegisterHref} variant="primary" size="sm">
                        Register
                      </ButtonLink>
                      {directRegisterHref !== contestHubHref && (
                        <ButtonLink href={contestHubHref} variant="secondary" size="sm">
                          Contest hub
                        </ButtonLink>
                      )}
                      {pMode !== "solo" && (
                        <ButtonLink href={`/c/${encodeURIComponent(c.shortCode)}`} variant="ghost" size="sm">
                          Lab login
                        </ButtonLink>
                      )}
                    </>
                  ) : (
                    <>
                      <ButtonLink href={`/c/${encodeURIComponent(c.shortCode)}`} variant="primary" size="sm">
                        Lab login
                      </ButtonLink>
                      <ButtonLink href={contestHubHref} variant="secondary" size="sm">
                        Contest hub
                      </ButtonLink>
                    </>
                  )}
                  {canManage && (
                    <>
                      <ButtonLink href={`/icpc/${encodeURIComponent(c.slug)}/admin`} variant="ghost" size="sm">
                        Admin studio
                      </ButtonLink>
                      {(pMode !== "solo" || !isOpenReg) && (
                        <ButtonLink href={`/icpc/${encodeURIComponent(c.slug)}/print`} variant="ghost" size="sm">
                          Print packets
                        </ButtonLink>
                      )}
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
