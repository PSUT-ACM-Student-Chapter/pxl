"use client";

import { useState, useTransition } from "react";
import { CONTEST_CLASSES, type ContestClassId, type RankLadderPresetId } from "@pxl/rating";
import { ArenaTierBadge, MascotClassIcon } from "@/components/ArenaRatingUi";
import { Badge, Button, ButtonLink, Card, Inset } from "@/components/ui";
import { selfRegisterSoloIcpcAction, withdrawSoloIcpcAction } from "../../solo-actions";

export function SoloSelfRegisterCard({
  slug,
  contestClass,
  arenaRated,
  contestStatus,
  ratedMinRating,
  ratedMaxRating,
  allowUnrated,
  signedIn,
  userArenaRating,
  rankLadder,
  registeredCategory,
  eligibilityReason,
}: {
  slug: string;
  contestClass: ContestClassId;
  arenaRated: boolean;
  contestStatus: string;
  ratedMinRating: number | null;
  ratedMaxRating: number | null;
  allowUnrated: boolean;
  signedIn: boolean;
  userArenaRating: number | null;
  rankLadder: RankLadderPresetId;
  registeredCategory: "official" | "unofficial" | null;
  eligibilityReason: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const classDef = CONTEST_CLASSES[contestClass];
  const isDraft = contestStatus === "draft";
  const isEnded = contestStatus === "ended" || contestStatus === "archived";
  const isClosed = isDraft || isEnded;
  const canWithdraw = registeredCategory !== null && (contestStatus === "scheduled" || isDraft);

  const bandSummary = !arenaRated
    ? "Unrated solo round"
    : ratedMinRating != null && ratedMaxRating != null
      ? `Rated for ${ratedMinRating}–${ratedMaxRating}${allowUnrated ? " (+ unrated)" : ""}`
      : ratedMaxRating != null
        ? `Rated under ${ratedMaxRating + 1}${allowUnrated ? " (+ unrated)" : ""}`
        : ratedMinRating != null
          ? `Rated ${ratedMinRating}+${allowUnrated ? " (+ unrated)" : ""}`
          : "Open · Everyone rated together";

  const register = (wantRated: boolean) => {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await selfRegisterSoloIcpcAction(slug, wantRated);
        if (!res.ok) setFlash({ kind: "err", text: res.error });
        else setFlash({ kind: "ok", text: res.message });
      } catch (err) {
        setFlash({ kind: "err", text: err instanceof Error ? err.message : "Registration failed." });
      }
    });
  };

  const withdraw = () => {
    setFlash(null);
    startTransition(async () => {
      try {
        const res = await withdrawSoloIcpcAction(slug);
        if (!res.ok) setFlash({ kind: "err", text: res.error });
        else setFlash({ kind: "ok", text: res.message });
      } catch (err) {
        setFlash({ kind: "err", text: err instanceof Error ? err.message : "Could not withdraw registration." });
      }
    });
  };

  return (
    <Card tone="highlight" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 rounded-[2px] border border-line-soft bg-surface p-1.5">
            <MascotClassIcon contestClass={contestClass} size={28} />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-pixel text-xs text-title">{classDef.name.toUpperCase()} · SOLO ONLINE ROUND</span>
              {arenaRated ? <Badge tone="info">ARENA RATED</Badge> : <Badge tone="neutral">UNRATED</Badge>}
              {registeredCategory ? (
                <Badge tone={registeredCategory === "official" ? "success" : "neutral"}>
                  {registeredCategory === "official"
                    ? arenaRated
                      ? "REGISTERED · RATED"
                      : "REGISTERED · OFFICIAL"
                    : "REGISTERED · OUT OF COMPETITION"}
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-ink/75">
              {bandSummary}. No lab passcode needed—your Arena account signs you straight into the contest.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!signedIn ? (
            <ButtonLink href={`/login?next=${encodeURIComponent(`/icpc/${slug}`)}`} variant="primary" size="sm">
              Sign in to register
            </ButtonLink>
          ) : registeredCategory ? (
            canWithdraw ? (
              <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={withdraw}>
                {pending ? "Working…" : "Withdraw"}
              </Button>
            ) : null
          ) : isDraft ? (
            <Badge tone="neutral">Registration opens soon</Badge>
          ) : isEnded ? null : arenaRated && !eligibilityReason ? (
            <>
              <Button type="button" variant="primary" size="sm" disabled={pending} onClick={() => register(true)}>
                {pending ? "Registering…" : "Register (Rated)"}
              </Button>
              <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => register(false)}>
                Practice (Unrated)
              </Button>
            </>
          ) : (
            <Button type="button" variant="primary" size="sm" disabled={pending} onClick={() => register(false)}>
              {pending ? "Registering…" : arenaRated ? "Register (Out of Competition)" : "Register for Round"}
            </Button>
          )}
        </div>
      </div>

      {signedIn && arenaRated && !registeredCategory && !isClosed ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink/75">
          <span>Your All-Time Arena Rating:</span>
          <ArenaTierBadge rating={userArenaRating} rankLadder={rankLadder} showRating />
          {eligibilityReason ? <span className="text-ink/70">· {eligibilityReason}</span> : null}
        </div>
      ) : null}

      {flash ? (
        <Inset tone={flash.kind === "err" ? "danger" : "success"}>
          <p className={`text-xs font-medium ${flash.kind === "err" ? "text-signal" : "text-ink"}`}>{flash.text}</p>
        </Inset>
      ) : null}
    </Card>
  );
}
