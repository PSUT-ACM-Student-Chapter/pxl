import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, count, inArray, isNull } from "drizzle-orm";
import { db, hiitDays } from "@/db";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { getDiscordConfig, guildTextChannels } from "@/lib/discord";
import {
  canManageHiit,
  hasGlobalHiitManage,
  hiitEditionView,
  hiitMemberHandleSuggestions,
  listEditorInvitesByEdition,
  listEditorsByEdition,
  listSlotClaimsByEdition,
  manageableHiitEditions,
} from "@/lib/hiit";
import { addDays } from "@/lib/hiit-rules";
import { getNotifyConfig, previewScopeReach } from "@/lib/notify";
import { checkFeature } from "@/lib/policy";
import { dayKey } from "@/lib/scoring";
import { HiitWorkspace, type ManagedEditionSummary } from "./HiitWorkspace";

export const metadata: Metadata = { title: "Manage HIIT · PXL Arena" };

export default async function HiitManagePage({ searchParams }: PageProps<"/hiit/manage">) {
  const gate = await checkFeature("hiit");
  if (!gate.visible) return <FeatureUnavailable title="HIIT" decision={gate} />;

  const user = await requireUser();
  if (!(await canManageHiit(user))) notFound();

  const [sp, manageable, globalLead, now, notifyGlobal] = await Promise.all([
    searchParams,
    manageableHiitEditions(user),
    hasGlobalHiitManage(user),
    serverNow(),
    getNotifyConfig(),
  ]);

  const today = dayKey(new Date(now));
  const defaultEnd = addDays(today, 13);
  const editionIds = manageable.map((m) => m.edition.id);
  const requestedSlug = typeof sp.edition === "string" ? sp.edition : null;
  const selectedEntry = (requestedSlug ? manageable.find((m) => m.edition.slug === requestedSlug) : null) ?? manageable[0] ?? null;
  const selectedIsCoLead = selectedEntry?.role === "co_lead";

  // O(1) queries: only load full hiitEditionView / editors / invites / claims for the selected edition,
  // plus one grouped count query for the sidebar list so historical editions never exhaust the DB pool.
  const [dayCountRows, selectedView, editorsMap, invitesMap, claimsMap, memberSuggestions, memberReach, discordCfg] = await Promise.all([
    editionIds.length
      ? db
          .select({ editionId: hiitDays.editionId, n: count() })
          .from(hiitDays)
          .where(and(inArray(hiitDays.editionId, editionIds), isNull(hiitDays.deletedAt)))
          .groupBy(hiitDays.editionId)
      : Promise.resolve([]),
    selectedEntry ? hiitEditionView(selectedEntry.edition, user.id, { includeFuture: true, now: new Date(now) }) : Promise.resolve(null),
    selectedEntry ? listEditorsByEdition([selectedEntry.edition.id]) : Promise.resolve(new Map()),
    selectedEntry && selectedIsCoLead ? listEditorInvitesByEdition([selectedEntry.edition.id], new Date(now)) : Promise.resolve(new Map()),
    selectedEntry ? listSlotClaimsByEdition([selectedEntry.edition.id]) : Promise.resolve(new Map()),
    selectedIsCoLead ? hiitMemberHandleSuggestions(globalLead) : Promise.resolve([]),
    globalLead ? previewScopeReach("all", { category: "events" }) : Promise.resolve(null),
    globalLead || selectedIsCoLead ? getDiscordConfig().catch(() => null) : Promise.resolve(null),
  ]);

  const discordChannels =
    (globalLead || selectedIsCoLead) && discordCfg?.guildId
      ? (await guildTextChannels(discordCfg.guildId).catch(() => null))?.map((c) => ({ id: c.id, name: c.name })) ?? []
      : [];

  const countByEdition = new Map(dayCountRows.map((r) => [r.editionId, r.n]));
  const summaries: ManagedEditionSummary[] = manageable.map(({ edition, role }) => ({
    id: edition.id,
    slug: edition.slug,
    name: edition.name,
    startsOn: edition.startsOn,
    status: edition.status,
    role,
    filledCount: countByEdition.get(edition.id) ?? 0,
  }));

  const selectedManaged =
    selectedEntry && selectedView
      ? {
          edition: selectedEntry.edition,
          role: selectedEntry.role,
          days: selectedView.days,
          unlockedCount: selectedView.unlockedCount,
          leaderboardTotal: selectedView.leaderboard.length,
          leaderboardTop: selectedView.leaderboard.slice(0, 10),
          editors: editorsMap.get(selectedEntry.edition.id) ?? [],
          invites: selectedIsCoLead ? invitesMap.get(selectedEntry.edition.id) ?? [] : [],
          slotClaims: claimsMap.get(selectedEntry.edition.id) ?? [],
        }
      : null;

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="HIIT" decision={gate} />
      <PageHeader
        breadcrumbs={[
          { label: "HIIT", href: "/hiit" },
          { label: "Manage" },
        ]}
        title="Manage HIIT"
        subtitle="Schedule daily problem campaigns, collaborate across authors, and manage hints & editorials."
        actions={
          <>
            <ButtonLink href="/contest-mode?scope=global&title=HIIT+Session" variant="ghost" size="sm">
              ● IDE Contest Mode
            </ButtonLink>
            <ButtonLink href="/hiit" variant="secondary" size="sm">
              View Public Page ▶
            </ButtonLink>
          </>
        }
      />

      {summaries.length === 0 && !globalLead ? (
        <Card tone="default" padding="md">
          <p className="text-sm text-ink/80">
            You don&apos;t have any active HIIT editions assigned yet. Ask a HIIT Co-Lead for an invite link, or{" "}
            <Link href="/hiit" className="font-semibold text-acm-dark hover:underline">
              open the public HIIT page
            </Link>
            .
          </p>
        </Card>
      ) : (
        <HiitWorkspace
          editions={summaries}
          selected={selectedManaged}
          viewerUserId={user.id}
          canCreateEdition={globalLead}
          canLookupByEmail={globalLead}
          defaultStart={today}
          defaultEnd={defaultEnd}
          memberReach={memberReach}
          discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
          discordChannels={discordChannels}
          memberSuggestions={memberSuggestions}
        />
      )}
    </div>
  );
}
