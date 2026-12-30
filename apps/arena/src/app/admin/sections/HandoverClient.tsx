"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { FormResult } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { Window } from "@/components/Window";
import {
  HANDOVER_DOC_URL,
  HANDOVER_EXTERNAL_CHECKLIST,
  HANDOVER_STEPS,
  type HandoverStepId,
} from "@/lib/handover-core";
import type { PingServiceId, SystemHealthSnapshot } from "@/lib/system-health-core";
import {
  handoverAssignRolesAction,
  handoverStartSemesterAction,
  handoverSyncCodeforcesAction,
} from "../handover-actions";
import { pingIntegrationAction } from "../system-setup-actions";

type OfficerRow = {
  userId: string;
  name: string;
  email: string | null;
  handle: string | null;
  roles: string[];
  isLegacySuper: boolean;
};

type RoleOption = {
  slug: string;
  name: string;
  description: string;
  isSuper: boolean;
};

type Props = {
  actorId: string;
  isSuper: boolean;
  canManageRoles: boolean;
  canManageTraining: boolean;
  currentSemester: {
    id: string;
    slug: string;
    name: string;
    startsAtIso: string;
    students: number;
    lectures: number;
    resources: number;
    trainers: number;
    heads: string[];
    trackCount: number;
  };
  archivedSemesters: Array<{ id: string; slug: string; name: string }>;
  suggestedName: string;
  defaultStartDate: string;
  roleOptions: RoleOption[];
  officers: OfficerRow[];
  discordSummary: {
    guildConnected: boolean;
    announcementsBound: boolean;
  };
  health: SystemHealthSnapshot;
};

export function HandoverClient({
  actorId,
  isSuper,
  canManageRoles,
  canManageTraining,
  currentSemester,
  archivedSemesters,
  suggestedName,
  defaultStartDate,
  roleOptions,
  officers,
  discordSummary,
  health,
}: Props) {
  const router = useRouter();
  const [stepIdx, setStepIdx] = useState(0);
  const currentStep = HANDOVER_STEPS[stepIdx];

  // Step 1 state: explicit archive confirmation checkbox
  const [archiveReviewed, setArchiveReviewed] = useState(false);

  // Step 2 state: controlled New Semester inputs
  const [semName, setSemName] = useState(suggestedName);
  const [semStarts, setSemStarts] = useState(defaultStartDate);
  const [semConfirm, setSemConfirm] = useState("");
  const [copyTrainers, setCopyTrainers] = useState(true);
  const [copyHeads, setCopyHeads] = useState(true);
  const [semesterState, semesterAction] = useActionState(handoverStartSemesterAction, undefined);
  const [rolledOverInfo, setRolledOverInfo] = useState<{ created: string; archived?: string } | null>(null);
  const [allowExtraRollover, setAllowExtraRollover] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSemName(suggestedName);
    }, 0);
    return () => clearTimeout(timer);
  }, [currentSemester.id, suggestedName]);

  useEffect(() => {
    if (!semesterState?.ok) return;
    const timer = setTimeout(() => {
      if (semesterState.createdSemesterName) {
        setRolledOverInfo({
          created: semesterState.createdSemesterName,
          archived: semesterState.archivedSemesterName,
        });
        setAllowExtraRollover(false);
      }
      setSemConfirm("");
    }, 0);
    return () => clearTimeout(timer);
  }, [semesterState]);

  // Step 3 state: Assign / edit officer roles cleanly without raw JSON
  const [officerIdentifier, setOfficerIdentifier] = useState("");
  const [editingUserId, setEditingUserId] = useState<string>("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [roleState, roleAction] = useActionState(handoverAssignRolesAction, undefined);
  const [roleChangesCount, setRoleChangesCount] = useState(0);

  useEffect(() => {
    if (!roleState?.ok) return;
    const timer = setTimeout(() => {
      if (roleState.changed) {
        setRoleChangesCount((c) => c + 1);
      }
      setEditingUserId("");
      setOfficerIdentifier("");
      setSelectedRoles([]);
    }, 0);
    return () => clearTimeout(timer);
  }, [roleState]);

  const superRoleSlugs = useMemo(
    () => new Set(roleOptions.filter((r) => r.isSuper).map((r) => r.slug)),
    [roleOptions],
  );

  const toggleRole = (slug: string) => {
    setSelectedRoles((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  const loadOfficerIntoEditor = (officer: OfficerRow) => {
    setEditingUserId(officer.userId);
    setOfficerIdentifier(officer.handle ?? officer.email ?? officer.name);
    setSelectedRoles([...officer.roles]);
  };

  const clearRoleEditor = () => {
    setEditingUserId("");
    setOfficerIdentifier("");
    setSelectedRoles([]);
  };

  // Step 4 state: live integration pings + Codeforces sync
  const [pinging, setPinging] = useState<Partial<Record<PingServiceId, boolean>>>({});
  const [pingResults, setPingResults] = useState<
    Partial<Record<PingServiceId, { ok: boolean; message: string }>>
  >({});
  const [syncPending, startSync] = useTransition();
  const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [refreshing, startRefresh] = useTransition();

  const anyPinging = Object.values(pinging).some(Boolean);

  const runPing = async (service: PingServiceId) => {
    setPinging((prev) => ({ ...prev, [service]: true }));
    try {
      const res = await pingIntegrationAction(service);
      setPingResults((prev) => ({ ...prev, [service]: { ok: res.ok, message: res.message } }));
    } catch {
      setPingResults((prev) => ({
        ...prev,
        [service]: { ok: false, message: "Live test failed unexpectedly." },
      }));
    } finally {
      setPinging((prev) => ({ ...prev, [service]: false }));
    }
  };

  const runAllPings = async () => {
    if (anyPinging) return;
    const services = health.items
      .map((i) => i.pingService)
      .filter((s): s is PingServiceId => Boolean(s) && (s !== "discord_webhook" || isSuper));
    await Promise.all(services.map((svc) => runPing(svc)));
  };

  const triggerSync = () => {
    startSync(async () => {
      try {
        const res = await handoverSyncCodeforcesAction();
        setSyncMessage({ ok: res.ok, text: res.message });
      } catch {
        setSyncMessage({ ok: false, text: "Codeforces sync failed unexpectedly." });
      }
    });
  };

  // Step 5 state: interactive HANDOVER.md external checklist + copy summary
  const [checkedExternal, setCheckedExternal] = useState<Record<string, boolean>>({});
  const [copiedSummary, setCopiedSummary] = useState(false);

  const toggleExternal = (id: string) => {
    setCheckedExternal((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const externalDoneCount = HANDOVER_EXTERNAL_CHECKLIST.filter((c) => checkedExternal[c.id]).length;

  const isStepComplete = (id: HandoverStepId): boolean => {
    if (id === "archive") return archiveReviewed || Boolean(rolledOverInfo);
    if (id === "semester") return Boolean(rolledOverInfo);
    if (id === "roles") return roleChangesCount > 0;
    if (id === "integrations") {
      return Object.values(pingResults).some((r) => r?.ok) || Boolean(syncMessage?.ok);
    }
    return externalDoneCount === HANDOVER_EXTERNAL_CHECKLIST.length;
  };

  const copySummaryText = async () => {
    const lines = [
      `PSUT ACM PXL Arena — Semester & Committee Handover Summary`,
      `Active Semester: ${currentSemester.name} (started ${currentSemester.startsAtIso.slice(0, 10)})`,
      rolledOverInfo
        ? `Rollover completed: started ${rolledOverInfo.created}${rolledOverInfo.archived ? `, archived ${rolledOverInfo.archived}` : ""}`
        : `Semester archive reviewed: ${archiveReviewed ? "Yes" : "Pending"}`,
      `Officer role updates applied: ${roleChangesCount}`,
      `System health: ${health.counts.ready} Ready · ${health.counts.warning} Optional/Degraded · ${health.counts.error} Misconfigured`,
      `External HANDOVER.md items checked: ${externalDoneCount}/${HANDOVER_EXTERNAL_CHECKLIST.length}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      // Clipboard unavailable in insecure context
    }
  };

  const assignableRoles = roleOptions.filter((r) => isSuper || !r.isSuper);
  const showRolloverForm = !rolledOverInfo || allowExtraRollover;

  return (
    <div className="space-y-6">
      {/* Guided 5-Step Progress Bar */}
      <Window title="START NEW SEMESTER & COMMITTEE HANDOVER">
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-ink/80">
            Transition PSUT ACM to a new semester and incoming committee in 5 calm, archive-safe steps.{" "}
            <strong>Historical semesters, solves, ratings, and lectures are never deleted.</strong>
          </p>

          <nav aria-label="Semester handover wizard steps">
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {HANDOVER_STEPS.map((s, idx) => {
                const active = idx === stepIdx;
                const done = isStepComplete(s.id);
                return (
                  <li key={s.id} className="min-w-0">
                    <button
                      type="button"
                      aria-current={active ? "step" : undefined}
                      onClick={() => setStepIdx(idx)}
                      className={`flex h-full w-full cursor-pointer flex-col items-start gap-1 border-2 px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber ${
                        active
                          ? "border-line bg-navy text-paper shadow-[2px_2px_0_0_var(--color-shadow)] dark:border-acm dark:bg-acm-hover dark:text-white"
                          : done
                            ? "border-line bg-phosphor/25 text-title hover:border-line"
                            : "border-line-soft bg-surface text-ink hover:border-line"
                      }`}
                    >
                      <span className="flex w-full items-center justify-between gap-1 font-pixel text-[7px] uppercase">
                        <span>STEP {s.number}</span>
                        {done && (
                          <>
                            <span aria-hidden="true">✓</span>
                            <span className="sr-only">Completed</span>
                          </>
                        )}
                      </span>
                      <span className="break-words text-xs font-semibold leading-tight">
                        {s.shortLabel}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <div className="border-t border-line-soft pt-2.5 text-xs text-ink/80">
            <strong className="font-pixel text-[8px] uppercase text-title">
              STEP {currentStep.number} · {currentStep.label.toUpperCase()}
            </strong>
            <span className="ml-2">{currentStep.subtitle}</span>
          </div>
        </div>
      </Window>

      {/* STEP 1 — ARCHIVE PREVIOUS SEMESTER */}
      {currentStep.id === "archive" && (
        <Window title="STEP 1 · ARCHIVE PREVIOUS SEMESTER (READ-ONLY GUARANTEE)">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="border-2 border-line bg-surface p-3">
                <span className="block font-pixel text-[7px] uppercase text-ink/70">ENDING SEMESTER</span>
                <span className="mt-1 block font-pixel text-xs text-title">{currentSemester.name}</span>
                <span className="block font-mono text-[11px] text-ink/75">
                  since {currentSemester.startsAtIso.slice(0, 10)}
                </span>
              </div>
              <div className="border-2 border-line bg-surface p-3">
                <span className="block font-pixel text-[7px] uppercase text-ink/70">ENROLLED STUDENTS</span>
                <span className="mt-1 block font-pixel text-base text-title">{currentSemester.students}</span>
                <span className="block font-mono text-[11px] text-ink/75">
                  across {currentSemester.trackCount} tracks
                </span>
              </div>
              <div className="border-2 border-line bg-surface p-3">
                <span className="block font-pixel text-[7px] uppercase text-ink/70">LECTURES &amp; RESOURCES</span>
                <span className="mt-1 block font-pixel text-base text-title">
                  {currentSemester.lectures} / {currentSemester.resources}
                </span>
                <span className="block font-mono text-[11px] text-ink/75">preserved forever</span>
              </div>
              <div className="border-2 border-line bg-surface p-3">
                <span className="block font-pixel text-[7px] uppercase text-ink/70">TRAINING STAFF</span>
                <span className="mt-1 block font-pixel text-base text-title">{currentSemester.trainers}</span>
                <span className="block break-words font-mono text-[11px] text-ink/75">
                  Heads: {currentSemester.heads.join(", ") || "none set"}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 border-2 border-line-soft bg-panel p-3.5 text-xs leading-relaxed text-ink">
              <div className="font-pixel text-[8px] uppercase text-title">WHAT HAPPENS WHEN YOU ROLL OVER</div>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  <strong>{currentSemester.name}</strong> is stamped with an end date and moved to the read-only archive
                  at <code>/training?semester={currentSemester.slug}</code>.
                </li>
                <li>
                  Zero data is deleted: every lecture, problem sheet, submission, Arena rating, badge, and student list
                  stays browsable forever.
                </li>
                <li>
                  Enrolled student rosters start fresh for the new semester, while Trainers and Head(s) of Training can
                  be carried over in Step 2.
                </li>
                <li>
                  Semester podium badges for <strong>{currentSemester.name}</strong> are refreshed automatically in the
                  background.
                </li>
              </ul>
            </div>

            {archivedSemesters.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-pixel text-[7px] uppercase text-ink/70">EXISTING ARCHIVE:</span>
                {archivedSemesters.slice(0, 8).map((s) => (
                  <Link key={s.id} href={`/training?semester=${s.slug}`} className="chip font-mono text-xs">
                    {s.name} ↗
                  </Link>
                ))}
              </div>
            )}

            <label className="flex cursor-pointer items-start gap-2.5 border-2 border-line-soft bg-surface p-3 text-xs">
              <input
                type="checkbox"
                checked={archiveReviewed}
                onChange={(e) => setArchiveReviewed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-acm"
              />
              <span>
                I have reviewed <strong>{currentSemester.name}</strong>&apos;s snapshot and confirmed we are ready to
                archive it (or skip Step 2 if the new semester was already created).
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setStepIdx(1)} className="btn">
                NEXT: CREATE NEW SEMESTER →
              </button>
            </div>
          </div>
        </Window>
      )}

      {/* STEP 2 — CREATE NEW SEMESTER */}
      {currentStep.id === "semester" && (
        <Window title="STEP 2 · CREATE NEW SEMESTER">
          <div className="space-y-4">
            {rolledOverInfo && (
              <div
                role="status"
                className="space-y-2 border-2 border-line bg-phosphor px-3.5 py-2.5 text-xs font-semibold text-console"
              >
                <p>
                  ✓ Started <strong>{rolledOverInfo.created}</strong>
                  {rolledOverInfo.archived ? ` and archived ${rolledOverInfo.archived} read-only.` : "."} Proceed to
                  Step 3 to assign incoming committee roles.
                </p>
                {!allowExtraRollover && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button type="button" onClick={() => setStepIdx(2)} className="btn !text-[8px]">
                      CONTINUE TO STEP 3 →
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllowExtraRollover(true)}
                      className="cursor-pointer font-mono text-xs underline"
                    >
                      Start another rollover anyway
                    </button>
                  </div>
                )}
              </div>
            )}

            {canManageTraining ? (
              showRolloverForm ? (
                <form action={semesterAction} className="space-y-4">
                  <p className="text-xs leading-relaxed text-ink/80">
                    Currently active: <strong className="text-title">{currentSemester.name}</strong>. Creating the next
                    semester archives <strong>{currentSemester.name}</strong> and resets the &ldquo;Most improved&rdquo;
                    season clock to the new start date.
                  </p>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="hw-sem-name" className="label block">
                        New Semester Name
                      </label>
                      <input
                        id="hw-sem-name"
                        name="name"
                        required
                        minLength={3}
                        maxLength={40}
                        value={semName}
                        onChange={(e) => setSemName(e.target.value)}
                        placeholder="e.g. Spring 2027"
                        className="field mt-1"
                      />
                    </div>
                    <div>
                      <label htmlFor="hw-sem-starts" className="label block">
                        First Day of Semester (Amman Time)
                      </label>
                      <input
                        id="hw-sem-starts"
                        name="starts"
                        type="date"
                        required
                        value={semStarts}
                        onChange={(e) => setSemStarts(e.target.value)}
                        className="field mt-1"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-5 border-2 border-line-soft bg-panel px-3.5 py-2.5 text-xs">
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        name="copyTrainers"
                        checked={copyTrainers}
                        onChange={(e) => setCopyTrainers(e.target.checked)}
                        className="h-4 w-4 accent-acm"
                      />
                      <span>Carry over current track trainers ({currentSemester.trainers})</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        name="copyHeads"
                        checked={copyHeads}
                        onChange={(e) => setCopyHeads(e.target.checked)}
                        className="h-4 w-4 accent-acm"
                      />
                      <span>Carry over Head(s) of Training ({currentSemester.heads.length})</span>
                    </label>
                  </div>

                  <div>
                    <label htmlFor="hw-sem-confirm" className="label block">
                      Type <code>{semName || "semester name"}</code> to confirm rollover
                    </label>
                    <input
                      id="hw-sem-confirm"
                      name="confirm"
                      required
                      value={semConfirm}
                      onChange={(e) => setSemConfirm(e.target.value)}
                      placeholder={semName || "Spring 2027"}
                      className="field mt-1"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" onClick={() => setStepIdx(0)} className="btn btn-ghost">
                      ← BACK
                    </button>
                    <div className="flex flex-wrap items-center gap-2">
                      <SubmitButton pendingText="STARTING SEMESTER…">🎓 ARCHIVE &amp; START SEMESTER</SubmitButton>
                      <button type="button" onClick={() => setStepIdx(2)} className="btn btn-ghost">
                        SKIP / NEXT →
                      </button>
                    </div>
                  </div>

                  <FormResult state={semesterState} />
                </form>
              ) : (
                <div className="flex justify-between">
                  <button type="button" onClick={() => setStepIdx(0)} className="btn btn-ghost">
                    ← BACK
                  </button>
                  <button type="button" onClick={() => setStepIdx(2)} className="btn">
                    NEXT: ASSIGN ROLES →
                  </button>
                </div>
              )
            ) : (
              <div className="space-y-3">
                <p className="border-2 border-line-soft bg-panel p-3 text-xs text-ink/80">
                  You don&apos;t have <code>training.manage_all</code> permission to start a new semester. Ask a
                  super-admin or Head of Training, or skip ahead to review roles and integrations.
                </p>
                <div className="flex justify-between">
                  <button type="button" onClick={() => setStepIdx(0)} className="btn btn-ghost">
                    ← BACK
                  </button>
                  <button type="button" onClick={() => setStepIdx(2)} className="btn">
                    NEXT: ASSIGN ROLES →
                  </button>
                </div>
              </div>
            )}
          </div>
        </Window>
      )}

      {/* STEP 3 — ASSIGN COMMITTEE ROLES (@pxl/policy) */}
      {currentStep.id === "roles" && (
        <Window title="STEP 3 · ASSIGN COMMITTEE ROLES (@pxl/policy)">
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-ink/80">
              Review current role holders below and assign incoming committee officers (<code>ICPC Director</code>,{" "}
              <code>Head of Training</code>, <code>Committee</code>, <code>Team Coach</code>, etc.) without editing raw
              JSON. Changes sync automatically to Reviews &amp; IDE.
            </p>

            {/* Current Officers Directory */}
            <div className="space-y-2">
              <div className="font-pixel text-[8px] uppercase text-title">
                CURRENT ROLE HOLDERS ({officers.length})
              </div>
              {officers.length === 0 ? (
                <p className="border-2 border-line-soft bg-panel p-3 text-xs text-ink/75">
                  No role holders assigned yet.
                </p>
              ) : (
                <div className="grid gap-2 md:grid-cols-2">
                  {officers.map((o) => {
                    const isSelf = o.userId === actorId;
                    const holdsSuper = o.isLegacySuper || o.roles.some((slug) => superRoleSlugs.has(slug));
                    const lockedForActor = !isSuper && holdsSuper;
                    return (
                      <div
                        key={o.userId}
                        className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-2 border-line-soft bg-surface px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="break-words font-semibold text-title">
                            {o.name}{" "}
                            {o.handle && <span className="font-mono text-[11px] text-ink/70">@{o.handle}</span>}
                            {isSelf && (
                              <span className="ml-1 border border-line-soft bg-panel px-1 py-0.5 font-mono text-[10px]">
                                you
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {o.roles.map((slug) => (
                              <span
                                key={slug}
                                className="border border-line-soft bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink"
                              >
                                {slug}
                              </span>
                            ))}
                          </div>
                        </div>
                        {canManageRoles && !lockedForActor && (
                          <button
                            type="button"
                            onClick={() => loadOfficerIntoEditor(o)}
                            className="chip shrink-0 cursor-pointer font-mono text-[11px] font-bold text-title"
                          >
                            Edit roles
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Officer Role Assignment Form */}
            {canManageRoles ? (
              <form action={roleAction} className="space-y-3.5 border-t-2 border-line-soft pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-pixel text-[8px] uppercase text-title">
                    {editingUserId ? "EDIT SELECTED OFFICER'S ROLES" : "ASSIGN ROLES TO AN INCOMING OFFICER"}
                  </div>
                  {editingUserId && (
                    <button
                      type="button"
                      onClick={clearRoleEditor}
                      className="cursor-pointer font-mono text-xs text-acm-dark underline"
                    >
                      Clear selection
                    </button>
                  )}
                </div>

                <input type="hidden" name="userId" value={editingUserId} />

                <div>
                  <label htmlFor="hw-officer-id" className="label block">
                    Member Handle or PSUT Email
                  </label>
                  <input
                    id="hw-officer-id"
                    name="identifier"
                    required
                    value={officerIdentifier}
                    onChange={(e) => {
                      setOfficerIdentifier(e.target.value);
                      if (editingUserId) {
                        setEditingUserId("");
                        setSelectedRoles([]);
                      }
                    }}
                    placeholder="e.g. tourist or student@std.psut.edu.jo"
                    className="field mt-1 font-mono text-xs"
                  />
                  <p className="mt-1 text-[11px] text-ink/70">
                    The incoming officer must sign into PXL Arena once with Google first so their account exists.
                  </p>
                </div>

                <fieldset className="space-y-1.5">
                  <legend className="label">
                    Roles to assign (unchecked roles will be removed from this officer)
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {assignableRoles.map((r) => {
                      const checked = selectedRoles.includes(r.slug);
                      return (
                        <label
                          key={r.slug}
                          className={`flex cursor-pointer items-start gap-2 border-2 p-2.5 text-xs transition-colors ${
                            checked ? "border-line bg-panel" : "border-line-soft bg-surface hover:border-line"
                          }`}
                        >
                          <input
                            type="checkbox"
                            name="roles"
                            value={r.slug}
                            checked={checked}
                            onChange={() => toggleRole(r.slug)}
                            className="mt-0.5 h-4 w-4 accent-acm"
                          />
                          <span className="min-w-0">
                            <span className="block font-semibold text-title">
                              {r.name}
                              {r.isSuper && " (Super)"}
                            </span>
                            {r.description && (
                              <span className="block text-[11px] text-ink/70">{r.description}</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" onClick={() => setStepIdx(1)} className="btn btn-ghost">
                    ← BACK
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <SubmitButton pendingText="UPDATING ROLES…">SAVE OFFICER ROLES</SubmitButton>
                    <button type="button" onClick={() => setStepIdx(3)} className="btn">
                      NEXT: VERIFY INTEGRATIONS →
                    </button>
                  </div>
                </div>

                <FormResult state={roleState} />
              </form>
            ) : (
              <div className="space-y-3 border-t-2 border-line-soft pt-3">
                <p className="border-2 border-line-soft bg-panel p-3 text-xs text-ink/80">
                  You don&apos;t have <code>admin.members.roles</code> permission to modify roles. You can inspect
                  current holders above or continue to Step 4.
                </p>
                <div className="flex justify-between">
                  <button type="button" onClick={() => setStepIdx(1)} className="btn btn-ghost">
                    ← BACK
                  </button>
                  <button type="button" onClick={() => setStepIdx(3)} className="btn">
                    NEXT: VERIFY INTEGRATIONS →
                  </button>
                </div>
              </div>
            )}
          </div>
        </Window>
      )}

      {/* STEP 4 — REFRESH & VERIFY INTEGRATIONS (REUSING #645 HEALTH ENGINE) */}
      {currentStep.id === "integrations" && (
        <Window title="STEP 4 · REFRESH & VERIFY INTEGRATIONS">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line-soft bg-panel px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="border-2 border-line bg-phosphor px-2 py-0.5 font-pixel text-[8px] text-console">
                  ● {health.counts.ready} READY
                </span>
                <span
                  className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                    health.counts.warning > 0 ? "bg-amber text-console" : "bg-surface text-ink/70"
                  }`}
                >
                  ▲ {health.counts.warning} OPTIONAL / DEGRADED
                </span>
                <span
                  className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                    health.counts.error > 0 ? "bg-signal text-white" : "bg-surface text-ink/70"
                  }`}
                >
                  ✕ {health.counts.error} MISCONFIGURED
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={anyPinging}
                  onClick={() => void runAllPings()}
                  className="chip cursor-pointer font-mono text-xs font-bold text-title disabled:opacity-50"
                >
                  {anyPinging ? "Pinging…" : "⚡ Ping all integrations"}
                </button>
                <button
                  type="button"
                  disabled={syncPending}
                  onClick={triggerSync}
                  className="chip cursor-pointer font-mono text-xs font-bold text-acm-dark disabled:opacity-50"
                >
                  {syncPending ? "Syncing CF…" : "↻ Sync Codeforces now"}
                </button>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => {
                    setPingResults({});
                    startRefresh(() => router.refresh());
                  }}
                  className="btn btn-ghost !px-2.5 !py-1 !text-[8px]"
                >
                  {refreshing ? "…" : "↻ REFRESH"}
                </button>
              </div>
            </div>

            {syncMessage && (
              <p
                role={syncMessage.ok ? "status" : "alert"}
                className={`border-2 px-3 py-2 text-xs font-medium ${
                  syncMessage.ok
                    ? "border-line bg-phosphor text-console"
                    : "border-line bg-signal text-white"
                }`}
              >
                {syncMessage.ok ? "✓ " : "✕ "}
                {syncMessage.text}
              </p>
            )}

            {/* Quick Comms & Discord Binding Status */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line-soft bg-surface px-3.5 py-2.5 text-xs">
              <div className="space-y-0.5">
                <strong className="font-pixel text-[8px] uppercase text-title">DISCORD &amp; ANNOUNCEMENT DEFAULTS</strong>
                <p className="text-ink/80">
                  Guild connected: <strong>{discordSummary.guildConnected ? "Yes" : "No"}</strong> · Announcement
                  channel bound: <strong>{discordSummary.announcementsBound ? "Yes" : "Not set"}</strong>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
                <Link
                  href="/admin?section=comms&tab=discord"
                  className="font-semibold text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Discord channels →
                </Link>
                <Link
                  href="/admin?section=club&tab=announce"
                  className="font-semibold text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Site banner →
                </Link>
                <Link
                  href="/admin?section=system&tab=setup"
                  className="font-semibold text-title underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Full Setup &amp; Health →
                </Link>
              </div>
            </div>

            {/* Compact 9-pillar checklist with live test pings */}
            <div className="grid gap-2.5 md:grid-cols-2">
              {health.items.map((item) => {
                const ping = item.pingService ? pingResults[item.pingService] : undefined;
                const isPinging = item.pingService ? Boolean(pinging[item.pingService]) : false;
                const canPing = Boolean(item.pingService) && (item.pingService !== "discord_webhook" || isSuper);
                return (
                  <div
                    key={item.id}
                    className={`min-w-0 space-y-1.5 border-2 bg-surface p-3 text-xs ${
                      item.status === "error"
                        ? "border-signal"
                        : item.status === "warning"
                          ? "border-amber"
                          : "border-line-soft"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0 break-words font-pixel text-[8px] text-title">{item.title}</span>
                      <span
                        className={`shrink-0 border-2 border-line px-1.5 py-0.5 font-pixel text-[7px] uppercase ${
                          item.status === "ready"
                            ? "bg-phosphor text-console"
                            : item.status === "warning"
                              ? "bg-amber text-console"
                              : "bg-signal text-white"
                        }`}
                      >
                        {item.badge}
                      </span>
                    </div>
                    <p className="break-words text-ink/85">{item.summary}</p>
                    {item.fixAction && (
                      <p className="break-words border border-line-soft bg-panel px-2 py-1 text-[11px] text-ink">
                        <strong>Fix:</strong> {item.fixAction}
                      </p>
                    )}
                    {ping && (
                      <p
                        role={ping.ok ? "status" : "alert"}
                        className={`break-words border-2 px-2 py-1 text-[11px] font-medium ${
                          ping.ok ? "border-line bg-phosphor text-console" : "border-line bg-signal text-white"
                        }`}
                      >
                        {ping.ok ? "✓ " : "✕ "}
                        {ping.message}
                      </p>
                    )}
                    {canPing && (
                      <button
                        type="button"
                        disabled={isPinging}
                        onClick={() => runPing(item.pingService!)}
                        className="chip cursor-pointer font-mono text-[11px] font-bold text-title disabled:opacity-50"
                      >
                        {isPinging ? "Testing…" : "⚡ Live ping"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => setStepIdx(2)} className="btn btn-ghost">
                ← BACK
              </button>
              <button type="button" onClick={() => setStepIdx(4)} className="btn">
                NEXT: SUMMARY &amp; HANDOVER CHECKLIST →
              </button>
            </div>
          </div>
        </Window>
      )}

      {/* STEP 5 — SUMMARY & READY CHECK */}
      {currentStep.id === "summary" && (
        <Window title="STEP 5 · HANDOVER SUMMARY & EXTERNAL ACCOUNTS CHECKLIST">
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="border-2 border-line bg-surface p-3 text-xs">
                <div className="font-pixel text-[7px] uppercase text-ink/70">ACTIVE SEMESTER</div>
                <div className="mt-1 font-pixel text-xs text-title">{currentSemester.name}</div>
                <div className="mt-0.5 font-mono text-[11px] text-ink/75">
                  {rolledOverInfo
                    ? `Rolled over from ${rolledOverInfo.archived ?? "previous"}`
                    : archiveReviewed
                      ? "Archive snapshot reviewed"
                      : "Archive review pending (Step 1)"}
                </div>
              </div>
              <div className="border-2 border-line bg-surface p-3 text-xs">
                <div className="font-pixel text-[7px] uppercase text-ink/70">COMMITTEE ROLES</div>
                <div className="mt-1 font-pixel text-xs text-title">{officers.length} OFFICERS</div>
                <div className="mt-0.5 font-mono text-[11px] text-ink/75">
                  {roleChangesCount} update{roleChangesCount === 1 ? "" : "s"} applied this session
                </div>
              </div>
              <div className="border-2 border-line bg-surface p-3 text-xs">
                <div className="font-pixel text-[7px] uppercase text-ink/70">INTEGRATIONS HEALTH</div>
                <div className="mt-1 font-pixel text-xs text-title">
                  {health.counts.ready}/{health.items.length} READY
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-ink/75">
                  {health.counts.error > 0
                    ? `${health.counts.error} misconfigured — review Step 4`
                    : "Zero critical errors"}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-pixel text-[8px] uppercase text-title">
                  EXTERNAL ACCOUNTS CHECKLIST ({externalDoneCount}/{HANDOVER_EXTERNAL_CHECKLIST.length})
                </span>
                <a
                  href={HANDOVER_DOC_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs font-semibold text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
                >
                  Open full HANDOVER.md ↗
                </a>
              </div>

              <div className="space-y-2">
                {HANDOVER_EXTERNAL_CHECKLIST.map((item) => {
                  const checked = Boolean(checkedExternal[item.id]);
                  return (
                    <label
                      key={item.id}
                      className={`flex cursor-pointer items-start gap-2.5 border-2 p-3 text-xs transition-colors ${
                        checked ? "border-line bg-phosphor/20" : "border-line-soft bg-surface hover:border-line"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleExternal(item.id)}
                        className="mt-0.5 h-4 w-4 accent-acm"
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-title">
                          {item.service}{" "}
                          <span className="font-mono text-[11px] font-normal text-ink/70">· {item.ownerNote}</span>
                        </span>
                        <span className="block text-ink/80">{item.action}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-line-soft pt-3">
              <button type="button" onClick={() => setStepIdx(3)} className="btn btn-ghost">
                ← BACK
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copySummaryText()} className="btn btn-ghost">
                  {copiedSummary ? "✓ SUMMARY COPIED" : "📋 COPY HANDOVER SUMMARY"}
                </button>
                <Link href="/admin?section=training" className="btn">
                  OPEN TRAINING DASHBOARD →
                </Link>
              </div>
            </div>
          </div>
        </Window>
      )}
    </div>
  );
}
