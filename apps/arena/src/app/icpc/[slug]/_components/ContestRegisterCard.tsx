"use client";

import { useState, useTransition } from "react";
import { CONTEST_CLASSES, type ContestClassId, type RankLadderPresetId } from "@pxl/rating";
import { ArenaTierBadge, MascotClassIcon } from "@/components/ArenaRatingUi";
import { Badge, Button, ButtonLink, Card, Inset } from "@/components/ui";
import { formatParticipantModeLabel, type IcpcParticipantMode } from "@/lib/icpc-registration";
import { selfRegisterSoloIcpcAction, withdrawSoloIcpcAction } from "../../solo-actions";

export function ContestRegisterCard({
  slug,
  participantMode,
  canSoloOneClick,
  contestClass,
  arenaRated,
  contestStatus,
  ratedMinRating,
  ratedMaxRating,
  allowUnrated,
  signedIn,
  userArenaRating,
  rankLadder,
  registeredEntry,
  eligibilityReason,
  linkedForm,
}: {
  slug: string;
  participantMode: IcpcParticipantMode;
  canSoloOneClick: boolean;
  contestClass: ContestClassId | null;
  arenaRated: boolean;
  contestStatus: string;
  ratedMinRating: number | null;
  ratedMaxRating: number | null;
  allowUnrated: boolean;
  signedIn: boolean;
  userArenaRating: number | null;
  rankLadder: RankLadderPresetId | null;
  registeredEntry: {
    teamName: string;
    category: "official" | "unofficial" | "guest";
    isSoloSelfRegistered: boolean;
  } | null;
  eligibilityReason: string | null;
  linkedForm: { slug: string; status: string } | null;
}) {
  const [pending, startTransition] = useTransition();
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const isDraft = contestStatus === "draft";
  const isEnded = contestStatus === "ended" || contestStatus === "archived";
  const isClosed = isDraft || isEnded;
  const hasOpenForm = Boolean(linkedForm && linkedForm.status === "open");
  const canWithdrawSolo =
    Boolean(registeredEntry?.isSoloSelfRegistered) && (contestStatus === "scheduled" || isDraft);
  const classDef = participantMode === "solo" && contestClass ? CONTEST_CLASSES[contestClass] : null;
  const showRated = participantMode === "solo" && arenaRated;

  const bandSummary = !showRated
    ? participantMode === "both"
      ? canSoloOneClick && hasOpenForm
        ? "Register solo in 1 click or register a team (2–3 members) via the contest form."
        : canSoloOneClick
          ? "Register solo in 1 click with your Arena account."
          : hasOpenForm
            ? "Register your team or solo entry via the contest form."
            : "Registration is currently closed."
      : participantMode === "team"
        ? "Register your team via the contest form (supports 1-click Arena Team prefill & Team Finder)."
        : linkedForm
          ? "Complete the short registration form to lock in your spot."
          : "Unrated solo round — your Arena account signs you straight into the contest."
    : ratedMinRating != null && ratedMaxRating != null
      ? `Rated for ${ratedMinRating}–${ratedMaxRating}${allowUnrated ? " (+ unrated)" : ""}`
      : ratedMaxRating != null
        ? `Rated under ${ratedMaxRating + 1}${allowUnrated ? " (+ unrated)" : ""}`
        : ratedMinRating != null
          ? `Rated ${ratedMinRating}+${allowUnrated ? " (+ unrated)" : ""}`
          : "Open · Everyone rated together";

  const registerSolo = (wantRated: boolean) => {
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

  const withdrawSolo = () => {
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

  const formHref = linkedForm ? `/forms/${encodeURIComponent(linkedForm.slug)}` : null;

  return (
    <Card tone="highlight" className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {classDef && contestClass ? (
            <div className="mt-0.5 rounded-[2px] border border-line-soft bg-surface p-1.5">
              <MascotClassIcon contestClass={contestClass} size={28} />
            </div>
          ) : null}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-pixel text-xs text-title">
                {classDef
                  ? `${classDef.name.toUpperCase()} · SOLO ROUND`
                  : `${formatParticipantModeLabel(participantMode).toUpperCase()} REGISTRATION`}
              </span>
              {showRated ? <Badge tone="info">ARENA RATED</Badge> : null}
              {registeredEntry ? (
                <Badge tone={registeredEntry.category === "official" ? "success" : "neutral"}>
                  {registeredEntry.category === "official"
                    ? showRated
                      ? "Registered ✓ · Rated"
                      : "Registered ✓"
                    : "Registered ✓ · Unrated"}
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-ink/75">
              {registeredEntry
                ? `Registered as ${registeredEntry.teamName}. Your Arena account signs you straight in when the contest starts.`
                : bandSummary}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isEnded ? null : isDraft ? (
            <Badge tone="neutral">Registration opens soon</Badge>
          ) : !signedIn ? (
            <ButtonLink href={`/login?next=${encodeURIComponent(`/icpc/${slug}`)}`} variant="primary" size="sm">
              Sign in to register
            </ButtonLink>
          ) : registeredEntry ? (
            canWithdrawSolo ? (
              <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={withdrawSolo}>
                {pending ? "Working…" : "Withdraw"}
              </Button>
            ) : formHref ? (
              <ButtonLink href={formHref} variant="secondary" size="sm">
                View registration →
              </ButtonLink>
            ) : null
          ) : participantMode === "both" ? (
            <>
              {canSoloOneClick ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={pending}
                  onClick={() => registerSolo(false)}
                >
                  {pending ? "Registering…" : "Register Solo"}
                </Button>
              ) : null}
              {hasOpenForm && formHref ? (
                <ButtonLink
                  href={formHref}
                  variant={canSoloOneClick ? "secondary" : "primary"}
                  size="sm"
                >
                  Register Team →
                </ButtonLink>
              ) : !canSoloOneClick ? (
                <Badge tone="neutral">{linkedForm ? "Registration closed" : "Form setup pending"}</Badge>
              ) : null}
            </>
          ) : canSoloOneClick ? (
            showRated && !eligibilityReason ? (
              <>
                <Button type="button" variant="primary" size="sm" disabled={pending} onClick={() => registerSolo(true)}>
                  {pending ? "Registering…" : "Register (Rated)"}
                </Button>
                <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => registerSolo(false)}>
                  Practice (Unrated)
                </Button>
              </>
            ) : (
              <Button type="button" variant="primary" size="sm" disabled={pending} onClick={() => registerSolo(false)}>
                {pending ? "Registering…" : showRated ? "Register (Out of Competition)" : "Register"}
              </Button>
            )
          ) : hasOpenForm && formHref ? (
            <ButtonLink href={formHref} variant="primary" size="sm">
              {participantMode === "team" ? "Register Team →" : "Register →"}
            </ButtonLink>
          ) : (
            <Badge tone="neutral">
              {linkedForm ? "Registration closed" : "Form setup pending"}
            </Badge>
          )}
        </div>
      </div>

      {signedIn && showRated && !registeredEntry && !isClosed && rankLadder ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink/75">
          <span>Your All-Time Arena Rating:</span>
          <ArenaTierBadge rating={userArenaRating} rankLadder={rankLadder} showRating />
          {eligibilityReason ? <span className="text-ink/70">· {eligibilityReason}</span> : null}
        </div>
      ) : null}

      {flash ? (
        <Inset
          tone={flash.kind === "err" ? "danger" : "success"}
          role={flash.kind === "err" ? "alert" : "status"}
        >
          <p className={`text-xs font-medium ${flash.kind === "err" ? "text-signal" : "text-ink"}`}>{flash.text}</p>
        </Inset>
      ) : null}
    </Card>
  );
}
