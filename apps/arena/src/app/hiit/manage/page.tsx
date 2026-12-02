import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { allHiitEditions, canManageHiit, hiitEditionView } from "@/lib/hiit";
import { addDays } from "@/lib/hiit-rules";
import { getNotifyConfig, previewScopeReach } from "@/lib/notify";
import { dayKey } from "@/lib/scoring";
import { HiitWorkspace } from "./HiitWorkspace";

export const metadata: Metadata = { title: "Manage HIIT · PXL Arena" };

export default async function HiitManagePage() {
  const user = await requireUser();
  if (!(await canManageHiit(user))) notFound();

  const [editions, now, memberReach, notifyGlobal] = await Promise.all([
    allHiitEditions(true),
    serverNow(),
    previewScopeReach("all", { category: "events" }),
    getNotifyConfig(),
  ]);
  const today = dayKey(new Date(now));
  const defaultEnd = addDays(today, 13);

  const managed = await Promise.all(
    editions.map(async (e) => {
      const view = await hiitEditionView(e, user.id, { includeFuture: true });
      return {
        edition: e,
        days: view.days,
        unlockedCount: view.unlockedCount,
        leaderboard: view.leaderboard,
      };
    }),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-term text-lg text-ink/70">
            <Link href="/hiit" className="hover:underline">HIIT</Link> / MANAGE
          </p>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">MANAGE HIIT</h1>
          <p className="font-term text-xl text-acm-dark">
            &gt; schedule &ldquo;a question a day keeps the moon away&rdquo; campaigns, reorder days, and write hints &amp; editorials.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/contest-mode?scope=global&title=HIIT+Session" className="btn btn-ghost">● IDE CONTEST MODE</Link>
          <Link href="/hiit" className="btn btn-ghost">VIEW PUBLIC PAGE ▶</Link>
        </div>
      </div>

      <HiitWorkspace
        editions={managed}
        defaultStart={today}
        defaultEnd={defaultEnd}
        memberReach={memberReach}
        discordInviteUrl={notifyGlobal.discordInviteUrl ?? null}
      />
    </div>
  );
}
