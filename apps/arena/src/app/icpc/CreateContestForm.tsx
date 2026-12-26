"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CONTEST_CLASSES, CONTEST_CLASS_ORDER, type ContestClassId } from "@pxl/rating";
import { MascotClassIcon } from "@/components/ArenaRatingUi";
import type { SeatMapTemplateMeta } from "@/lib/icpc-seat-map";
import { Badge, Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { createIcpcContestAction } from "./actions";

export function CreateContestForm({
  seatMapTemplates = [],
}: {
  seatMapTemplates?: SeatMapTemplateMeta[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [participantMode, setParticipantMode] = useState<"team" | "solo" | "both">("team");
  const [registrationMode, setRegistrationMode] = useState<"staff_managed" | "self_register">("staff_managed");
  const [autoCreateForm, setAutoCreateForm] = useState(true);
  const [arenaRated, setArenaRated] = useState(true);
  const [contestClass, setContestClass] = useState<ContestClassId>("bo");
  const [ratedMin, setRatedMin] = useState<string>("");
  const [ratedMax, setRatedMax] = useState<string>("");
  const [allowUnrated, setAllowUnrated] = useState(true);
  const [judgeBackend, setJudgeBackend] = useState<"native" | "shadow" | "domjudge">("native");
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

  function handleSelectFormat(next: "team" | "solo" | "both") {
    setParticipantMode(next);
    if (next === "solo") {
      setRegistrationMode("self_register");
      setAutoCreateForm(false);
    } else if (next === "both") {
      setRegistrationMode("self_register");
      setAutoCreateForm(true);
    } else {
      setAutoCreateForm(true);
    }
  }

  function handleClose() {
    if (pending) return;
    setError(null);
    setParticipantMode("team");
    setRegistrationMode("staff_managed");
    setAutoCreateForm(true);
    setArenaRated(true);
    selectMascotClass("bo");
    setJudgeBackend("native");
    setLinkExistingDj(false);
    setOpen(false);
  }

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        + New ICPC Contest
      </Button>

      <Dialog
        open={open}
        onClose={handleClose}
        title="Create ICPC Contest"
        description="Auto-provisions lab login URL, Projector key, and judging backend in one step."
        size="lg"
      >

      <form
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
              setParticipantMode("team");
              setRegistrationMode("staff_managed");
              setAutoCreateForm(true);
              setArenaRated(true);
              selectMascotClass("bo");
              setJudgeBackend("native");
              setLinkExistingDj(false);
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
        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="create-contest-title" className="block font-term text-sm uppercase text-ink/75">
            Contest Title
          </label>
          <input
            id="create-contest-title"
            name="title"
            required
            placeholder={participantMode === "solo" ? "e.g. PXL Round #1 (Bo)" : "e.g. PSUT Winter ICPC 2026"}
            className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
          />
        </div>

        {/* Two Plain Controls: Format [ Team | Solo | Both ] & Registration [ Open | Closed ] */}
        <div className="space-y-3 rounded-[2px] border border-line-soft bg-subtle/50 p-3 sm:col-span-2">
          <input type="hidden" name="participantMode" value={participantMode} />
          <input type="hidden" name="registrationMode" value={registrationMode} />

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
                    className={`min-h-10 cursor-pointer rounded-[2px] border-2 px-2 py-1.5 font-mono text-xs font-bold uppercase transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
                      participantMode === mode
                        ? "border-control bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-line-soft bg-surface text-ink hover:border-control"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-ink/70">
                {participantMode === "team"
                  ? "Team entries (2–3 members)."
                  : participantMode === "solo"
                    ? "Individual contestants (optional Arena Rating)."
                    : "Allows both teams and solo contestants in the same contest."}
              </p>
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
                    onClick={() => setRegistrationMode(mode)}
                    className={`min-h-10 cursor-pointer rounded-[2px] border-2 px-2 py-1.5 font-mono text-xs font-bold uppercase transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
                      registrationMode === mode
                        ? "border-control bg-acm text-white shadow-[2px_2px_0_0_var(--color-shadow)]"
                        : "border-line-soft bg-surface text-ink hover:border-control"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-ink/70">
                {registrationMode === "self_register"
                  ? participantMode === "solo"
                    ? autoCreateForm
                      ? "Creates a short pre-linked Solo registration form."
                      : "1-click Arena registration (or link a Solo form later)."
                    : autoCreateForm
                      ? "Students register via linked form (with Arena Team prefill & auto-sync)."
                      : "You can create or link a registration form later in Admin Studio."
                  : "Passcode-only / staff-managed roster (CSV or manual import)."}
              </p>
            </div>
          </div>

          {registrationMode === "self_register" && (
            <label className="flex cursor-pointer items-center gap-2 border-t border-line-soft pt-2.5 text-xs text-ink pointer-coarse:min-h-11">
              <input
                type="checkbox"
                name="autoCreateForm"
                checked={autoCreateForm}
                onChange={(e) => setAutoCreateForm(e.target.checked)}
                className="h-4 w-4 accent-acm"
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
              <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  name="arenaRated"
                  checked={arenaRated}
                  onChange={(e) => setArenaRated(e.target.checked)}
                  className="h-4 w-4 accent-acm"
                />
                <span className="font-mono text-xs font-bold uppercase">Count toward PXL Arena Rating</span>
                <Badge tone="info">ALL-TIME + SEMESTER</Badge>
              </label>

              <input type="hidden" name="contestClass" value={contestClass} />
              <div className="space-y-1.5">
                <p className="font-term text-xs uppercase text-ink/75">Mascot Contest Class (auto-fills rating band)</p>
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
                        className={`flex cursor-pointer items-center gap-2.5 rounded-[2px] border-2 px-2.5 py-2 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2 pointer-coarse:min-h-11 ${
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
                      className="w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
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
                      className="w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-ink">
                    <input
                      type="checkbox"
                      name="allowUnrated"
                      checked={allowUnrated}
                      onChange={(e) => setAllowUnrated(e.target.checked)}
                      className="h-4 w-4 accent-acm"
                    />
                    <span>Unrated members rated</span>
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="space-y-1">
          <label htmlFor="create-starts-at" className="block font-term text-sm uppercase text-ink/75">
            Start Time (local, optional)
          </label>
          <input
            id="create-starts-at"
            name="startsAt"
            type="datetime-local"
            className="w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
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
            defaultValue="5"
            className="w-full border-2 border-control bg-surface px-3 py-2 font-mono text-sm focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="create-ide-policy" className="block font-term text-sm uppercase text-ink/75">
            IDE &amp; Proctoring Policy
          </label>
          <select
            id="create-ide-policy"
            name="idePolicy"
            defaultValue="strict_ide"
            className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
          >
            <option value="strict_ide">Strict PXL IDE Only (Contest Lockdown)</option>
            <option value="open_ide">Open IDE (PXL IDE + Local Upload)</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="create-judging-mode" className="block font-term text-sm uppercase text-ink/75">
            Default Judging Mode
          </label>
          <select
            id="create-judging-mode"
            name="judgingMode"
            defaultValue="auto"
            aria-describedby="create-judging-mode-hint"
            className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
          >
            <option value="auto">Autojudge (Instant Verdicts)</option>
            <option value="auto_manual">Autojudge + Manual Review (Hybrid)</option>
            <option value="manual">Manual Only (Human Verdict, Switch Anytime)</option>
          </select>
          <p id="create-judging-mode-hint" className="font-term text-xs text-ink/70">
            Switch any problem live between Auto, Hybrid, and Manual without restarting or rejudging.
          </p>
        </div>

        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="create-judge-backend" className="block font-term text-sm uppercase text-ink/75">
            Judge Engine
          </label>
          <select
            id="create-judge-backend"
            name="judgeBackend"
            value={judgeBackend}
            onChange={(e) => {
              const v = e.target.value;
              setJudgeBackend(v === "shadow" || v === "domjudge" ? v : "native");
            }}
            aria-describedby="create-judge-backend-hint"
            className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
          >
            <option value="native">Native PXL Judge (Recommended Default)</option>
            <option value="shadow">Shadow Mode (Native + DOMjudge Backup Mirror)</option>
            <option value="domjudge">DOMjudge (Legacy Backup Engine)</option>
          </select>
          <p id="create-judge-backend-hint" className="font-term text-xs text-ink/70">
            You can switch engines, attach a LAN node, or link a DOMjudge backup anytime from Admin Studio.
          </p>
        </div>

        <div className="space-y-1 sm:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="create-seat-map" className="block font-term text-sm uppercase text-ink/75">
              Seat Map Template (optional)
            </label>
            <Link
              href="/icpc?tab=seat-maps"
              className="font-mono text-[11px] text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
            >
              Configure Seat Maps →
            </Link>
          </div>
          {seatMapTemplates.length > 0 ? (
            <select
              id="create-seat-map"
              name="seatMapTemplateId"
              defaultValue=""
              className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
            >
              <option value="">None (configure seat map later)</option>
              {seatMapTemplates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.labCount} {tpl.labCount === 1 ? "lab" : "labs"} · {tpl.totalPcs} PCs)
                </option>
              ))}
            </select>
          ) : (
            <p className="border border-line/30 bg-surface/60 px-3 py-2 font-mono text-xs text-ink/65">
              No saved seat maps yet — configure one in{" "}
              <Link
                href="/icpc?tab=seat-maps"
                className="underline text-acm-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                Seat Maps
              </Link>{" "}
              to attach it automatically to new contests.
            </p>
          )}
        </div>

        {judgeBackend !== "native" && !linkExistingDj && (
          <input type="hidden" name="autoCreateDomjudge" value="on" />
        )}
        <input type="hidden" name="showSubmissionDetails" value="on" />

        <details className="sm:col-span-2 border border-control/70 bg-surface/60 px-3.5 py-2.5">
          <summary className="cursor-pointer font-mono text-xs font-bold uppercase text-ink/75 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber">
            Customize slug, short code &amp; advanced options
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="create-slug" className="block font-term text-xs uppercase text-ink/75">
                URL Slug (auto-generated if blank)
              </label>
              <input
                id="create-slug"
                name="slug"
                placeholder="psut-winter-2026"
                className="w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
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
                className="w-full border border-control bg-surface px-2.5 py-1.5 font-mono text-xs uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              />
            </div>

            <div className="sm:col-span-2 space-y-1 border-t border-line/20 pt-2">
              <label className="flex min-h-8 items-center gap-2 font-term text-xs text-ink/80">
                <input type="checkbox" name="blockPostAcSubmissions" className="h-4 w-4 accent-acm" />
                Block re-submissions after Accepted (otherwise allow with warning &amp; no penalty)
              </label>

              <label className="flex min-h-8 items-center gap-2 font-term text-xs text-ink/80">
                <input
                  type="checkbox"
                  checked={linkExistingDj}
                  onChange={(e) => setLinkExistingDj(e.target.checked)}
                  className="h-4 w-4 accent-acm"
                />
                <span>Link to an existing DOMjudge backup contest ID (optional)</span>
              </label>

              {linkExistingDj && (
                <input
                  name="domjudgeContestId"
                  aria-label="Existing DOMjudge backup contest ID"
                  placeholder="Existing DOMjudge External ID or CID (e.g. pcpc25)"
                  className="w-full border-2 border-control bg-surface px-2.5 py-1.5 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                />
              )}
            </div>
          </div>
        </details>

        <p className="sm:col-span-2 font-mono text-[11px] text-ink/70">
          {linkExistingDj
            ? "Links to the specified DOMjudge backup contest ID and provisions short lab login URL and Projector key."
            : judgeBackend === "native"
              ? "Runs on PXL Native Workers with zero DOMjudge dependency. Auto-provisions short lab login URL and Projector key in one step."
              : "Auto-provisions DOMjudge backup contest (+2h headroom), short lab login URL, and Projector key in one step."}
        </p>

        {error && (
          <p
            role="alert"
            className="sm:col-span-2 border-2 border-signal bg-signal/10 px-3 py-2 font-term text-base text-signal"
          >
            {error}
          </p>
        )}

        <div className="sm:col-span-2 flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" disabled={pending} onClick={handleClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? "Provisioning…" : "Create & Auto-Provision ▶"}
          </Button>
        </div>
      </form>
      </Dialog>
    </>
  );
}
