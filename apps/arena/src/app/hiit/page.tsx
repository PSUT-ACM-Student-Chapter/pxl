import type { Metadata } from "next";
import Link from "next/link";
import { FeatureReadOnlyBanner, FeatureUnavailable } from "@/components/FeatureGate";
import { Pxl } from "@/components/Pxl";
import { Window } from "@/components/Window";
import { currentUser } from "@/lib/auth";
import { allHiitEditions, canManageHiit, hiitEditionView } from "@/lib/hiit";
import { checkFeature } from "@/lib/policy";
import { rankInk } from "@/lib/scoring";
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
  const sp = await searchParams;
  const user = await currentUser();
  const manager = await canManageHiit(user);
  const editions = await allHiitEditions(manager);

  const requested = typeof sp.edition === "string" ? editions.find((e) => e.slug === sp.edition) : null;
  const edition = requested ?? editions.find((e) => e.status === "active") ?? editions[0] ?? null;
  const view = edition ? await hiitEditionView(edition, user?.id) : null;

  return (
    <div className="space-y-6">
      <FeatureReadOnlyBanner title="HIIT" decision={gate} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-end gap-4">
          <Pxl mood="happy" size={56} />
          <div>
            <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">
              🌙 {edition ? edition.name.toUpperCase() : "HIIT · QUESTION A DAY"}
            </h1>
            <p className="font-term text-xl text-acm-dark">
              &gt; {edition?.subtitle ?? "a question a day keeps the moon away."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!user && (
            <Link href="/login" className="btn btn-danger">
              SIGN IN TO JOIN ▶
            </Link>
          )}
          {manager && (
            <Link href="/hiit/manage" className="btn btn-ghost">
              ✎ MANAGE HIIT
            </Link>
          )}
        </div>
      </div>

      {editions.length > 1 && (
        <nav aria-label="HIIT editions" className="flex flex-wrap items-center gap-2">
          <span className="font-pixel text-[8px] text-ink/70">EDITIONS</span>
          {editions.map((e) => (
            <Link
              key={e.id}
              href={e.status === "active" ? "/hiit" : `/hiit?edition=${encodeURIComponent(e.slug)}`}
              aria-current={edition?.id === e.id ? "page" : undefined}
              className={`border-2 border-line px-2.5 py-1 text-xs font-semibold ${
                edition?.id === e.id ? "bg-acm text-white" : "bg-surface hover:bg-sky/60"
              }`}
            >
              {e.name}
              {e.status === "active" ? " · LIVE" : e.status === "draft" ? " · DRAFT" : ""}
            </Link>
          ))}
        </nav>
      )}

      {!edition || !view ? (
        <Window title="HIIT.EXE" tour="hiit-today">
          <div className="space-y-3">
            <p className="font-term text-xl text-ink/80">
              &gt; no HIIT edition is live right now. the next &ldquo;question a day keeps the moon away&rdquo; campaign will appear here!
            </p>
            {manager && (
              <Link href="/hiit/manage" className="btn">
                + CREATE FIRST EDITION
              </Link>
            )}
          </div>
        </Window>
      ) : (
        <>
          {edition.status === "draft" && (
            <p className="border-2 border-line bg-beige px-3 py-2 font-term text-lg">
              &gt; draft preview: only trainers and admins can see this edition until you set it Active.
            </p>
          )}

          {edition.description && <p className="text-sm leading-relaxed text-ink/85">{edition.description}</p>}

          {/* Personal stats strip for signed-in members */}
          {user && view.unlockedCount > 0 && (
            <div className="grid grid-cols-3 gap-3">
              <div className="border-2 border-line bg-surface p-3 text-center">
                <p className="font-pixel text-[8px] text-ink/70">SOLVED</p>
                <p className="mt-1 font-pixel text-base text-title">
                  {view.myStats.solved}/{view.unlockedCount}
                </p>
              </div>
              <div className="border-2 border-line bg-phosphor/25 p-3 text-center">
                <p className="font-pixel text-[8px] text-ink/70">ON TIME</p>
                <p className="mt-1 font-pixel text-base text-title">{view.myStats.onTime}</p>
              </div>
              <div className="border-2 border-line bg-amber/25 p-3 text-center">
                <p className="font-pixel text-[8px] text-ink/70">BEST STREAK</p>
                <p className="mt-1 font-pixel text-base text-title">🔥 {view.myStats.streak}d</p>
              </div>
            </div>
          )}

          <Window title={`${edition.slug.toUpperCase()}.HIIT · ${edition.startsOn} → ${edition.endsOn}`} tour="hiit-today">
            <HiitBoard
              days={view.days}
              today={view.today}
              signedIn={Boolean(user)}
              hasCfHandle={Boolean(user?.cfHandle)}
            />
          </Window>

          <Window title={`LEADERBOARD (${view.leaderboard.length})`} tour="hiit-board">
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
        </>
      )}
    </div>
  );
}
