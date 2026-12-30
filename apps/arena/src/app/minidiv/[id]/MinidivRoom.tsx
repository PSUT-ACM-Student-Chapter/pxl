"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { hms } from "@/components/format";
import { MinidivVaultPicker } from "@/components/MinidivVaultPicker";
import { OpenInIdeLink, TrackedProblemLink } from "@/components/OpenInIdeLink";
import { SubmitButton } from "@/components/SubmitButton";
import { Badge, Button, ButtonLink, FocusModeShell, Inset, type BadgeTone } from "@/components/ui";
import { UndoForm } from "@/components/UndoToast";
import { Window } from "@pxl/ui/window";
import { deliveryBadge, normalizeDeliveryMode } from "@/lib/contests-unified-rules";
import type { MinidivView } from "@/lib/minidiv";
import {
  isPendingNativeVerdict,
  MAX_MINIDIV_SOURCE_BYTES,
  MINIDIV_POLYGON_MAX_PROBLEMS,
  MINIDIV_POLYGON_MIN_PROBLEMS,
  type MinidivLanguage,
  type MinidivVaultPickerItem,
} from "@/lib/minidiv-polygon-rules";
import { formatMinidivRaceBadge, formatMinidivRaceStatus } from "@/lib/race-focus";
import { rankInk } from "@/lib/scoring";
import type { MinidivActionResult } from "../actions";
import { CopyButtonInline } from "./CopyInline";
import { PlayerBucket } from "./PlayerBucket";

type Action = (form: FormData) => Promise<void>;
type ResultAction = (form: FormData) => Promise<MinidivActionResult>;

const SHORT: Record<string, string> = {
  WRONG_ANSWER: "WA",
  WA: "WA",
  TIME_LIMIT_EXCEEDED: "TLE",
  TLE: "TLE",
  MEMORY_LIMIT_EXCEEDED: "MLE",
  MLE: "MLE",
  RUNTIME_ERROR: "RE",
  RTE: "RE",
  RE: "RE",
  COMPILATION_ERROR: "CE (free)",
  CE: "CE (free)",
  TESTING: "judging…",
  PENDING: "queued…",
  QUEUED: "queued…",
  JUDGING: "judging…",
  RUNNING: "judging…",
  OK: "ACCEPTED",
  AC: "ACCEPTED",
  ACCEPTED: "ACCEPTED",
  IE: "judge error",
  INTERNAL_ERROR: "judge error",
  JUDGE_ERROR: "judge error",
};

const LANGUAGES: readonly { id: MinidivLanguage; label: string }[] = [
  { id: "cpp", label: "C++20 (g++)" },
  { id: "python", label: "Python 3" },
  { id: "java", label: "Java 21" },
];

const LANG_LABEL: Record<string, string> = {
  cpp: "C++20",
  python: "Python 3",
  java: "Java 21",
};

function problemHref(key: string) {
  const [c, i] = key.split("-");
  return `https://codeforces.com/problemset/problem/${c}/${i}`;
}

function normVerdict(raw: string): string {
  return raw.trim().toUpperCase();
}

function verdictTone(raw: string): BadgeTone {
  const v = normVerdict(raw);
  if (v === "OK" || v === "AC" || v === "ACCEPTED") return "success";
  if (isPendingNativeVerdict(v)) return "warning";
  if (v === "CE" || v === "COMPILATION_ERROR") return "info";
  return "danger";
}

function verdictLabel(raw: string): string {
  const v = normVerdict(raw);
  if (v === "OK" || v === "AC" || v === "ACCEPTED") return "AC";
  if (v === "PENDING" || v === "QUEUED") return "Queued";
  if (v === "JUDGING" || v === "TESTING" || v === "RUNNING") return "Judging…";
  if (v === "COMPILATION_ERROR" || v === "CE") return "CE";
  if (v === "WRONG_ANSWER" || v === "WA") return "WA";
  if (v === "TIME_LIMIT_EXCEEDED" || v === "TLE") return "TLE";
  if (v === "MEMORY_LIMIT_EXCEEDED" || v === "MLE") return "MLE";
  if (v === "RUNTIME_ERROR" || v === "RTE" || v === "RE") return "RE";
  if (v === "JUDGE_ERROR" || v === "IE" || v === "INTERNAL_ERROR") return "Judge Error";
  return v;
}

function formatMemoryKb(kb: number | null): string | null {
  if (kb == null || kb <= 0) return null;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
}

const fieldCls =
  "min-h-8 w-full rounded-[2px] border-2 border-control bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-ink/45 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11";

export function MinidivRoom({
  initial,
  viewerId = null,
  canJoin,
  canStart,
  canEditPolygon = false,
  canManageVault = false,
  vaultPolygonProblems = [],
  actions,
}: {
  initial: MinidivView;
  viewerId?: string | null;
  canJoin: boolean;
  /** The host or an admin: may start the lobby before its start time. */
  canStart: boolean;
  canEditPolygon?: boolean;
  canManageVault?: boolean;
  vaultPolygonProblems?: MinidivVaultPickerItem[];
  actions: {
    join: Action;
    leave: Action;
    cancel: Action;
    forceStart: Action;
    updateProblems?: ResultAction;
    submitCode?: ResultAction;
  };
}) {
  const [view, setView] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setView(initial);
  }
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(() => initial.serverNow);
  const live = view.status === "lobby" || view.status === "running";
  const isPolygon = view.problemSource === "polygon";
  const hasPendingNativeSub = isPolygon && view.mySubmissions.some((s) => isPendingNativeVerdict(s.verdict));

  // Polygon submit form state
  const [selectedLetter, setSelectedLetter] = useState<string>(() => initial.problems[0]?.letter ?? "A");
  const [language, setLanguage] = useState<MinidivLanguage>("cpp");
  const [sourceCode, setSourceCode] = useState("");
  const [submitNotice, setSubmitNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [submitting, startSubmit] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submitWindowRef = useRef<HTMLDivElement>(null);

  // Lobby Polygon editor state (aligned with MinidivVaultPicker's own initialIds filtering)
  const hostInitialVaultIds = useMemo(() => {
    const validIds = new Set(vaultPolygonProblems.map((p) => p.id));
    return view.hostLobbyProblems
      .map((p) => p.vaultProblemId)
      .filter((id): id is string => typeof id === "string" && validIds.has(id))
      .slice(0, MINIDIV_POLYGON_MAX_PROBLEMS);
  }, [view.hostLobbyProblems, vaultPolygonProblems]);
  const [lobbySelectedCount, setLobbySelectedCount] = useState<number>(() => hostInitialVaultIds.length);
  const [seenHostKey, setSeenHostKey] = useState(() => hostInitialVaultIds.join(","));
  const nextHostKey = hostInitialVaultIds.join(",");
  if (seenHostKey !== nextHostKey) {
    setSeenHostKey(nextHostKey);
    setLobbySelectedCount(hostInitialVaultIds.length);
  }
  const [problemNotice, setProblemNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [savingProblems, startSaveProblems] = useTransition();

  const refreshView = useCallback(async () => {
    const res = await fetch(`/api/minidiv/${view.id}`, { cache: "no-store" }).catch(() => null);
    if (res?.ok) {
      const next = (await res.json()) as MinidivView;
      setView(next);
    }
  }, [view.id]);

  // Sync clock skew purely in an effect whenever serverNow updates (no Date.now() in render).
  useEffect(() => {
    const t = setTimeout(() => {
      const nextSkew = view.serverNow - Date.now();
      setSkew(nextSkew);
      setNow(Date.now() + nextSkew);
    }, 0);
    return () => clearTimeout(t);
  }, [view.serverNow]);

  useEffect(() => {
    if (!live) return;
    const updateNow = () => {
      if (!document.hidden) setNow(Date.now() + skew);
    };
    const t = setInterval(updateNow, 1000);
    document.addEventListener("visibilitychange", updateNow);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", updateNow);
    };
  }, [live, skew]);

  useEffect(() => {
    if (!live && !hasPendingNativeSub) return;
    let stopped = false;
    const tick = async () => {
      if (document.hidden || stopped) return;
      await refreshView();
    };
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    const intervalMs = hasPendingNativeSub ? 3000 : view.status === "running" ? 6000 : 10000;
    const t = setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [live, hasPendingNativeSub, view.status, refreshView]);

  const letters = useMemo(() => view.problems.map((p) => p.letter), [view.problems]);
  const activeLetter = letters.includes(selectedLetter) ? selectedLetter : (letters[0] ?? "A");
  const timeUp = view.status === "running" && view.endsAt != null && now >= view.endsAt;

  // Viewer status per problem letter derived from own native submissions.
  const myStatusByLetter = useMemo(() => {
    const map = new Map<string, { label: string; tone: BadgeTone }>();
    for (const s of view.mySubmissions) {
      const existing = map.get(s.letter);
      if (existing?.label === "AC") continue;
      const v = normVerdict(s.verdict);
      if (v === "OK" || v === "AC" || v === "ACCEPTED") {
        map.set(s.letter, { label: "AC", tone: "success" });
      } else if (!existing) {
        map.set(s.letter, { label: verdictLabel(v), tone: verdictTone(v) });
      }
    }
    return map;
  }, [view.mySubmissions]);

  const deliveryMode = normalizeDeliveryMode(view.deliveryMode, "online");
  const delivery = deliveryMode !== "online" ? deliveryBadge(deliveryMode, view.venue) : null;
  const hidden = <input type="hidden" name="id" value={view.id} />;

  async function handleFileLoad(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_MINIDIV_SOURCE_BYTES) {
      setSubmitNotice({
        ok: false,
        text: `Source file exceeds the ${Math.round(MAX_MINIDIV_SOURCE_BYTES / 1024)} KB limit.`,
      });
      return;
    }
    try {
      const text = await file.text();
      setSourceCode(text);
      setSubmitNotice(null);
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".py")) setLanguage("python");
      else if (lower.endsWith(".java")) setLanguage("java");
      else if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx") || lower.endsWith(".c")) {
        setLanguage("cpp");
      }
    } catch {
      setSubmitNotice({ ok: false, text: "Could not read that source file. Try pasting your code instead." });
    }
  }

  const myRankIdx = viewerId ? view.standings.findIndex((s) => s.userId === viewerId) : -1;
  const myRow = myRankIdx >= 0 ? view.standings[myRankIdx] : null;
  const leader = view.standings[0];
  const problemTotal = view.problems.length || view.problemCount;
  const remainingSec = view.status === "running" && view.endsAt ? Math.max(0, (view.endsAt - now) / 1000) : null;
  const startsInSec = view.status === "lobby" && view.startsAt ? Math.max(0, (view.startsAt - now) / 1000) : null;
  const raceBadge = formatMinidivRaceBadge({
    status: view.status,
    startsInSec,
    remainingSec,
  });
  const raceStatus = formatMinidivRaceStatus({
    status: view.status,
    problemTotal,
    standingsCount: view.standings.length,
    myRankIndex: myRankIdx,
    mySolved: myRow?.solved ?? null,
    leaderHandle: leader?.handle ?? null,
    leaderSolved: leader?.solved ?? 0,
  });

  return (
    <FocusModeShell
      title={view.title}
      subtitle={`${problemTotal} problems · ${view.durationMin} min${isPolygon ? " · Polygon" : ""}`}
      mode="race"
      triggerLabel="Race Focus"
      showTimer={false}
      wide
      timerSlot={
        <Badge tone={raceBadge.tone} className="font-mono tabular-nums">
          {raceBadge.text}
        </Badge>
      }
      statusSlot={
        <span className="inline-block rounded-[2px] border border-line-soft bg-surface px-2 py-0.5 font-mono text-xs text-ink/85">
          <span className="sm:hidden">{raceStatus.compact}</span>
          <span className="hidden sm:inline">{raceStatus.full}</span>
        </span>
      }
    >
      <div className="space-y-6">
        <div data-focus-hide="true" className="crt flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-2xl">
          <span>
            &gt; {view.title}{" "}
            {view.status === "lobby" && view.startsAt && <span className="text-amber">starts in {hms((view.startsAt - now) / 1000)}</span>}
            {view.status === "running" && view.endsAt && (now < view.endsAt ? <span className="text-amber">{hms((view.endsAt - now) / 1000)} left</span> : <span className="text-glow">time! final judging…</span>)}
            {view.status === "finished" && <span className="text-phosphor">FINISHED{view.standings[0]?.solved ? ` · 🏆 ${view.standings[0].handle}` : ""}</span>}
            {view.status === "cancelled" && <span className="text-signal">cancelled</span>}
            <span className="blink">_</span>
          </span>
          <span className="text-lg opacity-80">
            host {view.host} · {view.problems.length || view.problemCount} problems · {view.durationMin} min
            {isPolygon ? " · Polygon" : view.tag?.startsWith("@letters") ? ` · ${view.letters}` : view.tag ? ` · ${view.tag}` : ""}
          </span>
        </div>

        {(isPolygon || delivery) && (
          <div data-focus-hide="true" className="flex flex-wrap items-center gap-2">
            {isPolygon && <Badge tone="accent">Polygon · Native Judge</Badge>}
            {delivery && <Badge tone={delivery.tone}>{delivery.label}</Badge>}
          </div>
        )}

      {view.status === "lobby" && (
        <Window title="LOBBY">
          <p className="mb-3">
            {view.standings.length} player{view.standings.length === 1 ? "" : "s"} in.{" "}
            {isPolygon
              ? `${view.problemCount} curated Polygon problems are locked and stay hidden until start.`
              : "Problems are revealed when it starts."}{" "}
            Share the link so friends can join.
          </p>
          <div className="flex flex-wrap gap-3">
            {canJoin && !view.joined && (
              <form action={actions.join}>
                {hidden}
                <SubmitButton pendingText="JOINING…">▶ JOIN</SubmitButton>
              </form>
            )}
            {view.joined && !view.isHost && (
              <UndoForm
                action={actions.leave}
                undoAction={actions.join}
                undoFields={{ id: view.id }}
                undoMessage={`Left "${view.title}" lobby.`}
                undoLabel="REJOIN"
              >
                {hidden}
                <button className="btn btn-ghost">LEAVE</button>
              </UndoForm>
            )}
            {canStart && (
              <form action={actions.forceStart}>
                {hidden}
                <ConfirmButton
                  title="FORCE START MINI DIV"
                  message={`Start "${view.title}" now for the ${view.standings.length} players in the lobby?`}
                  confirmLabel="FORCE START"
                  danger={false}
                  className="btn"
                >
                  ⚡ FORCE START
                </ConfirmButton>
              </form>
            )}
            {view.isHost && (
              <form action={actions.cancel}>
                {hidden}
                <ConfirmButton
                  title="CANCEL MINI DIV"
                  message={`Cancel "${view.title}" for everyone? This cannot be undone.`}
                  confirmLabel="CANCEL ROUND"
                  className="btn btn-danger"
                >
                  CANCEL ROUND
                </ConfirmButton>
              </form>
            )}
            <CopyButtonInline />
            <a href="/api/contests.ics" className="btn btn-ghost">📅 REMIND ME</a>
          </div>

          {canEditPolygon && actions.updateProblems && (
            <details className="mt-4 rounded-[2px] border-2 border-line-soft bg-subtle/50 px-3 py-2.5">
              <summary className="flex cursor-pointer select-none items-center font-mono text-xs font-semibold text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11">
                Edit Polygon Problem Set ({view.hostLobbyProblems.length} selected · hidden from players)
              </summary>
              <form
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setProblemNotice(null);
                  const fd = new FormData(e.currentTarget);
                  fd.set("id", view.id);
                  startSaveProblems(async () => {
                    try {
                      const res = await actions.updateProblems!(fd);
                      if (!res.ok) {
                        setProblemNotice({ ok: false, text: res.error });
                        return;
                      }
                      setProblemNotice({ ok: true, text: res.message ?? "Saved Polygon problem set." });
                      await refreshView();
                    } catch (err) {
                      setProblemNotice({
                        ok: false,
                        text: err instanceof Error ? err.message : "Could not save problem set. Please try again.",
                      });
                    }
                  });
                }}
              >
                <MinidivVaultPicker
                  key={nextHostKey}
                  problems={vaultPolygonProblems}
                  initialIds={hostInitialVaultIds}
                  canManageVault={canManageVault}
                  onChange={(ids) => setLobbySelectedCount(ids.length)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    disabled={savingProblems || lobbySelectedCount < MINIDIV_POLYGON_MIN_PROBLEMS}
                  >
                    {savingProblems ? "Saving…" : "Save Problem Set"}
                  </Button>
                </div>
                {problemNotice && (
                  <Inset
                    tone={problemNotice.ok ? "success" : "danger"}
                    role={problemNotice.ok ? "status" : "alert"}
                    className="text-xs font-medium"
                  >
                    {problemNotice.text}
                  </Inset>
                )}
              </form>
            </details>
          )}

          <div className="mt-5">
            <PlayerBucket players={view.standings} hostId={view.hostId} />
          </div>
        </Window>
      )}

      {view.status === "running" && (
        <div data-focus-hide="true">
          <Window title="PLAYERS.BKT">
            <PlayerBucket players={view.standings} hostId={view.hostId} />
          </Window>
        </div>
      )}

      {view.problems.length > 0 && (
        <Window title={isPolygon ? "PROBLEMS (POLYGON)" : "PROBLEMS.TXT"}>
          {isPolygon ? (
            <>
              <ul className="grid gap-2.5 sm:grid-cols-2">
                {view.problems.map((p) => {
                  const status = myStatusByLetter.get(p.letter);
                  const canSelect = view.status === "running" && view.joined && !timeUp;
                  const selected = canSelect && activeLetter === p.letter;
                  const limits =
                    p.timeLimitMs != null || p.memoryLimitMb != null
                      ? `${p.timeLimitMs ?? 2000} ms · ${p.memoryLimitMb ?? 256} MB`
                      : null;
                  return (
                    <li
                      key={p.letter}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-2 px-3 py-2 transition-colors ${
                        selected ? "border-acm bg-acm/10" : "border-line-soft bg-surface"
                      }`}
                    >
                      {canSelect ? (
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setSelectedLetter(p.letter);
                            setSubmitNotice(null);
                            submitWindowRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                          }}
                          className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 text-left focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11"
                        >
                          <span className="grid h-8 min-w-8 shrink-0 place-items-center rounded-[2px] border-2 border-line bg-navy px-1 font-pixel text-xs text-paper">
                            {p.letter}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="min-w-0 max-w-full truncate font-semibold text-title hover:underline">
                                {p.name}
                              </span>
                              {status && <Badge tone={status.tone}>{status.label}</Badge>}
                              {selected && <Badge tone="accent">Selected</Badge>}
                            </span>
                            {limits && <span className="block font-mono text-xs text-ink/70">{limits}</span>}
                          </span>
                        </button>
                      ) : (
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="grid h-8 min-w-8 shrink-0 place-items-center rounded-[2px] border-2 border-line bg-navy px-1 font-pixel text-xs text-paper">
                            {p.letter}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="min-w-0 max-w-full truncate font-semibold text-title">{p.name}</span>
                              {status && <Badge tone={status.tone}>{status.label}</Badge>}
                            </div>
                            {limits && <div className="font-mono text-xs text-ink/70">{limits}</div>}
                          </div>
                        </div>
                      )}
                      <div className="flex shrink-0 items-center gap-1.5">
                        <OpenInIdeLink
                          problem={{
                            source: "minidiv",
                            key: `md-${view.id}-${p.letter}`,
                            label: `${p.letter}. ${p.name}`,
                            isPrivate: true,
                          }}
                          sourcePage="minidiv"
                          signedIn={Boolean(viewerId)}
                        />
                        {p.hasStatementPdf ? (
                          <ButtonLink
                            href={`/api/minidiv/${view.id}/problems/${encodeURIComponent(p.letter)}/statement`}
                            external
                            variant="secondary"
                            size="sm"
                          >
                            PDF ↗
                          </ButtonLink>
                        ) : (
                          <span className="font-mono text-xs text-ink/70">No PDF</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {view.status === "running" && (
                <p className="mt-2.5 text-xs text-ink/75">
                  {timeUp
                    ? "Time is up — final submissions are being judged."
                    : view.joined
                      ? "Click any problem to select it, open its PDF, and submit below — judged natively on PXL Worker."
                      : "Spectator view — join during the lobby to submit solutions."}
                </p>
              )}
            </>
          ) : (
            <>
              <ul className="grid gap-2 sm:grid-cols-2">
                {view.problems.map((p) => (
                  <li key={p.letter} className="flex items-center gap-3 border-2 border-line bg-surface px-3 py-2">
                    <span className="grid h-8 min-w-8 shrink-0 place-items-center border-2 border-line bg-navy px-1 font-pixel text-xs text-paper">
                      {p.letter}
                    </span>
                    <TrackedProblemLink
                      href={problemHref(p.key)}
                      source="minidiv"
                      problemKey={p.key.replace("-", "")}
                      rating={p.rating}
                      className="min-w-0 flex-1 truncate font-semibold hover:underline"
                    >
                      {p.name} ↗
                    </TrackedProblemLink>
                    <OpenInIdeLink
                      problem={{
                        source: "minidiv",
                        key: p.key.replace("-", ""),
                        label: p.name,
                        url: problemHref(p.key),
                      }}
                      sourcePage="minidiv"
                      signedIn={Boolean(viewerId)}
                    />
                    {view.status === "finished" && <span className="font-term text-lg text-ink/75">{p.rating}</span>}
                  </li>
                ))}
              </ul>
              {view.status === "running" && <p className="mt-2 text-xs text-ink/75">Submit on Codeforces as usual. Ratings are hidden until the end.</p>}
            </>
          )}
        </Window>
      )}

      {isPolygon && view.status === "running" && view.joined && actions.submitCode && view.problems.length > 0 && (
        <div ref={submitWindowRef}>
          <Window title="SUBMIT SOLUTION">
            {timeUp ? (
              <p className="text-sm text-ink/80">Time is up — submissions are closed while final judging completes.</p>
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setSubmitNotice(null);
                  if (!sourceCode.trim()) {
                    setSubmitNotice({ ok: false, text: "Paste your solution source code before submitting." });
                    return;
                  }
                  const byteLen = new TextEncoder().encode(sourceCode).length;
                  if (byteLen > MAX_MINIDIV_SOURCE_BYTES) {
                    setSubmitNotice({
                      ok: false,
                      text: `Source code exceeds the ${Math.round(MAX_MINIDIV_SOURCE_BYTES / 1024)} KB limit.`,
                    });
                    return;
                  }
                  const fd = new FormData();
                  fd.set("id", view.id);
                  fd.set("letter", activeLetter);
                  fd.set("language", language);
                  fd.set("sourceCode", sourceCode);
                  startSubmit(async () => {
                    try {
                      const res = await actions.submitCode!(fd);
                      if (!res.ok) {
                        setSubmitNotice({ ok: false, text: res.error });
                        return;
                      }
                      setSourceCode("");
                      setSubmitNotice({ ok: true, text: res.message ?? `Submitted Problem ${activeLetter}.` });
                      await refreshView();
                    } catch (err) {
                      setSubmitNotice({
                        ok: false,
                        text: err instanceof Error ? err.message : "Could not submit solution. Please try again.",
                      });
                    }
                  });
                }}
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block space-y-1 text-xs font-medium text-ink/85">
                    <span>Problem</span>
                    <select
                      name="letter"
                      value={activeLetter}
                      onChange={(e) => setSelectedLetter(e.target.value)}
                      className={fieldCls}
                    >
                      {view.problems.map((p) => (
                        <option key={p.letter} value={p.letter}>
                          {p.letter} — {p.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1 text-xs font-medium text-ink/85">
                    <span>Language</span>
                    <select
                      name="language"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value as MinidivLanguage)}
                      className={fieldCls}
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-end">
                    <input
                      ref={fileInputRef}
                      type="file"
                      tabIndex={-1}
                      aria-hidden="true"
                      accept=".cpp,.cc,.cxx,.c,.py,.java,.txt"
                      className="sr-only"
                      onChange={(e) => {
                        void handleFileLoad(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Load source file…
                    </Button>
                  </div>
                </div>

                <label className="block space-y-1 text-xs font-medium text-ink/85">
                  <span>Source code</span>
                  <textarea
                    name="sourceCode"
                    value={sourceCode}
                    onChange={(e) => setSourceCode(e.target.value)}
                    rows={10}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    placeholder="Paste your C++, Python, or Java solution here…"
                    className="w-full rounded-[2px] border-2 border-control bg-surface p-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink/45 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-ink/70">
                    Max {Math.round(MAX_MINIDIV_SOURCE_BYTES / 1024)} KB · 5s cooldown between submissions.
                  </span>
                  <Button type="submit" variant="primary" size="sm" disabled={submitting}>
                    {submitting ? "Submitting…" : `Submit Problem ${activeLetter}`}
                  </Button>
                </div>

                {submitNotice && (
                  <Inset
                    tone={submitNotice.ok ? "success" : "danger"}
                    role={submitNotice.ok ? "status" : "alert"}
                    className="text-xs font-medium"
                  >
                    {submitNotice.text}
                  </Inset>
                )}
              </form>
            )}
          </Window>
        </div>
      )}

      {isPolygon && view.mySubmissions.length > 0 && (
        <Window title={`MY SUBMISSIONS (${view.mySubmissions.length})`} bodyClassName="overflow-x-auto p-0">
          <table className="w-full min-w-[520px] text-left text-xs">
            <caption className="sr-only">Your Polygon Mini Div submissions</caption>
            <thead className="bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="p-2.5">Time</th>
                <th className="p-2.5">Prob</th>
                <th className="p-2.5">Lang</th>
                <th className="p-2.5">Verdict</th>
                <th className="p-2.5">Tests</th>
                <th className="p-2.5">Resources</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft tabular-nums">
              {view.mySubmissions.map((s) => {
                const mem = formatMemoryKb(s.maxMemoryKb);
                const pending = isPendingNativeVerdict(s.verdict);
                return (
                  <tr key={s.id} className="align-top">
                    <td className="p-2.5 font-mono text-ink/75">{hms(s.sec)}</td>
                    <td className="p-2.5 font-mono font-bold text-title">{s.letter}</td>
                    <td className="p-2.5 text-ink/80">{LANG_LABEL[s.language] ?? s.language}</td>
                    <td className="p-2.5">
                      <Badge tone={verdictTone(s.verdict)}>{verdictLabel(s.verdict)}</Badge>
                      {s.compileOutput && (
                        <details className="mt-1.5">
                          <summary className="cursor-pointer font-mono text-[11px] text-ink/75 hover:text-title focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber">
                            Compiler output
                          </summary>
                          <pre className="mt-1 max-h-40 max-w-xs overflow-auto whitespace-pre-wrap break-all rounded-[2px] border border-line-soft bg-subtle p-2 font-mono text-[11px] text-ink">
                            {s.compileOutput}
                          </pre>
                        </details>
                      )}
                    </td>
                    <td className="p-2.5 font-mono text-ink/75">
                      {pending ? "…" : s.totalTests > 0 ? `${s.passedTests}/${s.totalTests}` : "—"}
                    </td>
                    <td className="p-2.5 font-mono text-ink/75">
                      {s.maxRuntimeMs != null ? `${s.maxRuntimeMs} ms` : "—"}
                      {mem ? ` · ${mem}` : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Window>
      )}

      {view.status !== "lobby" && view.status !== "cancelled" && (
        <Window title="STANDINGS (ICPC)" bodyClassName="overflow-x-auto p-0">
          <table className="w-full min-w-[480px] text-left">
            <caption className="sr-only">Standings: solved, then penalty minutes</caption>
            <thead className="bg-beige font-pixel text-[8px] uppercase">
              <tr>
                <th className="p-2">#</th>
                <th className="p-2">Player</th>
                <th className="p-2 text-center">=</th>
                <th className="p-2 text-center">Pen</th>
                {letters.map((l) => <th key={l} className="p-2 text-center">{l}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y-2 divide-ink/10" style={{ fontVariantNumeric: "tabular-nums" }}>
              {view.standings.map((s, i) => (
                <tr key={s.userId} className={i === 0 && s.solved ? "bg-amber/20" : ""}>
                  <td className="p-2 font-pixel text-[10px]">{i + 1}</td>
                  <td className="p-2">
                    {s.hasCfHandle ? (
                      <Link href={`/u/${encodeURIComponent(s.handle)}`} className="font-semibold hover:underline" style={{ color: rankInk(s.rating) }}>
                        {s.handle}
                      </Link>
                    ) : (
                      <span className="font-semibold text-title">{s.handle}</span>
                    )}
                  </td>
                  <td className="p-2 text-center font-semibold">{s.solved}</td>
                  <td className="p-2 text-center text-ink/70">{Math.floor(s.penalty / 60)}</td>
                  {letters.map((l) => {
                    const c = s.cells[l];
                    return (
                      <td key={l} className="p-2 text-center font-term text-lg">
                        {!c ? (
                          <span className="text-ink/30">·</span>
                        ) : c.acSec != null ? (
                          <span className="block bg-phosphor/40" title={`accepted at ${hms(c.acSec)}`}>
                            +{c.wrong || ""}
                            <span className="block text-xs">{Math.floor(c.acSec / 60)}′</span>
                          </span>
                        ) : c.pending ? (
                          <span className="text-acm">?</span>
                        ) : (
                          <span className="block bg-signal/20 text-signal">−{c.wrong}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Window>
      )}

      {view.feed.length > 0 && (
        <Window title="JUDGE_FEED.LOG" bodyClassName="p-0">
          <ul className="crt px-4 py-3 text-lg">
            {view.feed.map((f) => {
              const v = normVerdict(f.verdict);
              const pending = isPendingNativeVerdict(v);
              return (
                <li key={f.id}>
                  &gt; [{hms(f.sec)}] {f.handle} · {f.letter}:{" "}
                  <span
                    className={
                      v === "OK" || v === "AC" || v === "ACCEPTED"
                        ? "text-phosphor"
                        : pending || v === "COMPILATION_ERROR" || v === "CE"
                          ? "text-glow"
                          : "text-amber"
                    }
                  >
                    {SHORT[v] ?? v}
                    {v !== "OK" &&
                    v !== "AC" &&
                    v !== "ACCEPTED" &&
                    !pending &&
                    v !== "COMPILATION_ERROR" &&
                    v !== "CE" &&
                    v !== "JUDGE_ERROR" &&
                    v !== "IE" &&
                    v !== "INTERNAL_ERROR"
                      ? ` on test ${f.passedTests + 1} (+20)`
                      : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </Window>
      )}

      <div data-focus-hide="true">
        <Link href="/minidiv" className="btn btn-ghost">◀ ALL MINI DIVS</Link>
      </div>
      </div>
    </FocusModeShell>
  );
}
