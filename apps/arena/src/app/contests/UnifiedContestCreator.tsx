"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MinidivVaultPicker } from "@/components/MinidivVaultPicker";
import { Badge, Button, Inset } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import {
  defaultDeliveryModeFor,
  defaultProblemSourceFor,
  problemSourceHint,
  type ContestKind,
  type DeliveryMode,
  type ProblemSource,
} from "@/lib/contests-unified-rules";
import { GIT_GUD_TAGS } from "@/lib/gitgud";
import type { SeatMapTemplateMeta } from "@/lib/icpc-seat-map";
import {
  MINIDIV_POLYGON_MIN_PROBLEMS,
  type MinidivVaultPickerItem,
} from "@/lib/minidiv-polygon-rules";
import { createUnifiedContestAction } from "./actions";

export type UnifiedCreatorPermissions = {
  minidiv: boolean;
  tournament: boolean;
  icpc: boolean;
  canProctorIde: boolean;
  canUsePolygon?: boolean;
  canManageVault?: boolean;
  hasCfHandle?: boolean;
};

type KindMeta = {
  id: ContestKind;
  title: string;
  blurb: string;
  cta: string;
};

const KIND_OPTIONS: readonly KindMeta[] = [
  { id: "minidiv", title: "Mini Div", blurb: "Quick timed mashup with friends", cta: "Create Mini Div" },
  { id: "tournament", title: "Tournament", blurb: "Knockout or Swiss bracket", cta: "Create Tournament" },
  { id: "icpc", title: "ICPC Contest", blurb: "Full scoreboard, freeze & native judge", cta: "Create ICPC Contest" },
];

const DELIVERY_OPTIONS: readonly { id: DeliveryMode; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "onsite", label: "Onsite" },
  { id: "hybrid", label: "Hybrid" },
];

const SOURCE_OPTIONS: readonly { id: ProblemSource; label: string }[] = [
  { id: "polygon", label: "Polygon" },
  { id: "codeforces", label: "Codeforces" },
  { id: "links", label: "Links" },
  { id: "mixed", label: "Mixed" },
];

const MINIDIV_SOURCE_OPTIONS: readonly { id: "codeforces" | "polygon"; label: string }[] = [
  { id: "codeforces", label: "Codeforces" },
  { id: "polygon", label: "Polygon (Vault)" },
];

function ammanInputValue(offsetMinutes: number, baseMs: number): string {
  const target = new Date(baseMs + offsetMinutes * 60_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Amman",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(target);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hh = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hh}:${get("minute")}`;
}

const inputCls =
  "min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-ink/45 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11";
const labelCls = "block space-y-1 text-xs font-medium text-ink/85";
const toggleFocusCls =
  "pointer-coarse:min-h-11 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

export function UnifiedContestCreator({
  permissions,
  nowMs,
  seatMapTemplates = [],
  vaultPolygonProblems = [],
  defaultOpen = false,
  defaultKind,
  defaultSource,
}: {
  permissions: UnifiedCreatorPermissions;
  nowMs: number;
  seatMapTemplates?: SeatMapTemplateMeta[];
  vaultPolygonProblems?: MinidivVaultPickerItem[];
  defaultOpen?: boolean;
  defaultKind?: ContestKind;
  defaultSource?: ProblemSource;
}) {
  const router = useRouter();
  const formId = useId();
  const canUsePolygon = Boolean(permissions.canUsePolygon);
  const hasCfHandle = permissions.hasCfHandle !== false;
  const allowedKinds = KIND_OPTIONS.filter((k) => permissions[k.id]);
  const initialKind: ContestKind =
    (defaultKind && permissions[defaultKind] ? defaultKind : allowedKinds[0]?.id) ?? "minidiv";
  const initialDelivery = defaultDeliveryModeFor(initialKind);
  const defaultSourceForKind = (k: ContestKind): ProblemSource => {
    if (k === "minidiv") {
      if (canUsePolygon && (!hasCfHandle || (k === initialKind && defaultSource === "polygon"))) return "polygon";
      return "codeforces";
    }
    return defaultProblemSourceFor(k);
  };

  const [open, setOpen] = useState(defaultOpen && allowedKinds.length > 0);
  const [kind, setKind] = useState<ContestKind>(initialKind);
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(initialDelivery);
  const [problemSource, setProblemSource] = useState<ProblemSource>(() => defaultSourceForKind(initialKind));
  const [selectedVaultCount, setSelectedVaultCount] = useState<number>(0);
  const [tournamentFormat, setTournamentFormat] = useState<"knockout" | "swiss">("knockout");
  const [tournamentParticipantMode, setTournamentParticipantMode] = useState<"solo" | "team">("solo");
  const [minidivMode, setMinidivMode] = useState<"rating" | "letters">("rating");
  const [icpcParticipantMode, setIcpcParticipantMode] = useState<"team" | "solo" | "both">("team");
  const [icpcRegistrationMode, setIcpcRegistrationMode] = useState<"staff_managed" | "self_register">("staff_managed");
  const [icpcIdePolicy, setIcpcIdePolicy] = useState<"strict_ide" | "open_ide">(
    initialDelivery === "online" ? "open_ide" : "strict_ide",
  );
  const [ideContestMode, setIdeContestMode] = useState<boolean>(false);
  const [ideStrictMode, setIdeStrictMode] = useState<boolean>(false);
  const [defaultStart, setDefaultStart] = useState<string>(() =>
    ammanInputValue(initialKind === "minidiv" ? 15 : 60, nowMs),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (allowedKinds.length === 0) return null;

  function applyDeliveryDefaults(nextDelivery: DeliveryMode) {
    setDeliveryMode(nextDelivery);
    setIcpcIdePolicy(nextDelivery === "online" ? "open_ide" : "strict_ide");
  }

  function openModal() {
    setError(null);
    setSelectedVaultCount(0);
    setDefaultStart(ammanInputValue(kind === "minidiv" ? 15 : 60, nowMs));
    setOpen(true);
  }

  function handleSelectKind(next: ContestKind) {
    setKind(next);
    applyDeliveryDefaults(defaultDeliveryModeFor(next));
    setProblemSource(defaultSourceForKind(next));
    setSelectedVaultCount(0);
    setTournamentParticipantMode("solo");
    setIdeContestMode(false);
    setIdeStrictMode(false);
    setDefaultStart(ammanInputValue(next === "minidiv" ? 15 : 60, nowMs));
    setError(null);
  }

  function handleSelectTournamentParticipants(next: "solo" | "team") {
    setTournamentParticipantMode(next);
    if (next === "team" && problemSource === "codeforces") {
      setProblemSource("polygon");
    }
  }

  function handleSelectIcpcParticipants(next: "team" | "solo" | "both") {
    setIcpcParticipantMode(next);
    setIcpcRegistrationMode(next === "team" ? "staff_managed" : "self_register");
  }

  function handleClose() {
    if (pending) return;
    setError(null);
    setOpen(false);
  }

  const activeKindMeta = KIND_OPTIONS.find((k) => k.id === kind) ?? KIND_OPTIONS[0];
  const isOnsite = deliveryMode !== "online";
  const effectiveSource: ProblemSource =
    kind === "minidiv"
      ? canUsePolygon && (problemSource === "polygon" || !hasCfHandle)
        ? "polygon"
        : "codeforces"
      : kind === "tournament" && tournamentParticipantMode === "team" && problemSource === "codeforces"
        ? "polygon"
        : problemSource;
  const isPolygonMinidiv = kind === "minidiv" && effectiveSource === "polygon";
  const submitDisabled =
    pending || (isPolygonMinidiv && selectedVaultCount < MINIDIV_POLYGON_MIN_PROBLEMS);

  return (
    <>
      <Button variant="primary" size="sm" onClick={openModal}>
        + New Contest
      </Button>

      <Dialog
        open={open}
        onClose={handleClose}
        title="New Contest"
        description="Choose a format, online/onsite mode, and problem source. Fine-tune details anytime after creating."
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={handleClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" form={formId} variant="primary" size="sm" disabled={submitDisabled}>
              {pending ? "Creating…" : activeKindMeta.cta}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            const fd = new FormData(e.currentTarget);
            fd.set("contestKind", kind);
            fd.set("deliveryMode", deliveryMode);
            fd.set("problemSource", effectiveSource);
            start(async () => {
              try {
                const res = await createUnifiedContestAction(fd);
                if (!res.ok) {
                  setError(res.error);
                  return;
                }
                setOpen(false);
                router.push(res.href);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Could not create contest.");
              }
            });
          }}
          className="space-y-4"
        >
          {/* Contest Type */}
          {allowedKinds.length > 1 ? (
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold uppercase tracking-wide text-ink/70">Contest type</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {allowedKinds.map((opt) => {
                  const selected = opt.id === kind;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectKind(opt.id)}
                      aria-pressed={selected}
                      className={`rounded-[2px] border-2 px-3 py-2.5 text-left transition-colors ${toggleFocusCls} ${
                        selected
                          ? "border-acm bg-acm/10 text-title"
                          : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                      }`}
                    >
                      <div className="text-sm font-semibold">{opt.title}</div>
                      <div className="mt-0.5 text-xs text-ink/70">{opt.blurb}</div>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : (
            <div className="flex items-center gap-2 text-xs text-ink/75">
              <Badge tone="accent">{activeKindMeta.title}</Badge>
              <span>{activeKindMeta.blurb}</span>
            </div>
          )}

          {/* Delivery & Problem Source */}
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold uppercase tracking-wide text-ink/70">Delivery</legend>
              <div className="flex flex-wrap gap-1.5">
                {DELIVERY_OPTIONS.map((opt) => {
                  const active = deliveryMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyDeliveryDefaults(opt.id)}
                      aria-pressed={active}
                      className={`min-h-8 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold transition-colors ${toggleFocusCls} ${
                        active
                          ? "border-control bg-acm text-white"
                          : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {isOnsite && (
                <input
                  type="text"
                  name="venue"
                  maxLength={80}
                  aria-label="Venue or lab (optional)"
                  placeholder="Venue or lab (optional, e.g. Lab 302)"
                  className={`mt-1.5 ${inputCls}`}
                />
              )}
            </fieldset>

            <fieldset className="space-y-1.5">
              <legend className="text-xs font-semibold uppercase tracking-wide text-ink/70">Problems</legend>
              {kind === "minidiv" ? (
                canUsePolygon ? (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap gap-1.5">
                      {MINIDIV_SOURCE_OPTIONS.map((opt) => {
                        const disabled = opt.id === "codeforces" && !hasCfHandle;
                        const active = effectiveSource === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setProblemSource(opt.id);
                              if (opt.id !== "polygon") setSelectedVaultCount(0);
                            }}
                            aria-pressed={active}
                            className={`min-h-8 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold transition-colors ${toggleFocusCls} ${
                              disabled
                                ? "cursor-not-allowed border-line-soft bg-subtle text-ink/60"
                                : active
                                  ? "border-control bg-acm text-white"
                                  : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {!hasCfHandle && (
                      <p className="text-xs text-ink/70">
                        Codeforces Mini Divs require a linked CF handle in Profile — Polygon Vault rounds work without one.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 pt-0.5">
                    <Badge tone="info">Codeforces</Badge>
                  </div>
                )
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {SOURCE_OPTIONS.map((opt) => {
                    const disabled =
                      kind === "tournament" && tournamentParticipantMode === "team" && opt.id === "codeforces";
                    const active = effectiveSource === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={disabled}
                        title={disabled ? "Team tournaments use Polygon, Links, or Mixed judging" : undefined}
                        onClick={() => setProblemSource(opt.id)}
                        aria-pressed={active}
                        className={`min-h-8 rounded-[2px] border-2 px-2.5 py-1 text-xs font-semibold transition-colors ${toggleFocusCls} ${
                          disabled
                            ? "cursor-not-allowed border-line-soft bg-subtle text-ink/60"
                            : active
                              ? "border-control bg-acm text-white"
                              : "border-line-soft bg-surface text-ink hover:border-control hover:bg-subtle"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-ink/70">
                {kind === "tournament" && tournamentParticipantMode === "team"
                  ? "Team tournaments use Polygon (native judge), Links, or Mixed — Codeforces 1v1 auto-polling is solo-only."
                  : problemSourceHint(effectiveSource, kind)}
              </p>
            </fieldset>
          </div>

          {/* Core Essentials */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>
              <span>Title</span>
              <input
                type="text"
                name="title"
                required
                minLength={3}
                maxLength={kind === "minidiv" ? 60 : 120}
                placeholder={
                  kind === "icpc"
                    ? "PSUT Spring Regional Warmup"
                    : kind === "tournament"
                      ? "PSUT Knockout Cup"
                      : isPolygonMinidiv
                        ? "PSUT Polygon Warmup"
                        : "Friday Night Div. 2"
                }
                className={inputCls}
              />
            </label>

            <label className={labelCls}>
              <span>Start time (Amman)</span>
              <input
                key={`${kind}-${defaultStart}`}
                type="datetime-local"
                name="startsAt"
                required={kind !== "tournament"}
                defaultValue={defaultStart}
                className={inputCls}
              />
            </label>
          </div>

          {/* Format-specific compact essentials */}
          {kind === "minidiv" && !isPolygonMinidiv && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className={labelCls}>
                <span>Problems</span>
                <select name="problemCount" defaultValue="5" className={inputCls}>
                  <option value="4">4 problems</option>
                  <option value="5">5 problems</option>
                  <option value="6">6 problems</option>
                </select>
              </label>
              <label className={labelCls}>
                <span>Duration</span>
                <select name="durationMin" defaultValue="90" className={inputCls}>
                  <option value="60">60 min</option>
                  <option value="90">90 min</option>
                  <option value="120">120 min</option>
                  <option value="150">150 min</option>
                </select>
              </label>
              <label className={labelCls}>
                <span>Pick by</span>
                <select
                  name="minidivMode"
                  value={minidivMode}
                  onChange={(e) => setMinidivMode(e.target.value === "letters" ? "letters" : "rating")}
                  className={inputCls}
                >
                  <option value="rating">Player rating</option>
                  <option value="letters">CF letter (A–E)</option>
                </select>
              </label>
            </div>
          )}

          {isPolygonMinidiv && (
            <div className="space-y-3">
              <div className="sm:max-w-xs">
                <label className={labelCls}>
                  <span>Duration</span>
                  <select name="durationMin" defaultValue="90" className={inputCls}>
                    <option value="60">60 min</option>
                    <option value="90">90 min</option>
                    <option value="120">120 min</option>
                    <option value="150">150 min</option>
                  </select>
                </label>
              </div>
              <MinidivVaultPicker
                problems={vaultPolygonProblems}
                canManageVault={Boolean(permissions.canManageVault)}
                onChange={(ids) => setSelectedVaultCount(ids.length)}
              />
            </div>
          )}

          {kind === "tournament" && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className={labelCls}>
                  <span>Bracket format</span>
                  <select
                    name="format"
                    value={tournamentFormat}
                    onChange={(e) => setTournamentFormat(e.target.value === "swiss" ? "swiss" : "knockout")}
                    className={inputCls}
                  >
                    <option value="knockout">Knockout</option>
                    <option value="swiss">Swiss</option>
                  </select>
                </label>
                <label className={labelCls}>
                  <span>Participants</span>
                  <select
                    name="participantMode"
                    value={tournamentParticipantMode}
                    onChange={(e) =>
                      handleSelectTournamentParticipants(e.target.value === "team" ? "team" : "solo")
                    }
                    className={inputCls}
                  >
                    <option value="solo">Solo (1v1)</option>
                    <option value="team">Teams (Team vs Team)</option>
                  </select>
                </label>
                <label className={labelCls}>
                  <span>Draw mode</span>
                  <select name="seedingMode" defaultValue="seeded" className={inputCls}>
                    <option value="seeded">Seeded (by rating)</option>
                    <option value="random">Pure Random</option>
                    <option value="pot_balanced">Pot-Balanced (by tier)</option>
                  </select>
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className={labelCls}>
                  <span>Rating source (seeding &amp; tiers)</span>
                  <select name="seedBy" defaultValue="cf" className={inputCls}>
                    <option value="cf">Codeforces Rating</option>
                    <option value="arena">PXL Arena Rating (CF fallback)</option>
                  </select>
                </label>
                <label className={labelCls}>
                  <span>Max entries</span>
                  <select name="maxPlayers" defaultValue="16" className={inputCls}>
                    <option value="8">8</option>
                    <option value="16">16</option>
                    <option value="32">32</option>
                  </select>
                </label>
                <label className={labelCls}>
                  <span>Match length</span>
                  <select name="matchDurationMin" defaultValue="45" className={inputCls}>
                    <option value="30">30 min</option>
                    <option value="45">45 min</option>
                    <option value="60">60 min</option>
                    <option value="90">90 min</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {kind === "icpc" && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className={labelCls}>
                <span>Duration</span>
                <select name="durationHours" defaultValue="5" className={inputCls}>
                  <option value="2">2 hours</option>
                  <option value="3">3 hours</option>
                  <option value="4">4 hours</option>
                  <option value="5">5 hours</option>
                </select>
              </label>
              <label className={labelCls}>
                <span>Participants</span>
                <select
                  name="participantMode"
                  value={icpcParticipantMode}
                  onChange={(e) =>
                    handleSelectIcpcParticipants(
                      e.target.value === "solo" || e.target.value === "both" ? e.target.value : "team",
                    )
                  }
                  className={inputCls}
                >
                  <option value="team">Teams</option>
                  <option value="solo">Solo</option>
                  <option value="both">Teams & Solo</option>
                </select>
              </label>
              <label className={labelCls}>
                <span>Registration</span>
                <select
                  name="registrationMode"
                  value={icpcRegistrationMode}
                  onChange={(e) =>
                    setIcpcRegistrationMode(e.target.value === "self_register" ? "self_register" : "staff_managed")
                  }
                  className={inputCls}
                >
                  <option value="staff_managed">Staff managed</option>
                  <option value="self_register">Self-register</option>
                </select>
              </label>
            </div>
          )}

          {/* Progressive disclosure: More options (hidden when empty, e.g. Polygon Mini Div without IDE proctor) */}
          {(!isPolygonMinidiv || permissions.canProctorIde) && (
            <details className="rounded-[2px] border border-line-soft bg-subtle/60 px-3 py-2">
              <summary
                className={`cursor-pointer select-none text-xs font-semibold text-ink/80 ${toggleFocusCls}`}
              >
                More options (optional)
              </summary>
              <div className="mt-3 space-y-3">
                {kind !== "minidiv" && (
                  <label className={labelCls}>
                    <span>Short description</span>
                    <input
                      type="text"
                      name="description"
                      maxLength={240}
                      placeholder="Optional note shown on the contest card"
                      className={inputCls}
                    />
                  </label>
                )}

                {kind === "minidiv" && !isPolygonMinidiv && minidivMode === "rating" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className={labelCls}>
                      <span>Difficulty offset (vs lobby average)</span>
                      <select name="ratingOffset" defaultValue="100" className={inputCls}>
                        <option value="-100">−100 (easier)</option>
                        <option value="0">0 (at average)</option>
                        <option value="100">+100 (standard)</option>
                        <option value="200">+200 (harder)</option>
                      </select>
                    </label>
                    <label className={labelCls}>
                      <span>Topic (optional)</span>
                      <select name="tag" defaultValue="" className={inputCls}>
                        <option value="">Mixed topics</option>
                        {GIT_GUD_TAGS.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                {kind === "minidiv" && !isPolygonMinidiv && minidivMode === "letters" && (
                  <label className={labelCls}>
                    <span>Division pool</span>
                    <select name="letterDiv" defaultValue="any" className={inputCls}>
                      <option value="any">Any Div. 1–4</option>
                      <option value="div2">Div. 2</option>
                      <option value="div3">Div. 3</option>
                      <option value="div4">Div. 4</option>
                    </select>
                  </label>
                )}

                {kind === "tournament" && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    {tournamentFormat === "swiss" && (
                      <label className={labelCls}>
                        <span>Swiss rounds</span>
                        <input type="number" name="swissRounds" min={2} max={7} defaultValue={4} className={inputCls} />
                      </label>
                    )}
                    <label className={labelCls}>
                      <span>Min CF rating</span>
                      <input type="number" name="minRating" min={0} max={3500} placeholder="Any" className={inputCls} />
                    </label>
                    <label className={labelCls}>
                      <span>Max CF rating</span>
                      <input type="number" name="maxRating" min={0} max={3500} placeholder="Any" className={inputCls} />
                    </label>
                  </div>
                )}

                {kind === "icpc" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className={labelCls}>
                      <span>IDE policy</span>
                      <select
                        name="idePolicy"
                        value={icpcIdePolicy}
                        onChange={(e) => setIcpcIdePolicy(e.target.value === "open_ide" ? "open_ide" : "strict_ide")}
                        className={inputCls}
                      >
                        <option value="strict_ide">Strict PXL IDE (lockdown)</option>
                        <option value="open_ide">Open IDE (external editors OK)</option>
                      </select>
                    </label>
                    {isOnsite && seatMapTemplates.length > 0 && (
                      <label className={labelCls}>
                        <span>Lab seat map</span>
                        <select name="seatMapTemplateId" defaultValue="" className={inputCls}>
                          <option value="">Attach later</option>
                          {seatMapTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.totalPcs} PCs)
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <input type="hidden" name="judgeBackend" value="native" />
                    <input type="hidden" name="judgingMode" value="auto" />
                    <input type="hidden" name="showSubmissionDetails" value="on" />
                  </div>
                )}

                {kind !== "icpc" && permissions.canProctorIde && (
                  <div className="flex flex-wrap gap-4 text-xs text-ink">
                    <label className="inline-flex cursor-pointer items-center gap-2 pointer-coarse:min-h-11">
                      <input
                        type="checkbox"
                        name={kind === "minidiv" ? "enableIdeContestMode" : "ideContestMode"}
                        value="on"
                        checked={ideContestMode}
                        onChange={(e) => {
                          setIdeContestMode(e.target.checked);
                          if (!e.target.checked) setIdeStrictMode(false);
                        }}
                      />
                      <span>Enable PXL IDE Contest Mode</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 pointer-coarse:min-h-11">
                      <input
                        type="checkbox"
                        name={kind === "minidiv" ? "enableIdeStrictMode" : "ideStrictMode"}
                        value="on"
                        checked={ideStrictMode}
                        disabled={!ideContestMode}
                        onChange={(e) => setIdeStrictMode(e.target.checked)}
                      />
                      <span>Strict mode (focus/paste monitor)</span>
                    </label>
                  </div>
                )}

                {kind === "tournament" && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink pointer-coarse:min-h-11">
                    <input type="checkbox" name="arenaRated" value="on" />
                    <span>Count toward PXL Arena Rating</span>
                  </label>
                )}
              </div>
            </details>
          )}

          {error && (
            <Inset tone="danger" role="alert" className="text-xs font-medium text-signal">
              {error}
            </Inset>
          )}
        </form>
      </Dialog>
    </>
  );
}
