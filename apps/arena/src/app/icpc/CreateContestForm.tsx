"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CONTEST_CLASSES, CONTEST_CLASS_ORDER, type ContestClassId } from "@pxl/rating";
import { MascotClassIcon } from "@/components/ArenaRatingUi";
import { Badge, Button } from "@/components/ui";
import { CollapsibleCard } from "@/components/ui/CollapsibleCard";
import { Dialog } from "@/components/ui/Dialog";
import {
  buildCloneFormDefaults,
  CONTEST_TEMPLATE_MAP,
  CONTEST_TEMPLATE_PRESETS,
  type CloneableContestOption,
  type ContestTemplateId,
} from "@/lib/icpc-contest-templates";
import type { IcpcJudgeBackend, IcpcJudgingMode } from "@/lib/icpc-rules";
import type { SeatMapTemplateMeta } from "@/lib/icpc-seat-map";
import { createIcpcContestAction } from "./actions";

const FOCUS_RING =
  "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber";

export function CreateContestForm({
  seatMapTemplates = [],
  pastContests = [],
}: {
  seatMapTemplates?: SeatMapTemplateMeta[];
  pastContests?: CloneableContestOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [activeTemplate, setActiveTemplate] = useState<ContestTemplateId | null>("psut_lab");
  const [cloneContestId, setCloneContestId] = useState<string>("");
  const [seatMapTemplateId, setSeatMapTemplateId] = useState<string>("");
  const [participantMode, setParticipantMode] = useState<"team" | "solo" | "both">("team");
  const [registrationMode, setRegistrationMode] = useState<"staff_managed" | "self_register">("self_register");
  const [autoCreateForm, setAutoCreateForm] = useState(true);
  const [arenaRated, setArenaRated] = useState(false);
  const [contestClass, setContestClass] = useState<ContestClassId>("bo");
  const [ratedMin, setRatedMin] = useState<string>("");
  const [ratedMax, setRatedMax] = useState<string>("");
  const [allowUnrated, setAllowUnrated] = useState(true);
  const [durationHours, setDurationHours] = useState<string>("5");
  const [freezeMinutes, setFreezeMinutes] = useState<number>(60);
  const [idePolicy, setIdePolicy] = useState<"strict_ide" | "open_ide">("strict_ide");
  const [judgingMode, setJudgingMode] = useState<IcpcJudgingMode>("auto");
  const [judgeBackend, setJudgeBackend] = useState<IcpcJudgeBackend>("native");
  const [deliveryMode, setDeliveryMode] = useState<"onsite" | "online">("onsite");
  const [venue, setVenue] = useState<string>("PSUT Labs");
  const [linkExistingDj, setLinkExistingDj] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function selectMascotClass(id: ContestClassId) {
    const def = CONTEST_CLASSES[id];
    setContestClass(id);
    setRatedMin(def.defaultMinRating != null ? String(def.defaultMinRating) : "");
    setRatedMax(def.defaultMaxRating != null ? String(def.defaultMaxRating) : "");
    setAllowUnrated(def.defaultAllowUnrated);
  }

  function applyTemplate(id: ContestTemplateId) {
    const tpl = CONTEST_TEMPLATE_MAP[id];
    setActiveTemplate(id);
    setCloneContestId("");
    setParticipantMode(tpl.participantMode);
    setRegistrationMode(tpl.registrationMode);
    setAutoCreateForm(tpl.autoCreateForm);
    setArenaRated(tpl.arenaRated);
    selectMascotClass(tpl.contestClass);
    setDurationHours(tpl.durationHours);
    setFreezeMinutes(tpl.freezeMinutesBeforeEnd);
    setIdePolicy(tpl.idePolicy);
    setJudgingMode(tpl.judgingMode);
    setJudgeBackend(tpl.judgeBackend);
    setDeliveryMode(tpl.deliveryMode);
    setVenue(tpl.venue);
    setLinkExistingDj(false);
  }

  function applyCloneContest(sourceId: string) {
    setCloneContestId(sourceId);
    setSeatMapTemplateId("");
    if (!sourceId) {
      applyTemplate("psut_lab");
      return;
    }
    const source = pastContests.find((c) => c.id === sourceId);
    if (!source) return;
    const defaults = buildCloneFormDefaults(source);
    setActiveTemplate(null);
    setParticipantMode(defaults.participantMode);
    setRegistrationMode(defaults.registrationMode);
    setAutoCreateForm(defaults.autoCreateForm);
    setArenaRated(defaults.arenaRated);
    selectMascotClass(defaults.contestClass);
    setDurationHours(defaults.durationHours);
    setFreezeMinutes(defaults.freezeMinutesBeforeEnd);
    setIdePolicy(defaults.idePolicy);
    setJudgingMode(defaults.judgingMode);
    setJudgeBackend(defaults.judgeBackend);
    setDeliveryMode(defaults.deliveryMode);
    setVenue(defaults.venue);
    setLinkExistingDj(false);
  }

  function handleSelectFormat(next: "team" | "solo" | "both") {
    setActiveTemplate(null);
    setParticipantMode(next);
    if (next === "solo") {
      setRegistrationMode("self_register");
      setAutoCreateForm(false);
      setArenaRated(true);
    } else if (next === "both") {
      setRegistrationMode("self_register");
      setAutoCreateForm(false);
      setArenaRated(false);
    } else {
      setAutoCreateForm(true);
      setArenaRated(false);
    }
  }

  function resetFormState() {
    setError(null);
    setSeatMapTemplateId("");
    applyTemplate("psut_lab");
  }

  function handleClose() {
    if (pending) return;
    resetFormState();
    setOpen(false);
  }

  const selectedCloneSource = cloneContestId
    ? pastContests.find((c) => c.id === cloneContestId) ?? null
    : null;

  return (
    <>
      <Button variant="primary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        + New ICPC Contest
      </Button>

      <Dialog
        open={open}
        onClose={handleClose}
        disableClose={pending}
        title="Create ICPC Contest"
        description="Pick a 1-click template or clone a previous contest. Native PXL Judge, lab URL, and Projector key auto-provision in one step."
        size="lg"
        footer={
          <>
            <Button type="button" variant="ghost" disabled={pending} onClick={handleClose}>
              Cancel
            </Button>
            <Button type="submit" form="create-contest-form" variant="primary" disabled={pending}>
              {pending ? "Provisioning…" : "Create & Auto-Provision ▶"}
            </Button>
          </>
        }
      >
        <form
          id="create-contest-form"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            const fd = new FormData(e.currentTarget);
            if (linkExistingDj) {
              const trimmedDjId = String(fd.get("domjudgeContestId") ?? "").trim();
              if (!trimmedDjId) {
                setError("Enter an existing DOMjudge Contest ID.");
                return;
              }
              fd.set("domjudgeContestId", trimmedDjId);
            }
            const rawStart = String(fd.get("startsAt") ?? "").trim();
            if (rawStart) {
              const parsed = new Date(rawStart);
              if (!Number.isNaN(parsed.getTime())) {
                fd.set("startsAtIso", parsed.toISOString());
              }
            }
            start(async () => {
              try {
                const res = await createIcpcContestAction(fd);
                if (!res.ok) {
                  setError(res.error);
                  return;
                }
                resetFormState();
                setOpen(false);
                if (res.data?.slug) router.push(`/icpc/${encodeURIComponent(res.data.slug)}/admin`);
                else router.refresh();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Could not create contest.");
              }
            });
          }}
          className="grid gap-4 sm:grid-cols-2"
        >
          {/* Hidden fields so collapsed Advanced options always submit exact preset/cloned values */}
          <input type="hidden" name="participantMode" value={participantMode} />
          <input type="hidden" name="registrationMode" value={registrationMode} />
          <input type="hidden" name="idePolicy" value={idePolicy} />
          <input type="hidden" name="judgingMode" value={judgingMode} />
          <input type="hidden" name="judgeBackend" value={judgeBackend} />
          <input type="hidden" name="freezeMinutesBeforeEnd" value={String(freezeMinutes)} />
          <input type="hidden" name="deliveryMode" value={deliveryMode} />
          <input type="hidden" name="venue" value={venue} />
          {participantMode !== "solo" && seatMapTemplateId && (
            <input type="hidden" name="seatMapTemplateId" value={seatMapTemplateId} />
          )}
          {cloneContestId && <input type="hidden" name="cloneFromContestId" value={cloneContestId} />}
          {judgeBackend !== "native" && !linkExistingDj && (
            <input type="hidden" name="autoCreateDomjudge" value="on" />
          )}
          <input type="hidden" name="showSubmissionDetails" value="on" />

          {/* 1. 1-Click Templates & Clone Previous Contest */}
          <div className="space-y-3 rounded-[2px] border-[1.5px] border-line-soft bg-panel/70 p-3.5 sm:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs font-bold uppercase text-title">
                1-Click Templates
              </span>
              <span className="font-mono text-[11px] text-ink/65">
                Native PXL Judge + Autojudge by default
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Contest templates">
              {CONTEST_TEMPLATE_PRESETS.map((tpl) => {
                const selected = activeTemplate === tpl.id && !cloneContestId;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => applyTemplate(tpl.id)}
                    className={`flex cursor-pointer flex-col items-start gap-1 rounded-[2px] border-2 p-2.5 text-left transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                      selected
                        ? "border-acm bg-acm/15 text-title"
                        : "border-line-soft bg-surface text-ink hover:border-control"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="font-mono text-xs font-bold">
                        <span aria-hidden className="mr-1">{tpl.icon}</span>
                        {tpl.label}
                      </span>
                      {selected && <Badge tone="info">Selected</Badge>}
                    </div>
                    <p className="text-[11px] leading-snug text-ink/75">{tpl.description}</p>
                  </button>
                );
              })}
            </div>

            {pastContests.length > 0 && (
              <div className="space-y-1.5 border-t border-line-soft pt-2.5">
                <label
                  htmlFor="create-clone-contest"
                  className="block font-mono text-[11px] font-bold uppercase text-ink/75"
                >
                  Or Clone Setup From Previous Contest (optional)
                </label>
                <select
                  id="create-clone-contest"
                  value={cloneContestId}
                  onChange={(e) => applyCloneContest(e.target.value)}
                  className={`w-full rounded-[2px] border-[1.5px] border-control bg-surface px-2.5 py-1.5 font-mono text-xs text-ink ${FOCUS_RING}`}
                >
                  <option value="">None — start fresh from template above</option>
                  {pastContests.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.participantMode} · {Math.round(c.durationHours * 10) / 10}h)
                    </option>
                  ))}
                </select>
                {selectedCloneSource && (
                  <p className="font-mono text-[11px] text-acm-dark">
                    ✓ Copies seat map layout, balloon rules, staff (admins/judges/runners), IDE restrictions &amp; ceremony awards template from &ldquo;{selectedCloneSource.title}&rdquo;.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* 2. Contest Title */}
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="create-contest-title" className="block font-term text-sm uppercase text-ink/75">
              Contest Title
            </label>
            <input
              id="create-contest-title"
              name="title"
              required
              placeholder={participantMode === "solo" ? "e.g. PXL Round #1 (Bo)" : "e.g. PSUT Winter ICPC 2026"}
              className={`w-full border-2 border-control bg-surface px-3 py-2 font-term text-base ${FOCUS_RING}`}
            />
          </div>

          {/* 3. Start Time & Duration */}
          <div className="space-y-1">
            <label htmlFor="create-starts-at" className="block font-term text-sm uppercase text-ink/75">
              Start Time (local, optional)
            </label>
            <input
              id="create-starts-at"
              name="startsAt"
              type="datetime-local"
              className={`w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm ${FOCUS_RING}`}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="create-duration-hours" className="block font-term text-sm uppercase text-ink/75">
              Duration (hours)
            </label>
            <input
              id="create-duration-hours"
              name="durationHours"
              type="number"
              step="0.5"
              min="0.5"
              max="24"
              value={durationHours}
              onChange={(e) => {
                setActiveTemplate(null);
                setDurationHours(e.target.value);
              }}
              className={`w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm ${FOCUS_RING}`}
            />
          </div>

          {/* 4. Format & Registration */}
          <div className="space-y-3 rounded-[2px] border border-line-soft bg-subtle/50 p-3 sm:col-span-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block font-term text-sm uppercase text-ink/75">Format</span>
                <div className="grid grid-cols-3 gap-1" role="group" aria-label="Contest format">
                  {(
                    [
                      ["team", "Team"],
                      ["solo", "Solo"],
                      ["both", "Both"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={participantMode === mode}
                      onClick={() => handleSelectFormat(mode)}
                      className={`min-h-10 cursor-pointer rounded-[2px] border-2 px-2 py-1.5 font-mono text-xs font-bold uppercase transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                        participantMode === mode
                          ? "border-control bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                          : "border-line-soft bg-surface text-ink hover:border-control"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block font-term text-sm uppercase text-ink/75">Registration</span>
                <div className="grid grid-cols-2 gap-1" role="group" aria-label="Registration mode">
                  {(
                    [
                      ["self_register", "Open"],
                      ["staff_managed", "Closed (Staff)"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={registrationMode === mode}
                      onClick={() => {
                        setActiveTemplate(null);
                        setRegistrationMode(mode);
                      }}
                      className={`min-h-10 cursor-pointer rounded-[2px] border-2 px-2 py-1.5 font-mono text-xs font-bold uppercase transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                        registrationMode === mode
                          ? "border-control bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                          : "border-line-soft bg-surface text-ink hover:border-control"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {registrationMode === "self_register" && (
              <label className="flex cursor-pointer items-center gap-2 border-t border-line-soft pt-2.5 text-xs text-ink pointer-coarse:min-h-11">
                <input
                  type="checkbox"
                  name="autoCreateForm"
                  checked={autoCreateForm}
                  onChange={(e) => setAutoCreateForm(e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-acm"
                />
                <span>
                  {participantMode === "solo"
                    ? "Use a registration form instead of 1-click button (adds a pre-linked Solo form)"
                    : "Auto-create & link Registration Form (Arena Team prefill + Team Finder + auto-sync)"}
                </span>
              </label>
            )}

            {participantMode === "solo" ? (
              <div className="space-y-3 border-t border-line-soft pt-3">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-ink pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    name="arenaRated"
                    checked={arenaRated}
                    onChange={(e) => setArenaRated(e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-acm"
                  />
                  <span className="font-mono text-xs font-bold uppercase">Count toward PXL Arena Rating</span>
                  <Badge tone="info">ALL-TIME + SEMESTER</Badge>
                </label>

                <input type="hidden" name="contestClass" value={contestClass} />
                <div className="grid gap-2 sm:grid-cols-2">
                  {CONTEST_CLASS_ORDER.map((id) => {
                    const def = CONTEST_CLASSES[id];
                    const selected = contestClass === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => selectMascotClass(id)}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-[2px] border-2 px-2.5 py-2 text-left transition-colors pointer-coarse:min-h-11 ${FOCUS_RING} ${
                          selected
                            ? "border-acm bg-acm/10"
                            : "border-line-soft bg-surface hover:border-control hover:bg-beige/30"
                        }`}
                      >
                        <MascotClassIcon contestClass={id} size={24} />
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-ink">{def.name}</div>
                          <div className="truncate text-[11px] text-ink/65">{def.tagline}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {arenaRated ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <label htmlFor="create-rated-min" className="block font-term text-xs uppercase text-ink/75">
                        Min Arena Rating
                      </label>
                      <input
                        id="create-rated-min"
                        name="ratedMinRating"
                        type="number"
                        min={0}
                        max={4000}
                        placeholder="No floor"
                        value={ratedMin}
                        onChange={(e) => setRatedMin(e.target.value)}
                        className={`w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs ${FOCUS_RING}`}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="create-rated-max" className="block font-term text-xs uppercase text-ink/75">
                        Max Arena Rating
                      </label>
                      <input
                        id="create-rated-max"
                        name="ratedMaxRating"
                        type="number"
                        min={0}
                        max={4000}
                        placeholder="No cap"
                        value={ratedMax}
                        onChange={(e) => setRatedMax(e.target.value)}
                        className={`w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs ${FOCUS_RING}`}
                      />
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-ink pointer-coarse:min-h-11">
                      <input
                        type="checkbox"
                        name="allowUnrated"
                        checked={allowUnrated}
                        onChange={(e) => setAllowUnrated(e.target.checked)}
                        className="h-4 w-4 shrink-0 accent-acm"
                      />
                      <span>Unrated members rated</span>
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* 5. Seat Map Template (shown for onsite/team contests) */}
          {participantMode !== "solo" && (
            <div className="space-y-1 sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="create-seat-map" className="block font-term text-sm uppercase text-ink/75">
                  Seat Map Template (optional)
                </label>
                <Link
                  href="/icpc?tab=seat-maps"
                  className={`font-mono text-[11px] text-acm-dark underline ${FOCUS_RING}`}
                >
                  Configure Seat Maps →
                </Link>
              </div>
              {seatMapTemplates.length > 0 ? (
                <select
                  id="create-seat-map"
                  value={seatMapTemplateId}
                  onChange={(e) => setSeatMapTemplateId(e.target.value)}
                  className={`w-full border-2 border-control bg-surface px-3 py-2 font-term text-base ${FOCUS_RING}`}
                >
                  <option value="">
                    {selectedCloneSource
                      ? `Keep cloned seat map from "${selectedCloneSource.title}"`
                      : "None (configure seat map later)"}
                  </option>
                  {seatMapTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.labCount} {tpl.labCount === 1 ? "lab" : "labs"} · {tpl.totalPcs} PCs)
                    </option>
                  ))}
                </select>
              ) : (
                <p className="border border-line/30 bg-surface/60 px-3 py-2 font-mono text-xs text-ink/65">
                  {selectedCloneSource
                    ? `Seat map layout will be cloned from "${selectedCloneSource.title}" if configured.`
                    : "No saved seat maps yet — configure one in Seat Maps anytime."}
                </p>
              )}
            </div>
          )}

          {/* 6. Collapsed Advanced Options (Engine, Judging Mode, IDE Policy, Slug/Code, DOMjudge) */}
          <div className="sm:col-span-2">
            <CollapsibleCard
              title="Advanced options"
              subtitle={`Engine: ${judgeBackend === "native" ? "Native PXL" : judgeBackend === "shadow" ? "Shadow" : "DOMjudge"} · Judging: ${judgingMode} · ${idePolicy === "strict_ide" ? "Strict IDE" : "Open IDE"} · Freeze: ${freezeMinutes}m`}
              bodyClassName="grid gap-3 sm:grid-cols-2"
            >
              <div className="space-y-1">
                <label htmlFor="create-ide-policy" className="block font-term text-xs uppercase text-ink/75">
                  IDE &amp; Proctoring Policy
                </label>
                <select
                  id="create-ide-policy"
                  value={idePolicy}
                  onChange={(e) => {
                    setActiveTemplate(null);
                    setIdePolicy(e.target.value === "open_ide" ? "open_ide" : "strict_ide");
                  }}
                  className={`w-full border border-control bg-surface px-2.5 py-1.5 font-term text-sm ${FOCUS_RING}`}
                >
                  <option value="strict_ide">Strict PXL IDE Only (Contest Lockdown)</option>
                  <option value="open_ide">Open IDE (PXL IDE + Local Upload)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="create-judging-mode" className="block font-term text-xs uppercase text-ink/75">
                  Default Judging Mode
                </label>
                <select
                  id="create-judging-mode"
                  value={judgingMode}
                  onChange={(e) => {
                    setActiveTemplate(null);
                    const v = e.target.value;
                    setJudgingMode(v === "auto_manual" || v === "manual" ? v : "auto");
                  }}
                  className={`w-full border border-control bg-surface px-2.5 py-1.5 font-term text-sm ${FOCUS_RING}`}
                >
                  <option value="auto">Autojudge (Instant Verdicts)</option>
                  <option value="auto_manual">Autojudge + Manual Review (Hybrid)</option>
                  <option value="manual">Manual Only (Human Verdict)</option>
                </select>
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="create-judge-backend" className="block font-term text-xs uppercase text-ink/75">
                  Judge Engine
                </label>
                <select
                  id="create-judge-backend"
                  value={judgeBackend}
                  onChange={(e) => {
                    setActiveTemplate(null);
                    const v = e.target.value;
                    setJudgeBackend(v === "shadow" || v === "domjudge" ? v : "native");
                  }}
                  className={`w-full border border-control bg-surface px-2.5 py-1.5 font-term text-sm ${FOCUS_RING}`}
                >
                  <option value="native">Native PXL Judge (Recommended Default)</option>
                  <option value="shadow">Shadow Mode (Native + DOMjudge Backup Mirror)</option>
                  <option value="domjudge">DOMjudge (Legacy Backup Engine)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="create-slug" className="block font-term text-xs uppercase text-ink/75">
                  URL Slug (auto-generated if blank)
                </label>
                <input
                  id="create-slug"
                  name="slug"
                  placeholder="psut-winter-2026"
                  className={`w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs ${FOCUS_RING}`}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="create-short-code" className="block font-term text-xs uppercase text-ink/75">
                  Short Lab Code (/c/CODE)
                </label>
                <input
                  id="create-short-code"
                  name="shortCode"
                  placeholder="PSUT26"
                  className={`w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs uppercase ${FOCUS_RING}`}
                />
              </div>

              <div className="sm:col-span-2 space-y-1.5 border-t border-line-soft pt-2">
                <label className="flex min-h-8 cursor-pointer items-center gap-2 font-term text-xs text-ink/80 pointer-coarse:min-h-11">
                  <input type="checkbox" name="blockPostAcSubmissions" className="h-4 w-4 shrink-0 accent-acm" />
                  <span>Block re-submissions after Accepted (otherwise allow with warning &amp; no penalty)</span>
                </label>

                <label className="flex min-h-8 cursor-pointer items-center gap-2 font-term text-xs text-ink/80 pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    checked={linkExistingDj}
                    onChange={(e) => setLinkExistingDj(e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-acm"
                  />
                  <span>Link to an existing DOMjudge backup contest ID (optional)</span>
                </label>

                {linkExistingDj && (
                  <input
                    name="domjudgeContestId"
                    aria-label="Existing DOMjudge backup contest ID"
                    placeholder="Existing DOMjudge External ID or CID (e.g. pcpc25)"
                    className={`w-full border-2 border-control bg-surface px-2.5 py-1.5 font-mono text-xs ${FOCUS_RING}`}
                  />
                )}
              </div>
            </CollapsibleCard>
          </div>

          {error && (
            <p
              role="alert"
              className="sm:col-span-2 rounded-[2px] border-2 border-signal bg-signal/10 px-3 py-2 font-mono text-xs text-rose-800 dark:text-rose-200"
            >
              {error}
            </p>
          )}
        </form>
      </Dialog>
    </>
  );
}
