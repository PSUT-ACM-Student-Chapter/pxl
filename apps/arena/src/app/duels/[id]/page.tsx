import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { requireUser } from "@/lib/auth";
import { duelView, pollDuel } from "@/lib/duels";
import { canManageIdeContest, findSessionForTarget } from "@/lib/ide-contest";
import { acceptDuel, cancelDuel, declineDuel, resignDuel } from "../actions";
import { LiveDuel } from "./LiveDuel";

export default async function DuelPage({ params, searchParams }: PageProps<"/duels/[id]">) {
  const me = await requireUser();
  const { id } = await params;
  const { e, unrated } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  await pollDuel(id).catch(() => {});
  const [view, canProctor, contestSession] = await Promise.all([
    duelView(id, me.id),
    canManageIdeContest(me),
    findSessionForTarget({ duelId: id }),
  ]);
  if (!view) notFound();
  const side = view.sides.a.id === me.id ? "a" : view.sides.b.id === me.id ? "b" : null;
  const isHost = Boolean(view.host && view.host.id === me.id);

  return (
    <div className="space-y-4">
      {typeof e === "string" && <Flash>{e}</Flash>}
      {unrated && (
        <Flash kind="info">
          {view.blind
            ? "Those players already had 3 rated duels this week, so this one is unrated."
            : "You've already had 3 rated duels with this opponent this week, so this one is unrated."}
        </Flash>
      )}
      <div
        data-focus-hide={contestSession ? undefined : "true"}
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div>
          {contestSession && (
            <span className="inline-flex items-center gap-1.5 border-2 border-signal bg-signal/10 px-2.5 py-1 font-mono text-xs font-bold text-signal">
              ● IDE CONTEST MODE {contestSession.strictMode ? "· STRICT (PXL IDE FILE REQUIRED)" : ""}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <a href="/api/ide/launch" target="_blank" rel="noreferrer" className="chip">
            Open PXL IDE (Verified) ↗
          </a>
          {contestSession && canProctor && (
            <Link href={`/contest-mode/${contestSession.id}`} data-focus-hide="true" className="chip">
              ● Contest Audit &amp; Replay
            </Link>
          )}
        </div>
      </div>
      <LiveDuel
        initial={view}
        me={side}
        isHost={isHost}
        actions={{ accept: acceptDuel, decline: declineDuel, cancel: cancelDuel, resign: resignDuel }}
      />
    </div>
  );
}
