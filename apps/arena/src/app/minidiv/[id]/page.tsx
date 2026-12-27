import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { currentUser } from "@/lib/auth";
import { canManageIdeContest, findSessionForTarget } from "@/lib/ide-contest";
import { minidivView, pollMinidiv } from "@/lib/minidiv";
import { currentPolicy } from "@/lib/policy";
import { cancel, forceStart, join, leave } from "../actions";
import { MinidivRoom } from "./MinidivRoom";

export default async function MinidivRoomPage({ params, searchParams }: PageProps<"/minidiv/[id]">) {
  const { id } = await params;
  const { e } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await currentUser();
  await pollMinidiv(id).catch(() => {});
  const [view, canProctor, contestSession, policy] = await Promise.all([
    minidivView(id, user?.id),
    canManageIdeContest(user),
    findSessionForTarget({ minidivId: id }),
    currentPolicy(),
  ]);
  if (!view) notFound();
  return (
    <div className="space-y-4">
      {typeof e === "string" && <Flash>{e}</Flash>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {contestSession && (
            <span className="inline-flex items-center gap-1.5 border-2 border-signal bg-signal/10 px-2.5 py-1 font-mono text-xs font-bold text-signal">
              ● IDE CONTEST MODE {contestSession.strictMode ? "· STRICT (PXL IDE FILE REQUIRED)" : ""}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link href={`/contests/${id}/stage`} className="chip">
            🎬 Stage Mode
          </Link>
          {user && (
            <a href="/api/ide/launch" target="_blank" rel="noreferrer" className="chip">
              Open PXL IDE (Verified) ↗
            </a>
          )}
          {contestSession && canProctor && (
            <Link href={`/contest-mode/${contestSession.id}`} className="chip">
              ● Contest Audit &amp; Replay
            </Link>
          )}
          {!contestSession && canProctor && (
            <Link
              href={`/contest-mode?scope=minidiv&minidiv=${encodeURIComponent(id)}&title=${encodeURIComponent(`Mini Div: ${view.title}`)}`}
              className="chip"
            >
              ● Start IDE Contest Mode
            </Link>
          )}
        </div>
      </div>
      <MinidivRoom initial={view} canJoin={Boolean(user?.cfHandle)} canStart={view.isHost || policy.can("club.games")} actions={{ join, leave, cancel, forceStart }} />
    </div>
  );
}
