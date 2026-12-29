import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Pxl } from "@/components/Pxl";
import { ButtonLink, PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { serverNow } from "@/lib/clock";
import { canDownloadVaultStatement, getTournamentMatchRoom } from "@/lib/problem-vault";
import { normalizeTierConfig, tierLabelFor } from "@/lib/tournament-engine";
import { canManageTournament } from "@/lib/tournaments";
import { MatchRoomClient } from "./MatchRoomClient";

export const metadata: Metadata = { title: "Match Room · PXL Arena" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TournamentMatchPage({
  params,
}: {
  params: Promise<{ id: string; matchId: string }>;
}) {
  const { id, matchId } = await params;
  if (!UUID_RE.test(id) || !UUID_RE.test(matchId)) notFound();

  const [user, nowMs] = await Promise.all([currentUser(), serverNow()]);
  const isManager = user ? await canManageTournament(id, user) : false;
  const room = await getTournamentMatchRoom(matchId, user ? { id: user.id, isManager } : null);
  if (!room || room.tournament.id !== id) notFound();

  const isPlayer = room.isViewerPlayer;
  const canDownloadStatement = Boolean(
    room.problem?.hasStatementPdf &&
      room.problem.vaultProblemId &&
      user &&
      (await canDownloadVaultStatement(room.problem.vaultProblemId, user)),
  );
  const tierCfg = normalizeTierConfig(room.tournament.tierConfig);
  const showDifficulty = tierCfg.publicVisible || isManager || tierCfg.problemRule !== "tier_matrix";
  const difficulty = showDifficulty ? room.match.difficulty : null;
  const difficultyLabel = difficulty ? tierLabelFor(difficulty, tierCfg) : null;

  return (
    <div className="space-y-6">
      <div data-focus-hide="true">
        <PageHeader
          icon={<Pxl mood={room.match.status === "live" ? "wow" : "happy"} size={56} />}
          title={`${room.tournament.title} · Round ${room.match.round}`}
          subtitle={`Match #${room.match.slot + 1}`}
          actions={
            <ButtonLink href={`/tournaments/${room.tournament.id}`} variant="secondary" size="sm">
              ← Back to Bracket
            </ButtonLink>
          }
        />
      </div>

      <MatchRoomClient
        tournamentId={room.tournament.id}
        matchId={room.match.id}
        status={room.match.status}
        judgingMode={room.match.judgingMode}
        difficulty={difficulty}
        difficultyLabel={difficultyLabel}
        endsAtIso={room.match.endsAt ? room.match.endsAt.toISOString() : null}
        serverNow={nowMs}
        playerA={
          room.playerA
            ? { id: room.playerA.id, label: room.playerA.cfHandle ?? room.playerA.name }
            : null
        }
        playerB={
          room.playerB
            ? { id: room.playerB.id, label: room.playerB.cfHandle ?? room.playerB.name }
            : null
        }
        winnerId={room.match.winnerId}
        winnerLabel={room.winner ? (room.winner.cfHandle ?? room.winner.name) : null}
        problem={room.problem}
        canDownloadStatement={canDownloadStatement}
        isPlayer={isPlayer}
        isManager={isManager}
        initialSubmissions={room.submissions.map((s) => ({
          id: s.id,
          handle: s.handle,
          language: s.language,
          verdict: s.verdict,
          maxRuntimeMs: s.maxRuntimeMs,
          passedTests: s.passedTests,
          totalTests: s.totalTests,
          compileOutput: s.compileOutput,
          submittedAt: s.submittedAt.toISOString(),
        }))}
      />
    </div>
  );
}
