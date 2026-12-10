"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import type { IcpcBalloonRules, IcpcProblemSample } from "@/db/schema";
import type { evaluateModelSolutions, TimeLimitImpactReport } from "@/lib/icpc-client";
import {
  createWalkInTeamAction,
  importTeamsCsvAction,
  importTeamsFromFormAction,
  previewTimeLimitImpactAction,
  saveModelSolutionAction,
  syncTeamsToDomjudgeAction,
  tweakIcpcProblemAction,
  updateIcpcContestSettingsAction,
  updateTeamSeatAction,
  uploadIcpcProblemAction,
} from "../../actions";

type StudioContest = {
  id: string;
  slug: string;
  shortCode: string;
  title: string;
  status: "draft" | "scheduled" | "running" | "ended" | "archived";
  isFrozen: boolean;
  idePolicy: "strict_ide" | "open_ide";
  domjudgeContestId: string | null;
  balloonRules: IcpcBalloonRules;
  startsAtLabel: string;
  endsAtLabel: string;
};

type StudioProblem = {
  id: string;
  letter: string;
  title: string;
  balloonColor: string;
  balloonLabel: string;
  timeLimitMs: number;
  memoryLimitMb: number;
  statementVersion: number;
  hasStatementPdf: boolean;
  samples: IcpcProblemSample[];
  solutions: Array<{
    id: string;
    name: string;
    language: string;
    expectedVerdict: string;
    lastVerdict: string | null;
    lastMaxRuntimeMs: number | null;
  }>;
};

type StudioTeam = {
  id: string;
  name: string;
  affiliation: string | null;
  category: string;
  lab: string | null;
  seat: string | null;
  loginUsername: string;
  passcode: string;
  domjudgeTeamId: string | null;
  members: Array<{ id: string; displayName: string; email: string | null; userId: string | null }>;
};

type FormOption = {
  id: string;
  title: string;
  category: string;
  fields: Array<{ id: string; label: string }>;
};

type DomjudgeStatus = {
  configured: boolean;
  ok: boolean;
  version?: string;
  activeJudgehosts: number;
  totalJudgehosts: number;
};

export function AdminContestStudio({
  contest,
  problems,
  teams,
  balloonSummary,
  availableForms,
  domjudge,
}: {
  contest: StudioContest;
  problems: StudioProblem[];
  teams: StudioTeam[];
  balloonSummary: { unclaimed: number; claimed: number; delivered: number };
  availableForms: FormOption[];
  domjudge: DomjudgeStatus;
}) {
  const [tab, setTab] = useState<"overview" | "problems" | "teams">("overview");
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Overview state
  const [djContestId, setDjContestId] = useState(contest.domjudgeContestId ?? "");
  const [rules, setRules] = useState<IcpcBalloonRules>(contest.balloonRules);

  // Problems tweak state
  const [editingProblemId, setEditingProblemId] = useState<string | null>(null);
  const [impactPreview, setImpactPreview] = useState<{
    problemId: string;
    proposedMs: number;
    teamImpact: TimeLimitImpactReport | null;
    modelCheck: ReturnType<typeof evaluateModelSolutions>;
  } | null>(null);

  // Teams & Forms state
  const [selectedFormId, setSelectedFormId] = useState(availableForms[0]?.id ?? "");
  const [teamQuery, setTeamQuery] = useState("");
  const [revealPasscodes, setRevealPasscodes] = useState(false);

  const selectedForm = availableForms.find((f) => f.id === selectedFormId);
  const filteredTeams = teamQuery.trim()
    ? teams.filter((t) => {
        const q = teamQuery.toLowerCase();
        return (
          t.name.toLowerCase().includes(q) ||
          t.loginUsername.toLowerCase().includes(q) ||
          (t.lab ?? "").toLowerCase().includes(q) ||
          (t.seat ?? "").toLowerCase().includes(q)
        );
      })
    : teams;

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    if (res.ok) setFlash({ kind: "ok", text: res.message ?? "Saved." });
    else setFlash({ kind: "err", text: res.error ?? "Action failed." });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-line/30 pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/icpc" className="font-term text-sm text-ink/60 hover:text-ink">
              ← ICPC CONTESTS
            </Link>
            <span className="text-ink/30">/</span>
            <span className="font-mono text-xs uppercase border border-line/50 bg-paper px-2 py-0.5">
              /c/{contest.shortCode}
            </span>
            <span
              className={`border px-2 py-0.5 font-mono text-xs font-bold uppercase ${
                contest.status === "running"
                  ? "bg-phosphor text-console border-line"
                  : "bg-panel text-ink/80 border-line/50"
              }`}
            >
              {contest.status}
            </span>
            {contest.isFrozen && (
              <span className="border border-line bg-sky px-2 py-0.5 font-mono text-xs font-bold text-console">
                FROZEN
              </span>
            )}
          </div>
          <h1 className="font-pixel text-lg leading-relaxed text-title sm:text-xl">{contest.title}</h1>
          <p className="font-term text-base text-ink/70">
            {contest.startsAtLabel} → {contest.endsAtLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/icpc/${contest.slug}/balloons`} className="btn btn-ghost text-xs">
            BALLOONS
          </Link>
          <Link href={`/icpc/${contest.slug}/judge`} className="btn btn-ghost text-xs">
            JUDGE CONSOLE
          </Link>
          <Link href={`/c/${contest.shortCode}`} target="_blank" className="btn btn-ghost text-xs">
            LAB LOGIN ↗
          </Link>
          <Link href={`/icpc/${contest.slug}/print`} className="btn btn-primary text-xs">
            PRINT PACKETS
          </Link>
        </div>
      </div>

      {/* Key Insights Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-2 border-line bg-panel p-4">
          <p className="font-term text-xs uppercase text-ink/60">DOMjudge Backend</p>
          <p className="mt-1 font-pixel text-sm text-title">
            {!domjudge.configured ? "NOT LINKED" : domjudge.ok ? "ONLINE" : "UNREACHABLE"}
          </p>
          <p className="mt-1 font-term text-sm text-ink/70">
            {domjudge.configured
              ? `${domjudge.activeJudgehosts}/${domjudge.totalJudgehosts} judgehosts active`
              : "Set DOMJUDGE_API_URL in Coolify"}
          </p>
        </div>

        <div className="border-2 border-line bg-panel p-4">
          <p className="font-term text-xs uppercase text-ink/60">Problemset</p>
          <p className="mt-1 font-pixel text-sm text-title">{problems.length} PROBLEMS</p>
          <p className="mt-1 font-term text-sm text-ink/70">
            {problems.reduce((s, p) => s + p.samples.length, 0)} cached samples ·{" "}
            {problems.reduce((s, p) => s + p.solutions.length, 0)} model solutions
          </p>
        </div>

        <div className="border-2 border-line bg-panel p-4">
          <p className="font-term text-xs uppercase text-ink/60">Registered Teams</p>
          <p className="mt-1 font-pixel text-sm text-title">{teams.length} TEAMS</p>
          <p className="mt-1 font-term text-sm text-ink/70">
            {teams.filter((t) => t.lab && t.seat).length} seated ·{" "}
            {teams.filter((t) => t.domjudgeTeamId).length} synced to judge
          </p>
        </div>

        <div className="border-2 border-line bg-panel p-4">
          <p className="font-term text-xs uppercase text-ink/60">Balloon Queue</p>
          <p className="mt-1 font-pixel text-sm text-title">
            {balloonSummary.unclaimed} WAITING
          </p>
          <p className="mt-1 font-term text-sm text-ink/70">
            {balloonSummary.claimed} in progress · {balloonSummary.delivered} delivered
          </p>
        </div>
      </div>

      {/* Flash message */}
      {flash && (
        <div
          className={`flex items-center justify-between border-2 px-4 py-3 font-term text-base ${
            flash.kind === "ok"
              ? "border-acm bg-acm/10 text-acm-dark"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="font-mono text-xs underline">
            DISMISS
          </button>
        </div>
      )}

      {/* Spacious Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b-2 border-line/40 pb-2">
        {(
          [
            ["overview", "1. Overview & Live Controls"],
            ["problems", `2. Problems & Tweaks (${problems.length})`],
            ["teams", `3. Teams, Forms & Printables (${teams.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`border-2 px-4 py-2 font-term text-base font-semibold transition-colors ${
              tab === id
                ? "border-line bg-acm text-white shadow-hard"
                : "border-line/40 bg-panel text-ink hover:bg-paper"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW & LIVE CONTROLS */}
      {tab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="border-2 border-line bg-panel p-6 space-y-5">
            <div>
              <h2 className="font-pixel text-sm text-title">LIVE CONTEST CONTROLS</h2>
              <p className="font-term text-base text-ink/70">
                Setting status to <strong>Running</strong> activates Contest Priority Mode and targeted lockdown for Strict IDE contests.
              </p>
            </div>

            <div className="space-y-2">
              <p className="font-term text-sm uppercase text-ink/70">Contest Status</p>
              <div className="flex flex-wrap gap-2">
                {(["draft", "scheduled", "running", "ended", "archived"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        notify(await updateIcpcContestSettingsAction(contest.slug, { status: s }));
                      })
                    }
                    className={`border-2 px-3 py-1.5 font-mono text-xs uppercase ${
                      contest.status === s
                        ? "border-line bg-acm text-white font-bold"
                        : "border-line/40 bg-paper text-ink hover:border-line"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <div>
                <p className="font-term text-base font-semibold">Scoreboard Freeze</p>
                <p className="font-term text-sm text-ink/70">Hide new verdicts on public scoreboard until unfreeze.</p>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    notify(await updateIcpcContestSettingsAction(contest.slug, { isFrozen: !contest.isFrozen }));
                  })
                }
                className={`btn ${contest.isFrozen ? "btn-primary" : "btn-ghost"}`}
              >
                {contest.isFrozen ? "UNFREEZE SCOREBOARD" : "FREEZE SCOREBOARD"}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/30 pt-4">
              <div>
                <p className="font-term text-base font-semibold">IDE &amp; Proctoring Policy</p>
                <p className="font-term text-sm text-ink/70">
                  {contest.idePolicy === "strict_ide"
                    ? "Strict PXL IDE Only: participating teams are locked to contest + IDE."
                    : "Open IDE: teams can submit from PXL IDE or upload from local editors."}
                </p>
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const next = contest.idePolicy === "strict_ide" ? "open_ide" : "strict_ide";
                    notify(await updateIcpcContestSettingsAction(contest.slug, { idePolicy: next }));
                  })
                }
                className="btn btn-ghost text-xs"
              >
                SWITCH TO {contest.idePolicy === "strict_ide" ? "OPEN IDE" : "STRICT IDE"}
              </button>
            </div>

            <div className="space-y-2 border-t border-line/30 pt-4">
              <label className="block font-term text-sm uppercase text-ink/70">DOMjudge Contest ID</label>
              <div className="flex gap-2">
                <input
                  value={djContestId}
                  onChange={(e) => setDjContestId(e.target.value)}
                  placeholder="e.g. psut26"
                  className="min-w-48 flex-1 border-2 border-line bg-paper px-3 py-1.5 font-mono text-sm"
                />
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      notify(
                        await updateIcpcContestSettingsAction(contest.slug, {
                          domjudgeContestId: djContestId.trim() || null,
                        }),
                      );
                    })
                  }
                  className="btn btn-primary text-xs"
                >
                  SAVE ID
                </button>
              </div>
            </div>
          </section>

          <section className="border-2 border-line bg-panel p-6 space-y-5">
            <div>
              <h2 className="font-pixel text-sm text-title">BALLOON &amp; SPECIAL PRIZE RULES</h2>
              <p className="font-term text-base text-ink/70">
                Configure automatic balloon counts &amp; badges for regular solves, First-to-Solve, and First Blood.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Regular AC Balloons</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={rules.regularCount}
                  onChange={(e) => setRules({ ...rules, regularCount: Math.max(1, Number(e.target.value) || 1) })}
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">First-to-Solve Problem Balloons</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={rules.firstProblemSolveCount}
                  onChange={(e) =>
                    setRules({ ...rules, firstProblemSolveCount: Math.max(1, Number(e.target.value) || 2) })
                  }
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">First-to-Solve Badge</label>
                <input
                  value={rules.firstProblemBadge ?? ""}
                  onChange={(e) => setRules({ ...rules, firstProblemBadge: e.target.value })}
                  placeholder="First to Solve"
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-term text-base"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">First Ever Solve (First Blood) Balloons</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={rules.firstEverSolveCount}
                  onChange={(e) =>
                    setRules({ ...rules, firstEverSolveCount: Math.max(1, Number(e.target.value) || 3) })
                  }
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <label className="block font-term text-sm text-ink/75">First Ever Solve Badge</label>
                <input
                  value={rules.firstEverBadge ?? ""}
                  onChange={(e) => setRules({ ...rules, firstEverBadge: e.target.value })}
                  placeholder="First Blood"
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-term text-base"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  notify(await updateIcpcContestSettingsAction(contest.slug, { balloonRules: rules }));
                })
              }
              className="btn btn-primary"
            >
              SAVE BALLOON RULES
            </button>
          </section>
        </div>
      )}

      {/* TAB 2: PROBLEMS & EASY MID-CONTEST TWEAKS */}
      {tab === "problems" && (
        <div className="space-y-6">
          {/* Upload Polygon (single or full contest.xml) or ICPC CDP zip(s) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fileInput = form.elements.namedItem("zip") as HTMLInputElement | null;
              const files = Array.from(fileInput?.files ?? []);
              if (files.length === 0) return;

              const startLetter = String(new FormData(form).get("letter") ?? "A").trim().toUpperCase() || "A";
              const baseColor = String(new FormData(form).get("balloonColor") ?? "#3B82F6").trim();
              const baseLabel = String(new FormData(form).get("balloonLabel") ?? "Blue").trim();
              const palette: Array<[string, string]> = [
                ["#EF4444", "Red"],
                ["#3B82F6", "Blue"],
                ["#10B981", "Green"],
                ["#F59E0B", "Amber"],
                ["#8B5CF6", "Purple"],
                ["#EC4899", "Pink"],
                ["#06B6D4", "Cyan"],
                ["#F97316", "Orange"],
                ["#84CC16", "Lime"],
                ["#6366F1", "Indigo"],
                ["#14B8A6", "Teal"],
                ["#E11D48", "Rose"],
              ];

              start(async () => {
                if (files.length === 1) {
                  const fd = new FormData(form);
                  const res = await uploadIcpcProblemAction(contest.slug, fd);
                  notify(res);
                  if (res.ok) form.reset();
                  return;
                }

                const startIdx = Math.max(0, Math.min(25, startLetter.charCodeAt(0) - 65));
                const okList: string[] = [];
                const errList: string[] = [];
                for (let i = 0; i < files.length; i++) {
                  const letter = String.fromCharCode(65 + Math.min(25, startIdx + i));
                  const [color, label] = i === 0 ? [baseColor, baseLabel] : palette[(startIdx + i) % palette.length];
                  const fd = new FormData();
                  fd.set("letter", letter);
                  fd.set("balloonColor", color);
                  fd.set("balloonLabel", label);
                  fd.set("zip", files[i]);
                  const res = await uploadIcpcProblemAction(contest.slug, fd);
                  if (res.ok) okList.push(letter);
                  else errList.push(`${files[i].name}: ${res.error}`);
                }
                if (errList.length === 0) {
                  notify({ ok: true, message: `Imported ${okList.length} problem packages (${okList.join(", ")}).` });
                  form.reset();
                } else {
                  notify({
                    ok: false,
                    error: `Imported ${okList.length}/${files.length}. Errors: ${errList.slice(0, 3).join(" · ")}`,
                  });
                }
              });
            }}
            className="border-2 border-line bg-panel p-6 space-y-4"
          >
            <div>
              <h2 className="font-pixel text-sm text-title">UPLOAD PROBLEM OR FULL POLYGON CONTEST PACKAGE</h2>
              <p className="font-term text-base text-ink/70">
                Drop a <strong>Full Polygon Contest Linux .zip</strong> (auto-imports all problems from <code>contest.xml</code>), a single <strong>Polygon Linux / DOMjudge CDP .zip</strong>, or select <strong>multiple .zip files</strong> at once.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Start Letter</label>
                <input
                  name="letter"
                  required
                  maxLength={2}
                  defaultValue={String.fromCharCode(65 + Math.min(25, problems.length))}
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-mono text-base uppercase"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Balloon Color</label>
                <input
                  name="balloonColor"
                  type="color"
                  defaultValue="#3B82F6"
                  className="h-10 w-full border-2 border-line bg-paper p-1"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Balloon Name</label>
                <input
                  name="balloonLabel"
                  defaultValue="Blue"
                  className="w-full border-2 border-line bg-paper px-3 py-2 font-term text-base"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-term text-sm text-ink/75">Package(s) (.zip)</label>
                <input
                  name="zip"
                  type="file"
                  accept=".zip"
                  multiple
                  required
                  className="w-full border-2 border-line bg-paper px-2 py-1.5 text-sm"
                />
              </div>
            </div>
            <button type="submit" disabled={pending} className="btn btn-primary">
              {pending ? "UPLOADING & PARSING..." : "UPLOAD PACKAGE(S)"}
            </button>
          </form>

          {/* Problem Cards */}
          <div className="space-y-4">
            {problems.map((p) => {
              const isOpen = editingProblemId === p.id;
              return (
                <div key={p.id} className="border-2 border-line bg-panel p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="flex h-10 w-10 items-center justify-center border-2 border-line font-pixel text-sm text-white"
                        style={{ backgroundColor: p.balloonColor }}
                      >
                        {p.letter}
                      </span>
                      <div>
                        <h3 className="font-pixel text-sm text-title">{p.title}</h3>
                        <p className="font-term text-sm text-ink/70">
                          {(p.timeLimitMs / 1000).toFixed(2)}s · {p.memoryLimitMb} MB · {p.balloonLabel} ·{" "}
                          {p.samples.length} sample(s) · {p.solutions.length} model solution(s) · PDF v{p.statementVersion}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {p.hasStatementPdf && (
                        <a
                          href={`/api/icpc/${contest.slug}/problems/${p.id}/statement`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-ghost text-xs"
                        >
                          VIEW PDF ↗
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setEditingProblemId(isOpen ? null : p.id)}
                        className="btn btn-primary text-xs"
                      >
                        {isOpen ? "CLOSE TWEAKS" : "QUICK TWEAKS & TL CHECK"}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="space-y-5 border-t-2 border-line/30 pt-4">
                      <form
                        action={(fd) =>
                          start(async () => {
                            notify(await tweakIcpcProblemAction(contest.slug, fd));
                          })
                        }
                        className="space-y-4"
                      >
                        <input type="hidden" name="problemId" value={p.id} />
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="space-y-1 sm:col-span-2">
                            <label className="block font-term text-sm text-ink/75">Title</label>
                            <input
                              name="title"
                              defaultValue={p.title}
                              className="w-full border-2 border-line bg-paper px-3 py-1.5 font-term text-base"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Time Limit (ms)</label>
                            <div className="flex gap-1.5">
                              <input
                                id={`tl-${p.id}`}
                                name="timeLimitMs"
                                type="number"
                                min={100}
                                defaultValue={p.timeLimitMs}
                                className="w-full border-2 border-line bg-paper px-3 py-1.5 font-mono text-sm"
                              />
                              <button
                                type="button"
                                disabled={pending}
                                onClick={() => {
                                  const el = document.getElementById(`tl-${p.id}`) as HTMLInputElement | null;
                                  const proposed = Number(el?.value ?? p.timeLimitMs) || p.timeLimitMs;
                                  start(async () => {
                                    const res = await previewTimeLimitImpactAction(contest.slug, p.id, proposed);
                                    if (!res.ok) notify(res);
                                    else if (res.data) {
                                      setImpactPreview({
                                        problemId: p.id,
                                        proposedMs: proposed,
                                        teamImpact: res.data.teamImpact,
                                        modelCheck: res.data.modelCheck,
                                      });
                                    }
                                  });
                                }}
                                className="btn btn-ghost text-xs whitespace-nowrap"
                              >
                                TEST TL
                              </button>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Memory (MB)</label>
                            <input
                              name="memoryLimitMb"
                              type="number"
                              min={16}
                              defaultValue={p.memoryLimitMb}
                              className="w-full border-2 border-line bg-paper px-3 py-1.5 font-mono text-sm"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Balloon Color</label>
                            <input
                              name="balloonColor"
                              type="color"
                              defaultValue={p.balloonColor}
                              className="h-9 w-full border-2 border-line bg-paper p-1"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block font-term text-sm text-ink/75">Balloon Name</label>
                            <input
                              name="balloonLabel"
                              defaultValue={p.balloonLabel}
                              className="w-full border-2 border-line bg-paper px-3 py-1.5 font-term text-base"
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-2">
                            <label className="block font-term text-sm text-ink/75">Swap Statement PDF (optional)</label>
                            <input
                              name="statementPdf"
                              type="file"
                              accept="application/pdf"
                              className="w-full border-2 border-line bg-paper px-2 py-1 text-sm"
                            />
                          </div>
                        </div>

                        {/* Optional single test add/update */}
                        <details className="border border-line/40 bg-paper p-3">
                          <summary className="cursor-pointer font-term text-sm font-semibold uppercase text-ink/80">
                            + Add / Replace Individual Test Case (Sample or Secret)
                          </summary>
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            <input
                              name="testName"
                              placeholder="Test name (e.g. 03)"
                              className="border border-line bg-panel px-2.5 py-1.5 font-mono text-sm"
                            />
                            <select name="testBucket" className="border border-line bg-panel px-2.5 py-1.5 font-term text-sm">
                              <option value="sample">Sample (visible in IDE)</option>
                              <option value="secret">Secret (judge only)</option>
                            </select>
                            <textarea
                              name="testInput"
                              rows={3}
                              placeholder="Input (.in)"
                              className="border border-line bg-panel p-2 font-mono text-xs"
                            />
                            <textarea
                              name="testOutput"
                              rows={3}
                              placeholder="Expected Output (.ans)"
                              className="border border-line bg-panel p-2 font-mono text-xs"
                            />
                          </div>
                        </details>

                        {/* Impact Preview Box */}
                        {impactPreview && impactPreview.problemId === p.id && (
                          <div className="border-2 border-amber bg-amber/10 p-4 space-y-2 font-term text-sm">
                            <p className="font-bold uppercase">
                              Dry-Run Impact Preview for {(impactPreview.proposedMs / 1000).toFixed(2)}s Time Limit:
                            </p>
                            {impactPreview.teamImpact ? (
                              <ul className="list-disc pl-5 space-y-0.5">
                                <li>Safe ACs: {impactPreview.teamImpact.safeAcCount}</li>
                                <li className={impactPreview.teamImpact.acToTle.length > 0 ? "font-bold text-signal" : ""}>
                                  AC → TLE flips: {impactPreview.teamImpact.acToTle.length}
                                </li>
                                <li>Near-limit ACs (within 10%): {impactPreview.teamImpact.acNearLimit.length}</li>
                                <li>TLEs that may pass: {impactPreview.teamImpact.tleMayPass.length}</li>
                              </ul>
                            ) : (
                              <p className="text-ink/70">No DOMjudge team submissions judged yet for this problem.</p>
                            )}
                            {impactPreview.modelCheck.results.length > 0 && (
                              <div className="pt-1">
                                <p className="font-semibold">Model Solutions:</p>
                                {impactPreview.modelCheck.results.map((r) => (
                                  <p key={r.id} className="font-mono text-xs">
                                    • {r.name} ({r.expectedVerdict}): {r.message}
                                  </p>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                          SAVE &amp; PUSH TWEAKS
                        </button>
                      </form>

                      {/* Model Solutions Section */}
                      <div className="border-t border-line/30 pt-4 space-y-3">
                        <h4 className="font-term text-sm font-bold uppercase text-ink/80">
                          Model / Jury Solutions ({p.solutions.length})
                        </h4>
                        {p.solutions.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {p.solutions.map((s) => (
                              <span key={s.id} className="border border-line/50 bg-paper px-2.5 py-1 font-mono text-xs">
                                {s.name} · exp {s.expectedVerdict}
                                {s.lastMaxRuntimeMs != null ? ` · ${s.lastMaxRuntimeMs}ms` : ""}
                              </span>
                            ))}
                          </div>
                        )}
                        <details className="border border-line/40 bg-paper p-3">
                          <summary className="cursor-pointer font-term text-sm font-semibold">
                            + Add Model Solution
                          </summary>
                          <form
                            action={(fd) =>
                              start(async () => {
                                notify(await saveModelSolutionAction(contest.slug, fd));
                              })
                            }
                            className="mt-3 space-y-2"
                          >
                            <input type="hidden" name="problemId" value={p.id} />
                            <div className="grid gap-2 sm:grid-cols-3">
                              <input
                                name="name"
                                required
                                placeholder="main_ac.cpp"
                                className="border border-line bg-panel px-2.5 py-1.5 font-mono text-xs"
                              />
                              <select name="language" className="border border-line bg-panel px-2.5 py-1.5 font-mono text-xs">
                                <option value="cpp">C++</option>
                                <option value="python">Python</option>
                                <option value="java">Java</option>
                              </select>
                              <select name="expectedVerdict" className="border border-line bg-panel px-2.5 py-1.5 font-mono text-xs">
                                <option value="AC">Expect AC</option>
                                <option value="TLE">Expect TLE</option>
                                <option value="WA">Expect WA</option>
                                <option value="MLE">Expect MLE</option>
                                <option value="RTE">Expect RTE</option>
                              </select>
                            </div>
                            <textarea
                              name="sourceCode"
                              required
                              rows={4}
                              placeholder="Paste reference solution code..."
                              className="w-full border border-line bg-panel p-2 font-mono text-xs"
                            />
                            <button type="submit" disabled={pending} className="btn btn-ghost text-xs">
                              SAVE MODEL SOLUTION
                            </button>
                          </form>
                        </details>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: TEAMS, FORMS & PRINTABLES */}
      {tab === "teams" && (
        <div className="space-y-6">
          {/* Quick Walk-In & Print */}
          <form
            action={(fd) =>
              start(async () => {
                const res = await createWalkInTeamAction(contest.slug, fd);
                notify(res);
                if (res.ok && res.data?.printUrl) {
                  window.open(res.data.printUrl, "_blank", "noopener,noreferrer");
                }
              })
            }
            className="border-2 border-acm bg-acm/5 p-5 space-y-3"
          >
            <div>
              <h2 className="font-pixel text-sm text-title">1-CLICK WALK-IN TEAM &amp; ON-DEMAND PRINT</h2>
              <p className="font-term text-base text-ink/75">
                Someone forgot to register? Create credentials, sync to DOMjudge, and pop open their printable desk packet immediately.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <input
                name="name"
                required
                placeholder="Team Name"
                className="border-2 border-line bg-paper px-3 py-2 font-term text-base"
              />
              <input
                name="lab"
                placeholder="Lab (e.g. Lab 302)"
                className="border-2 border-line bg-paper px-3 py-2 font-term text-base"
              />
              <input
                name="seat"
                placeholder="Seat (e.g. PC-19)"
                className="border-2 border-line bg-paper px-3 py-2 font-mono text-sm"
              />
              <button type="submit" disabled={pending} className="btn btn-primary">
                CREATE &amp; PRINT ↗
              </button>
            </div>
          </form>

          {/* Forms Importer + CSV Importer */}
          <div className="grid gap-6 lg:grid-cols-2">
            <form
              action={(fd) =>
                start(async () => {
                  notify(await importTeamsFromFormAction(contest.slug, fd));
                })
              }
              className="border-2 border-line bg-panel p-5 space-y-3"
            >
              <h3 className="font-pixel text-xs text-title">IMPORT TEAMS FROM ARENA FORM</h3>
              {availableForms.length === 0 ? (
                <p className="font-term text-base text-ink/70">No Arena forms found yet.</p>
              ) : (
                <>
                  <select
                    name="formId"
                    value={selectedFormId}
                    onChange={(e) => setSelectedFormId(e.target.value)}
                    className="w-full border-2 border-line bg-paper px-3 py-2 font-term text-base"
                  >
                    {availableForms.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.title} ({f.category})
                      </option>
                    ))}
                  </select>

                  {selectedForm && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <select name="teamNameFieldId" required className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                        <option value="">Team Name field…</option>
                        {selectedForm.fields.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.label}
                          </option>
                        ))}
                      </select>
                      <select name="affiliationFieldId" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                        <option value="">Affiliation field (optional)</option>
                        {selectedForm.fields.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.label}
                          </option>
                        ))}
                      </select>
                      <select name="categoryFieldId" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                        <option value="">Category field (optional)</option>
                        {selectedForm.fields.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.label}
                          </option>
                        ))}
                      </select>
                      <select name="member1EmailFieldId" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                        <option value="">Member 1 Email (optional)</option>
                        {selectedForm.fields.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.label}
                          </option>
                        ))}
                      </select>
                      <select name="member2EmailFieldId" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                        <option value="">Member 2 Email (optional)</option>
                        {selectedForm.fields.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.label}
                          </option>
                        ))}
                      </select>
                      <select name="member3EmailFieldId" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                        <option value="">Member 3 Email (optional)</option>
                        {selectedForm.fields.map((fl) => (
                          <option key={fl.id} value={fl.id}>
                            {fl.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2">
                    <select name="usernameMode" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                      <option value="slug">Usernames from Team Name (slug)</option>
                      <option value="prefix">Sequential Prefix (team01…)</option>
                    </select>
                    <input
                      name="prefix"
                      defaultValue="team"
                      placeholder="Prefix (if sequential)"
                      className="border border-line bg-paper px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>

                  <textarea
                    name="labSpecText"
                    rows={2}
                    placeholder={"Auto-assign labs (optional):\nLab 301: 20\nLab 302: 25"}
                    className="w-full border border-line bg-paper p-2 font-mono text-xs"
                  />

                  <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                    IMPORT FROM FORM
                  </button>
                </>
              )}
            </form>

            <form
              action={(fd) =>
                start(async () => {
                  notify(await importTeamsCsvAction(contest.slug, fd));
                })
              }
              className="border-2 border-line bg-panel p-5 space-y-3"
            >
              <h3 className="font-pixel text-xs text-title">BULK PASTE CSV TEAMS</h3>
              <textarea
                name="csvText"
                rows={4}
                required
                placeholder={"Team Name,Affiliation,Category,Lab,Seat,Member 1,Email 1\nBit Wizards,PSUT,Official,Lab 301,PC-01,Ahmad,ahmad@psut.edu.jo"}
                className="w-full border-2 border-line bg-paper p-2 font-mono text-xs"
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <select name="usernameMode" className="border border-line bg-paper px-2.5 py-1.5 font-term text-sm">
                  <option value="slug">Usernames from Team Name (slug)</option>
                  <option value="prefix">Sequential Prefix (team01…)</option>
                </select>
                <input
                  name="prefix"
                  defaultValue="team"
                  placeholder="Prefix"
                  className="border border-line bg-paper px-2.5 py-1.5 font-mono text-sm"
                />
              </div>
              <button type="submit" disabled={pending} className="btn btn-primary text-xs">
                GENERATE TEAMS &amp; PASSCODES
              </button>
            </form>
          </div>

          {/* Roster Table */}
          <div className="border-2 border-line bg-panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={teamQuery}
                  onChange={(e) => setTeamQuery(e.target.value)}
                  placeholder="Search team, username, lab, seat…"
                  className="min-w-48 border-2 border-line bg-paper px-3 py-1.5 font-term text-base"
                />
                <button
                  type="button"
                  onClick={() => setRevealPasscodes((v) => !v)}
                  className="btn btn-ghost text-xs"
                >
                  {revealPasscodes ? "HIDE PASSCODES" : "SHOW PASSCODES"}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      notify(await syncTeamsToDomjudgeAction(contest.slug));
                    })
                  }
                  className="btn btn-ghost text-xs"
                >
                  SYNC TO DOMJUDGE
                </button>
                <Link href={`/icpc/${contest.slug}/print`} className="btn btn-primary text-xs">
                  BULK PRINT / DOWNLOAD ALL
                </Link>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left font-term text-base">
                <thead>
                  <tr className="border-b-2 border-line/40 text-xs uppercase text-ink/70">
                    <th className="py-2 pr-3">Team</th>
                    <th className="py-2 pr-3">Username</th>
                    <th className="py-2 pr-3">Passcode</th>
                    <th className="py-2 pr-3">Lab / Seat</th>
                    <th className="py-2 text-right">On-Demand Print</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTeams.map((t) => (
                    <tr key={t.id} className="border-b border-line/20">
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold">{t.name}</p>
                        {t.affiliation && <p className="text-xs text-ink/60">{t.affiliation}</p>}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-sm">{t.loginUsername}</td>
                      <td className="py-2.5 pr-3 font-mono text-sm">
                        {revealPasscodes ? t.passcode : "••••-••••"}
                      </td>
                      <td className="py-2.5 pr-3">
                        <form
                          action={(fd) =>
                            start(async () => {
                              notify(
                                await updateTeamSeatAction(
                                  contest.slug,
                                  t.id,
                                  String(fd.get("lab") ?? ""),
                                  String(fd.get("seat") ?? ""),
                                ),
                              );
                            })
                          }
                          className="flex items-center gap-1.5"
                        >
                          <input
                            name="lab"
                            defaultValue={t.lab ?? ""}
                            placeholder="Lab"
                            className="w-24 border border-line/50 bg-paper px-2 py-0.5 text-sm"
                          />
                          <input
                            name="seat"
                            defaultValue={t.seat ?? ""}
                            placeholder="Seat"
                            className="w-20 border border-line/50 bg-paper px-2 py-0.5 font-mono text-xs"
                          />
                          <button type="submit" disabled={pending} className="border border-line/50 px-2 py-0.5 text-xs hover:bg-paper">
                            Save
                          </button>
                        </form>
                      </td>
                      <td className="py-2.5 text-right">
                        <Link
                          href={`/icpc/${contest.slug}/print?team=${t.id}`}
                          target="_blank"
                          className="btn btn-ghost text-xs"
                        >
                          PRINT ↗
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {filteredTeams.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-ink/60">
                        No teams yet. Import from an Arena Form, paste CSV, or add a Walk-In team above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
