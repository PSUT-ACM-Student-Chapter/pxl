import Link from "next/link";
import { notFound } from "next/navigation";
import { Flash } from "@/components/Flash";
import { currentUser } from "@/lib/auth";
import { canManageVaultFromPolicy, canUsePolygonFromPolicy } from "@/lib/contest-policy-rules";
import { canManageIdeContest, findSessionForTarget } from "@/lib/ide-contest";
import { minidivView, pollMinidiv } from "@/lib/minidiv";
import { currentPolicy } from "@/lib/policy";
import { listNativeVaultPolygonProblems } from "@/lib/problem-vault";
import { cancel, forceStart, join, leave, submitMinidivCodeAction, updateMinidivProblemsAction } from "../actions";
import { MinidivRoom } from "./MinidivRoom";

export default async function MinidivRoomPage({ params, searchParams }: PageProps<"/minidiv/[id]">) {
  const { id } = await params;
  const { e } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await currentUser();
  const preloaded = await pollMinidiv(id).catch(() => null);
  const [view, canProctor, contestSession, policy] = await Promise.all([
    minidivView(id, user?.id, preloaded),
    canManageIdeContest(user),
    findSessionForTarget({ minidivId: id }),
    currentPolicy(),
  ]);
  if (!view) notFound();

  const canUsePolygon = Boolean(user && canUsePolygonFromPolicy(policy.can));
  const canManageVault = Boolean(user && canManageVaultFromPolicy(policy.can));
  const canEditPolygon = Boolean(
    view.problemSource === "polygon" && view.status === "lobby" && view.isHost && canUsePolygon,
  );
  const attachedVaultIds = view.hostLobbyProblems
    .map((p) => p.vaultProblemId)
    .filter((vid): vid is string => typeof vid === "string" && vid.length > 0);
  const vaultPolygonProblems = canEditPolygon
    ? await listNativeVaultPolygonProblems(80, attachedVaultIds).catch(() => [])
    : [];
  const canJoin = view.problemSource === "polygon" ? Boolean(user) : Boolean(user?.cfHandle);

  return (
    <div className="space-y-4">
      {typeof e === "string" && <Flash>{e}</Flash>}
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
          <Link href={`/contests/${id}/stage`} data-focus-hide="true" className="chip">
            🎬 Stage Mode
          </Link>
          {user && (
            <a href="/api/ide/launch" target="_blank" rel="noreferrer" className="chip">
              Open PXL IDE (Verified) ↗
            </a>
          )}
          {contestSession && canProctor && (
            <Link href={`/contest-mode/${contestSession.id}`} data-focus-hide="true" className="chip">
              ● Contest Audit &amp; Replay
            </Link>
          )}
          {!contestSession && canProctor && (
            <Link
              href={`/contest-mode?scope=minidiv&minidiv=${encodeURIComponent(id)}&title=${encodeURIComponent(`Mini Div: ${view.title}`)}`}
              data-focus-hide="true"
              className="chip"
            >
              ● Start IDE Contest Mode
            </Link>
          )}
        </div>
      </div>
      <MinidivRoom
        initial={view}
        viewerId={user?.id ?? null}
        canJoin={canJoin}
        canStart={view.isHost || policy.can("club.games")}
        canEditPolygon={canEditPolygon}
        canManageVault={canManageVault}
        vaultPolygonProblems={vaultPolygonProblems}
        actions={{
          join,
          leave,
          cancel,
          forceStart,
          updateProblems: updateMinidivProblemsAction,
          submitCode: submitMinidivCodeAction,
        }}
      />
    </div>
  );
}
