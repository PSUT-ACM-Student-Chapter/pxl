import type { Metadata } from "next";
import { after } from "next/server";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Pxl } from "@pxl/ui/pxl";
import { Window } from "@pxl/ui/window";
import { ButtonLink, Inset, PageHeader, StatusStrip } from "@/components/ui";
import { currentUser, isTestUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import {
  canManageHiit,
  hiitEditionView,
  hiitMemberHandleSuggestions,
  hiitMemberKindOptions,
  resolvePublicRefHandle,
  visibleHiitEditionsForUser,
} from "@/lib/hiit";
import { describeHiitAudience, hasHiitAudienceCriteria } from "@/lib/hiit-audience";
import { checkFeature } from "@/lib/policy";
import { refreshMember } from "@/lib/sync";
import { currentZenPractice } from "@/lib/theme";
import { HiitBoard } from "./HiitBoard";
import { HiitLeaderboards } from "./HiitLeaderboards";

export const metadata: Metadata = {
  title: "HIIT · Question a Day · PXL Arena",
  description: "A question a day keeps the moon away — PSUT ACM's semesterly daily problem-solving campaign.",
};

/**
 * Public HIIT campaign page (viewable without logging in so it can be shared
 * on Discord / socials to promote the website). Supports ?edition=<slug>&ref=<handle>.
 */
export default async function HiitPage({ searchParams }: PageProps<"/hiit">) {
  const gate = await checkFeature("hiit");
  if (!gate.visible) return <FeatureUnavailable title="HIIT" decision={gate} />;
  const [sp, user, zenPractice, nowMs] = await Promise.all([searchParams, currentUser(), currentZenPractice(), serverNow()]);
  const refRaw = typeof sp.ref === "string" ? sp.ref : null;
  const [manager, editions, refHandle] = await Promise.all([
    canManageHiit(user),
    visibleHiitEditionsForUser(user),
    resolvePublicRefHandle(refRaw),
  ]);

  // Silent background user.status sync on /hiit visit when stale (>2 min).
  // Gym/Group contest.status fallback stays strictly on the explicit "CHECK SOLVES ON CF" button
  // so daily-drop read traffic never floods Arena's shared 2.1s CF API queue.
  if (user?.cfHandle && !user.testExpiresAt) {
    const staleMs = 2 * 60_000;
    const isStale = !user.cfSyncedAt || nowMs - user.cfSyncedAt.getTime() > staleMs;
    if (isStale) {
      const uid = user.id;
      after(async () => {
        try {
          await refreshMember(uid, staleMs);
        } catch {
          // Best-effort background sync; never block or fail page render.
        }
      });
    }
  }

  // `?edition=` can open any edition this viewer may see (incl. link-only ones); the default is the newest
  // listed live edition that is fully open to them.
  const requested = typeof sp.edition === "string" ? editions.find((e) => e.slug === sp.edition) : null;
  const listedOpen = editions.filter((e) => e.listed && e.access === "open");
  const edition =
    requested ??
    listedOpen.find((e) => e.status === "active") ??
    listedOpen[0] ??
    editions.find((e) => e.listed && e.status === "active") ?? // a live "🔒 For …" teaser beats an empty page
    null;
  const isOpen = edition?.access === "open";
  const navEditions = editions.filter((e) => e.listed || e.id === edition?.id);
  const cleanRef = refHandle && user?.cfHandle?.toLowerCase() !== refHandle.toLowerCase() ? refHandle : null;

  const [view, handleRows, kindOptions] = await Promise.all([
    edition && isOpen ? hiitEditionView(edition, user?.id, { now: new Date(nowMs) }) : Promise.resolve(null),
    edition && isOpen && edition.status === "active" && user && !isTestUser(user) && gate.writable
      ? hiitMemberHandleSuggestions(false)
      : Promise.resolve([]),
    edition && !isOpen && edition.audience.memberKinds?.length ? hiitMemberKindOptions() : Promise.resolve([]),
  ]);
  // Teaser copy for locked editions; hand-picked people are never counted or named.
  const lockedFor =
    edition && !isOpen
      ? hasHiitAudienceCriteria(edition.audience)
        ? describeHiitAudience(edition.audience, new Map(kindOptions.map((k) => [k.slug, k.label])), 0)
        : "Invite only"
      : null;

  const myHandleLower = user?.cfHandle?.toLowerCase() ?? null;
  const memberHandles = handleRows
    .map((h) => h.handle)
    .filter((h) => !myHandleLower || h.toLowerCase() !== myHandleLower);

  const nextParams = new URLSearchParams();
  if (edition && edition.status !== "active") nextParams.set("edition", edition.slug);
  else if (edition && requested) nextParams.set("edition", edition.slug);
  if (cleanRef) nextParams.set("ref", cleanRef);
  const nextQuery = nextParams.toString();
  const loginHref = `/login?next=${encodeURIComponent(nextQuery ? `/hiit?${nextQuery}` : "/hiit")}`;

  return (
    <div className="space-y-6">
      <div data-focus-hide="true" className="space-y-5">
        <FeatureReadOnlyBanner title="HIIT" decision={gate} />
        <PageHeader
          icon={<Pxl mood="happy" size={56} />}
          title={edition ? `🌙 ${edition.name}` : "🌙 HIIT · Question a Day"}
          subtitle={edition?.subtitle ?? "A question a day keeps the moon away."}
          actions={
            <>
              {!user && (
                <ButtonLink href={loginHref} variant="primary" size="sm">
                  <span aria-hidden>▶</span> Sign in to join
                </ButtonLink>
              )}
              {manager && (
                <ButtonLink href={edition ? `/hiit/manage?edition=${encodeURIComponent(edition.slug)}` : "/hiit/manage"} variant="secondary" size="sm">
                  <span aria-hidden>✎</span> Manage HIIT
                </ButtonLink>
              )}
            </>
          }
        />

        {navEditions.length > 1 && (
          <nav aria-label="HIIT editions" className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-[8px] text-ink/70">EDITIONS</span>
            {navEditions.map((e) => (
              <ButtonLink
                key={e.id}
                href={`/hiit?edition=${encodeURIComponent(e.slug)}`}
                aria-current={edition?.id === e.id ? "page" : undefined}
                variant={edition?.id === e.id ? "primary" : "secondary"}
                size="sm"
              >
                {e.access === "locked" && (
                  <>
                    <span aria-hidden>🔒 </span>
                    <span className="sr-only">Locked: </span>
                  </>
                )}
                {e.name}
                {e.status === "active" ? " · LIVE" : e.status === "draft" ? " · DRAFT" : ""}
              </ButtonLink>
            ))}
          </nav>
        )}
      </div>

      {edition && lockedFor ? (
        <Window title="HIIT Campaign" tour="hiit-today">
          <div className="space-y-3">
            <p className="font-term text-xl text-ink/80">
              <span aria-hidden>🔒 </span>This campaign is for: <strong>{lockedFor}</strong>
            </p>
            {edition.description && <p className="text-sm leading-relaxed text-ink/85">{edition.description}</p>}
            {!user ? (
              <ButtonLink href={loginHref} variant="primary" size="sm">
                <span aria-hidden>▶</span> Sign in to check if you qualify
              </ButtonLink>
            ) : (
              <p className="text-sm text-ink/70">This one isn&apos;t open to you. Ask a HIIT organizer if you think you should be in.</p>
            )}
          </div>
        </Window>
      ) : !edition || !view ? (
        <Window title="HIIT Campaign" tour="hiit-today">
          <div className="space-y-3">
            <p className="font-term text-xl text-ink/80">
              &gt; no HIIT edition is live right now. the next &ldquo;question a day keeps the moon away&rdquo; campaign will appear here!
            </p>
            {manager && (
              <ButtonLink href="/hiit/manage" variant="primary" size="sm">
                + Create first edition
              </ButtonLink>
            )}
          </div>
        </Window>
      ) : (
        <>
          <div data-focus-hide="true" className="space-y-4">
            {edition.status === "draft" && (
              <Inset tone="warning" className="text-sm">
                Draft preview: only authorized HIIT editors, trainers, and admins can see this edition until it is set Active.
              </Inset>
            )}

            {edition.description && <p className="text-sm leading-relaxed text-ink/85">{edition.description}</p>}

            {/* Clean public community insights strip */}
            {view.unlockedCount > 0 && (
              <StatusStrip
                items={[
                  { label: "Participants", value: view.communityInsights.participants, tone: "neutral" },
                  {
                    label: edition.status === "active" ? "Solved today" : "Latest day solves",
                    value: view.communityInsights.todaySolvers,
                    tone: view.communityInsights.todaySolvers > 0 ? "ok" : "neutral",
                  },
                  {
                    label: "On-time rate",
                    value: view.communityInsights.totalSolves > 0 ? `${view.communityInsights.onTimePct}%` : "—",
                    tone: view.communityInsights.totalSolves > 0 && view.communityInsights.onTimePct >= 60 ? "ok" : "neutral",
                  },
                  { label: "Total solves", value: view.communityInsights.totalSolves, tone: "neutral" },
                ]}
              />
            )}
          </div>

          <HiitBoard
            key={edition.id}
            editionId={edition.id}
            editionSlug={edition.slug}
            editionName={edition.name}
            editionStatus={edition.status}
            startsOn={edition.startsOn}
            endsOn={edition.endsOn}
            unlockTime={edition.unlockTime}
            windowTitle={`${edition.name} · ${edition.startsOn} → ${edition.endsOn}`}
            days={view.days}
            initialNowMs={nowMs}
            signedIn={Boolean(user)}
            isTestUser={Boolean(user && isTestUser(user))}
            readOnly={!gate.writable}
            loginHref={loginHref}
            hasCfHandle={Boolean(user?.cfHandle)}
            myHandle={user?.cfHandle ?? null}
            viewerId={user?.id ?? null}
            viewerBatch={user?.batch ?? null}
            joined={view.joined}
            invitedByHandle={view.invitedByHandle}
            refHandle={cleanRef}
            myStats={view.myStats}
            unlockedCount={view.unlockedCount}
            totalSlots={view.totalSlots}
            todaySolvers={view.todaySolvers}
            todaySolversTotal={view.todaySolversTotal}
            latestUnlockedDayNumber={view.latestUnlockedDayNumber}
            memberHandles={memberHandles}
            defaultFocused={zenPractice}
          />

          <div data-focus-hide="true">
            <Window title={`Leaderboard (${view.leaderboard.length})`} tour="hiit-board">
              <HiitLeaderboards
                leaderboard={view.leaderboard}
                batchLeaderboard={view.batchLeaderboard}
                todaySolvers={view.todaySolvers}
                todaySolversTotal={view.todaySolversTotal}
                latestDayNumber={view.latestUnlockedDayNumber}
                viewerId={user?.id ?? null}
                viewerBatch={user?.batch ?? null}
              />
            </Window>
          </div>
        </>
      )}
    </div>
  );
}
