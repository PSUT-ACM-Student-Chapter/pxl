"use client";

import Link from "next/link";
import { useActionState, useEffect, useMemo, useState } from "react";
import { FormResult } from "@/components/Flash";
import { Handle } from "@/components/Handle";
import { Badge, Button, ButtonLink, Card, FilterBar, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { UserText } from "@/components/UserText";
import { sendOfferAction, withdrawOfferAction, type CoachState } from "../actions";
import { sendTeamOfferAction, withdrawTeamOfferAction, type TeamCoachingActionState } from "../teams/actions";

export type UnifiedPoolSoloCandidate = {
  kind: "solo";
  id: string;
  handle: string;
  name: string;
  rating: number | null;
  note: string | null;
  joinedLabel: string;
  joinedMs: number;
  starredMe: boolean;
  recent: number;
  weak: string[];
  offerId: string | null;
};

export type UnifiedPoolTeamCandidate = {
  kind: "team";
  id: string;
  slug: string;
  name: string;
  contestLabel: string | null;
  note: string | null;
  joinedLabel: string;
  joinedMs: number;
  starredMe: boolean;
  avgRating: number | null;
  members: { name: string; cfHandle: string | null; cfRating: number | null }[];
  weak: string[];
  offerId: string | null;
};

export type UnifiedPoolCandidate = UnifiedPoolSoloCandidate | UnifiedPoolTeamCandidate;

type KindFilter = "all" | "solo" | "team";
type SubFilter = "all" | "starred" | "offered";

function OfferDialogForm({
  target,
  onSuccess,
  onCancel,
}: {
  target: UnifiedPoolCandidate;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const [soloState, soloAction, soloPending] = useActionState<CoachState, FormData>(sendOfferAction, undefined);
  const [teamState, teamAction, teamPending] = useActionState<TeamCoachingActionState, FormData>(
    sendTeamOfferAction,
    undefined,
  );
  const state = target.kind === "team" ? teamState : soloState;
  const pending = target.kind === "team" ? teamPending : soloPending;

  useEffect(() => {
    if (state && "ok" in state && state.ok) {
      const t = setTimeout(onSuccess, 0);
      return () => clearTimeout(t);
    }
  }, [state, onSuccess]);

  return (
    <form action={target.kind === "team" ? teamAction : soloAction} className="space-y-4">
      {target.kind === "team" ? (
        <input type="hidden" name="teamId" value={target.id} />
      ) : (
        <input type="hidden" name="trainee" value={target.id} />
      )}
      <FormResult state={state} />
      <label className="block">
        <span className="label block">Message (optional)</span>
        <textarea
          name="message"
          rows={3}
          maxLength={300}
          placeholder={
            target.kind === "team"
              ? "e.g. Happy to run weekly virtual reviews and PCPC prep with your team!"
              : "e.g. Let's focus on DP and graphs with 2-week training blocks."
          }
          className="field mt-1 text-sm"
        />
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={pending}>
          {pending ? "Sending…" : "Send offer"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Unified Coaching Pool showing both 1:1 Students and Competition Teams (#509).
 * Uses a clean Dialog for sending offers so cards stay spacious and scannable.
 */
export function UnifiedPoolClient({
  candidates,
  freeSlots,
  acceptsSolo,
  acceptsTeams,
  writable = true,
}: {
  candidates: UnifiedPoolCandidate[];
  freeSlots: number;
  acceptsSolo: boolean;
  acceptsTeams: boolean;
  writable?: boolean;
}) {
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [subFilter, setSubFilter] = useState<SubFilter>("all");
  const [query, setQuery] = useState("");
  const [offerTarget, setOfferTarget] = useState<UnifiedPoolCandidate | null>(null);

  const counts = useMemo(() => {
    let solo = 0;
    let team = 0;
    let starred = 0;
    let offered = 0;
    for (const c of candidates) {
      if (c.kind === "solo") solo++;
      else team++;
      if (c.starredMe) starred++;
      if (c.offerId) offered++;
    }
    return { all: candidates.length, solo, team, starred, offered };
  }, [candidates]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates
      .filter((c) => {
        if (kindFilter !== "all" && c.kind !== kindFilter) return false;
        if (subFilter === "starred" && !c.starredMe) return false;
        if (subFilter === "offered" && !c.offerId) return false;
        if (q) {
          const hay =
            c.kind === "solo"
              ? `${c.handle} ${c.name} ${c.note ?? ""} ${c.weak.join(" ")}`.toLowerCase()
              : `${c.name} ${c.contestLabel ?? ""} ${c.note ?? ""} ${c.weak.join(" ")} ${c.members.map((m) => `${m.name} ${m.cfHandle ?? ""}`).join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b.starredMe) - Number(a.starredMe) || a.joinedMs - b.joinedMs);
  }, [candidates, kindFilter, subFilter, query]);

  if (candidates.length === 0) {
    return (
      <Inset tone="neutral" className="py-5 text-center text-sm text-ink/75">
        No students or teams are currently waiting in the coaching pool.
      </Inset>
    );
  }

  const pillCls = (active: boolean) =>
    `rounded-[2px] border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
      active
        ? "border-line bg-navy text-paper"
        : "border-line-soft bg-surface text-ink hover:border-line hover:bg-sky/35"
    }`;

  return (
    <div className="space-y-4">
      {(!acceptsSolo || !acceptsTeams) && (
        <Inset tone="info" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>
            You&apos;re currently accepting{" "}
            <strong>
              {acceptsSolo
                ? "1:1 students only"
                : acceptsTeams
                  ? "competition teams only"
                  : "neither (paused)"}
            </strong>
            . You can change this anytime in Settings.
          </span>
          <ButtonLink href="/coach?tab=settings" variant="ghost" size="sm">
            ⚙ Settings
          </ButtonLink>
        </Inset>
      )}

      <FilterBar className="justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => setKindFilter("all")} className={pillCls(kindFilter === "all")}>
            All ({counts.all})
          </button>
          <button type="button" onClick={() => setKindFilter("solo")} className={pillCls(kindFilter === "solo")}>
            1:1 Students ({counts.solo})
          </button>
          <button type="button" onClick={() => setKindFilter("team")} className={pillCls(kindFilter === "team")}>
            Teams ({counts.team})
          </button>
          <span className="mx-1 hidden h-4 w-px bg-line-soft sm:inline-block" aria-hidden />
          <button
            type="button"
            onClick={() => setSubFilter(subFilter === "starred" ? "all" : "starred")}
            className={pillCls(subFilter === "starred")}
          >
            ★ Starred you ({counts.starred})
          </button>
          {counts.offered > 0 && (
            <button
              type="button"
              onClick={() => setSubFilter(subFilter === "offered" ? "all" : "offered")}
              className={pillCls(subFilter === "offered")}
            >
              Offer sent ({counts.offered})
            </button>
          )}
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search student, team, topic…"
          aria-label="Search coaching pool"
          className="field min-w-48 flex-1 py-1 text-sm sm:w-56 sm:flex-none"
        />
      </FilterBar>

      {shown.length === 0 ? (
        <Inset tone="neutral" className="text-sm text-ink/75">
          No students or teams match that filter.
        </Inset>
      ) : (
        <div className="grid gap-3.5 lg:grid-cols-2">
          {shown.map((c) => {
            const canOfferKind = c.kind === "team" ? acceptsTeams : acceptsSolo;
            return (
              <Card
                key={`${c.kind}-${c.id}`}
                padding="md"
                className={`flex flex-col justify-between gap-3 ${
                  c.starredMe ? "border-l-4 border-l-amber" : ""
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.kind === "solo" ? (
                          <Handle handle={c.handle} rating={c.rating} />
                        ) : (
                          <Link href={`/teams/${c.slug}`} className="text-base font-bold text-title hover:underline">
                            {c.name} <span className="text-xs font-normal text-ink/60">↗</span>
                          </Link>
                        )}
                        <Badge tone={c.kind === "team" ? "accent" : "neutral"}>
                          {c.kind === "team"
                            ? `Team · ${c.members.length}`
                            : (c.rating ?? "Unrated")}
                        </Badge>
                        {c.kind === "team" && c.contestLabel && (
                          <Badge tone="warning">{c.contestLabel}</Badge>
                        )}
                        {c.starredMe && <Badge tone="warning">★ Starred you</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-ink/65">
                        {c.kind === "solo"
                          ? `${c.name} · waiting since ${c.joinedLabel} · ${c.recent} solve${c.recent === 1 ? "" : "s"} (30d)`
                          : `${c.avgRating ? `Avg ${c.avgRating} · ` : ""}waiting since ${c.joinedLabel} · ${c.members.map((m) => (m.cfHandle ? `@${m.cfHandle}` : m.name)).join(", ")}`}
                      </p>
                    </div>
                  </div>

                  {c.weak.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-ink/65">Focus areas:</span>
                      {c.weak.map((tag) => (
                        <Badge key={tag} tone="neutral">{tag}</Badge>
                      ))}
                    </div>
                  )}

                  {c.note && (
                    <div className="rounded-[2px] border-l-2 border-acm bg-panel/70 px-3 py-2 text-sm text-ink/85">
                      <UserText text={c.note} />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-3">
                  {c.offerId ? (
                    <>
                      <Badge tone="info">✓ Offer sent</Badge>
                      {writable && (
                        <form action={c.kind === "team" ? withdrawTeamOfferAction : withdrawOfferAction}>
                          <input
                            type="hidden"
                            name={c.kind === "team" ? "offerId" : "offer"}
                            value={c.offerId}
                          />
                          <Button type="submit" variant="ghost" size="sm">
                            Withdraw
                          </Button>
                        </form>
                      )}
                    </>
                  ) : !writable ? (
                    <span className="text-xs text-ink/65">Coaching is read-only.</span>
                  ) : !canOfferKind ? (
                    <span className="text-xs text-ink/65">
                      Enable &ldquo;{c.kind === "team" ? "Competition teams" : "1:1 students"}&rdquo; in{" "}
                      <Link href="/coach?tab=settings" className="underline">
                        Settings
                      </Link>{" "}
                      to offer.
                    </span>
                  ) : freeSlots > 0 ? (
                    <>
                      <span className="text-xs text-ink/65">Uses 1 coaching slot</span>
                      <Button type="button" variant="primary" size="sm" onClick={() => setOfferTarget(c)}>
                        Send offer ▶
                      </Button>
                    </>
                  ) : (
                    <span className="text-xs text-ink/65">
                      Roster full — raise capacity in{" "}
                      <Link href="/coach?tab=settings" className="underline">
                        Settings
                      </Link>.
                    </span>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Clean Send Offer Dialog */}
      <Dialog
        open={Boolean(offerTarget)}
        onClose={() => setOfferTarget(null)}
        title={
          offerTarget
            ? offerTarget.kind === "team"
              ? `Offer to Coach ${offerTarget.name}`
              : `Offer to Coach @${offerTarget.handle}`
            : "Send Offer"
        }
        description="Write a short intro note so they know your coaching style and weekly expectations."
        size="sm"
      >
        {offerTarget && (
          <OfferDialogForm
            key={`${offerTarget.kind}:${offerTarget.id}`}
            target={offerTarget}
            onSuccess={() => setOfferTarget(null)}
            onCancel={() => setOfferTarget(null)}
          />
        )}
      </Dialog>
    </div>
  );
}
