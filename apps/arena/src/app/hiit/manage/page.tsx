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
  hiitAudienceHandles,
  hiitEditionView,
  hiitMemberHandleSuggestions,
  hiitMemberKindOptions,
  listEditorInvitesByEdition,
  listEditorsByEdition,
  listSlotClaimsByEdition,
  manageableHiitEditions,
} from "@/lib/hiit";
import { addDays } from "@/lib/hiit-rules";
import { loadHiitEditionAnalytics } from "@/lib/hiit-analytics";
import { getNotifyConfig, previewScopeReach } from "@/lib/notify";
import { checkFeature, policyForUser } from "@/lib/policy";
import { dayKey } from "@/lib/scoring";
import { resolveAnalyticsSsoOrigin } from "@/lib/sso";
import { HiitWorkspace, type ManagedEditionSummary } from "./HiitWorkspace";

export const metadata: Metadata = { title: "Manage HIIT · PXL Arena" };

export default async function HiitManagePage({ searchParams }: PageProps<"/hiit/manage">) {
  const gate = await checkFeature("hiit");
  if (!gate.visible) return <FeatureUnavailable title="HIIT" decision={gate} />;

  const user = await requireUser();
  if (!(await canManageHiit(user))) notFound();

  const [sp, manageable, globalLead, now, notifyGlobal, viewerPolicy] = await Promise.all([
    searchParams,
    manageableHiitEditions(user),
    hasGlobalHiitManage(user),
    serverNow(),
    getNotifyConfig(),
    policyForUser(user),
  ]);

  const today = dayKey(new Date(now));
  const defaultEnd = addDays(today, 13);
  const editionIds = manageable.map((m) => m.edition.id);
  const requestedSlug = typeof sp.edition === "string" ? sp.edition : null;
  const selectedEntry = (requestedSlug ? manageable.find((m) => m.edition.slug === requestedSlug) : null) ?? manageable[0] ?? null;
  const selectedIsCoLead = selectedEntry?.role === "co_lead";
  const canViewAdminGrowth = viewerPolicy.can("admin.overview");
  const analyticsStudioUrl = canViewAdminGrowth ? resolveAnalyticsSsoOrigin(null) : null;

  // O(1) queries in two calm waves so a cache miss never saturates the Postgres pool:
  // Wave 1 loads the workspace view, counts, editors, invites, claims, and Discord config;
  // Wave 2 loads the 120s-cached edition analytics and optional Discord channel list.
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

  const [selectedAnalytics, discordChannels, memberKinds, audiencePeople] = await Promise.all([
    selectedEntry ? loadHiitEditionAnalytics(selectedEntry.edition.id) : Promise.resolve(null),
    (globalLead || selectedIsCoLead) && discordCfg?.guildId
      ? guildTextChannels(discordCfg.guildId)
          .then((list) => list?.map((c) => ({ id: c.id, name: c.name })) ?? [])
          .catch(() => [])
      : Promise.resolve([]),
    globalLead || selectedIsCoLead ? hiitMemberKindOptions() : Promise.resolve([]),
    selectedEntry && selectedIsCoLead ? hiitAudienceHandles(selectedEntry.edition) : Promise.resolve({ handles: [], keepIds: [] }),
  ]);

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
    selectedEntry && selectedView && selectedAnalytics
      ? {
          edition: selectedEntry.edition,
          role: selectedEntry.role,
          days: selectedView.days,
          unlockedCount: selectedView.unlockedCount,
          leaderboardTotal: selectedView.leaderboard.length,
          leaderboardTop: selectedView.leaderboard.slice(0, 10),
          analytics: selectedAnalytics,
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
        subtitle="Schedule daily problem campaigns, collaborate across authors, and evaluate solver & IDE analytics."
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
          canViewAdminGrowth={canViewAdminGrowth}
          analyticsStudioUrl={analyticsStudioUrl}
          defaultStart={today}
          defaultEnd={defaultEnd}
          memberReach={memberReach}
          discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
          discordChannels={discordChannels}
          memberSuggestions={memberSuggestions}
          memberKinds={memberKinds}
          audiencePeople={audiencePeople}
        />
      )}
    </div>
  );
}
