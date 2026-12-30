import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Pxl } from "@pxl/ui/pxl";
import { Window } from "@pxl/ui/window";
import { ButtonLink, PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { canManageHiit, hiitEditionView, visibleHiitEditionsForUser } from "@/lib/hiit";
import { checkFeature } from "@/lib/policy";
import { rankInk } from "@/lib/scoring";
import { refreshMember } from "@/lib/sync";
import { currentZenPractice } from "@/lib/theme";
import { HiitBoard } from "./HiitBoard";

export const metadata: Metadata = {
  title: "HIIT · Question a Day · PXL Arena",
  description: "A question a day keeps the moon away — PSUT ACM's semesterly daily problem-solving campaign.",
};

/**
 * Public HIIT campaign page (viewable without logging in so it can be shared
 * on Discord / socials to promote the website). Supports ?edition=<slug>.
 */
export default async function HiitPage({ searchParams }: PageProps<"/hiit">) {
  const gate = await checkFeature("hiit");
  if (!gate.visible) return <FeatureUnavailable title="HIIT" decision={gate} />;
  const [sp, user, zenPractice, nowMs] = await Promise.all([searchParams, currentUser(), currentZenPractice(), serverNow()]);
  const [manager, editions] = await Promise.all([canManageHiit(user), visibleHiitEditionsForUser(user)]);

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

  const requested = typeof sp.edition === "string" ? editions.find((e) => e.slug === sp.edition) : null;
  const edition = requested ?? editions.find((e) => e.status === "active") ?? editions[0] ?? null;
  const view = edition ? await hiitEditionView(edition, user?.id) : null;

  return (
    <div className="space-y-6">
      <div data-focus-hide="true" className="space-y-6">
        <FeatureReadOnlyBanner title="HIIT" decision={gate} />
        <PageHeader
          icon={<Pxl mood="happy" size={56} />}
          title={edition ? `🌙 ${edition.name}` : "🌙 HIIT · Question a Day"}
          subtitle={edition?.subtitle ?? "A question a day keeps the moon away."}
          actions={
            <>
              {!user && (
                <ButtonLink href="/login" variant="primary" size="sm">
                  <span aria-hidden>▶</span> Sign in to join
                </ButtonLink>
              )}
              {manager && (
                <ButtonLink href="/hiit/manage" variant="secondary" size="sm">
                  <span aria-hidden>✎</span> Manage HIIT
                </ButtonLink>
              )}
            </>
          }
        />

        {editions.length > 1 && (
          <nav aria-label="HIIT editions" className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-[8px] text-ink/70">EDITIONS</span>
            {editions.map((e) => (
              <Link
                key={e.id}
                href={e.status === "active" ? "/hiit" : `/hiit?edition=${encodeURIComponent(e.slug)}`}
                aria-current={edition?.id === e.id ? "page" : undefined}
                className={`rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold transition-colors ${
                  edition?.id === e.id ? "border-line bg-acm text-white" : "border-line-soft bg-surface hover:border-line hover:bg-panel"
                }`}
              >
                {e.name}
                {e.status === "active" ? " · LIVE" : e.status === "draft" ? " · DRAFT" : ""}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {!edition || !view ? (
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
              <p className="border-2 border-line bg-beige px-3 py-2 font-term text-lg">
                &gt; draft preview: only trainers and admins can see this edition until you set it Active.
              </p>
            )}

            {edition.description && <p className="text-sm leading-relaxed text-ink/85">{edition.description}</p>}

            {/* Personal stats strip for signed-in members */}
            {user && view.unlockedCount > 0 && (
              <div className="grid grid-cols-3 gap-3">
                <div className="border-2 border-line-soft bg-surface p-3 text-center">
                  <p className="font-pixel text-[8px] text-ink/70">SOLVED</p>
                  <p className="mt-1 font-pixel text-base text-title">
                    {view.myStats.solved}/{view.unlockedCount}
                  </p>
                </div>
                <div className="border-2 border-line-soft bg-phosphor/20 p-3 text-center">
                  <p className="font-pixel text-[8px] text-ink/70">ON TIME</p>
                  <p className="mt-1 font-pixel text-base text-title">{view.myStats.onTime}</p>
                </div>
                <div className="border-2 border-line-soft bg-amber/20 p-3 text-center">
                  <p className="font-pixel text-[8px] text-ink/70">BEST STREAK</p>
                  <p className="mt-1 font-pixel text-base text-title">🔥 {view.myStats.streak}d</p>
                </div>
              </div>
            )}
          </div>

          <HiitBoard
            editionId={edition.id}
            editionName={edition.name}
            windowTitle={`${edition.name} · ${edition.startsOn} → ${edition.endsOn}`}
            days={view.days}
            today={view.today}
            signedIn={Boolean(user)}
            hasCfHandle={Boolean(user?.cfHandle)}
            defaultFocused={zenPractice}
          />

          <div data-focus-hide="true">
            <Window title={`Leaderboard (${view.leaderboard.length})`} tour="hiit-board">
              {view.leaderboard.length === 0 ? (
                <p className="font-term text-xl text-ink/70">&gt; nobody has solved a problem in this edition yet. be the first!</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[26rem] text-sm">
                    <thead>
                      <tr className="text-left font-pixel text-[8px] text-ink/70">
                        <th className="py-1.5 pr-2">#</th>
                        <th className="py-1.5 pr-2">MEMBER</th>
                        <th className="py-1.5 pr-2 text-right">ON TIME</th>
                        <th className="py-1.5 pr-2 text-right">UPSOLVED</th>
                        <th className="py-1.5 pr-2 text-right">TOTAL</th>
                        <th className="py-1.5 text-right">STREAK</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y-2 divide-ink/10">
                      {view.leaderboard.map((row, idx) => (
                        <tr key={row.userId} className={user?.id === row.userId ? "bg-sky/25" : ""}>
                          <td className="py-1.5 pr-2 font-pixel text-[9px] text-ink/70">{idx + 1}</td>
                          <td className="py-1.5 pr-2 font-semibold">
                            <Link href={`/u/${encodeURIComponent(row.handle)}`} className="hover:underline" style={{ color: rankInk(row.rating) }}>
                              {row.handle}
                            </Link>
                          </td>
                          <td className="py-1.5 pr-2 text-right font-term text-lg font-semibold">{row.onTime}</td>
                          <td className="py-1.5 pr-2 text-right font-term text-lg text-ink/75">{row.upsolved}</td>
                          <td className="py-1.5 pr-2 text-right font-term text-lg">{row.total}</td>
                          <td className="py-1.5 text-right font-term text-lg">🔥 {row.streak}d</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Window>
          </div>
        </>
      )}
    </div>
  );
}
