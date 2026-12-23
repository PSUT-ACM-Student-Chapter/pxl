"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { IcpcNotificationPrompt } from "@/components/IcpcNotificationPrompt";
import {
  enqueueRunnerAction,
  generateClientDedupKey,
  readRunnerQueue,
  removeRunnerAction,
  withCrossTabLock,
} from "@/lib/icpc-offline-client";
import { computeWaitUrgency } from "@/lib/icpc-runner-utils";
import {
  cancelPrintJobAction,
  claimPrintJobAction,
  deliverPrintJobAction,
  releasePrintJobAction,
} from "./actions";

type PrintJobItem = {
  id: string;
  teamId: string;
  teamName: string;
  lab: string | null;
  seat: string | null;
  filename: string;
  language: string;
  lineCount: number;
  pages: number;
  status: "queued" | "printing" | "delivered" | "cancelled";
  claimedBy: string | null;
  claimedByName: string | null;
  claimedAt: string | null;
  deliveredBy: string | null;
  deliveredByName: string | null;
  deliveredAt: string | null;
  createdAt: string;
};

type PrintQueueResponse = {
  ok: boolean;
  labs?: string[];
  jobs?: PrintJobItem[];
};

type PrintRequestState = {
  job: PrintJobItem;
  code: string;
  nonce: number;
};

export function PrintQueueClient({
  contest,
  currentUserId,
  canAdminStudio,
  canOverride,
  pushPublicKey = null,
}: {
  contest: { slug: string; title: string };
  currentUserId: string;
  canAdminStudio: boolean;
  canOverride: boolean;
  pushPublicKey?: string | null;
}) {
  const [jobs, setJobs] = useState<PrintJobItem[]>([]);
  const [labs, setLabs] = useState<string[]>([]);
  const [selectedLab, setSelectedLab] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"active" | "delivered" | "all">("active");
  const [liveStatus, setLiveStatus] = useState<"live" | "syncing" | "error">("syncing");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [printRequest, setPrintRequest] = useState<PrintRequestState | null>(null);
  const [loadingCodeId, setLoadingCodeId] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, startTransition] = useTransition();
  const pollSeqRef = useRef(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!confirmCancelId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmCancelId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmCancelId]);

  // Scope @media print rules to hide Arena chrome only on this page
  useEffect(() => {
    document.documentElement.dataset.print = "code";
    return () => {
      if (document.documentElement.dataset.print === "code") {
        delete document.documentElement.dataset.print;
      }
    };
  }, []);

  // Trigger window.print() after the print sheet has painted (never races with startTransition)
  useEffect(() => {
    if (!printRequest) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        window.print();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [printRequest]);

  const loadQueue = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++pollSeqRef.current;
    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    if (opts?.silent) {
      setLiveStatus((prev) => (prev === "error" ? "syncing" : prev));
    } else {
      setLiveStatus("syncing");
    }
    try {
      const qs = selectedLab !== "all" ? `?lab=${encodeURIComponent(selectedLab)}` : "";
      const res = await fetch(`/api/icpc/${encodeURIComponent(contest.slug)}/print-jobs${qs}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (seq !== pollSeqRef.current) return;
      if (!res.ok) {
        setLiveStatus("error");
        return;
      }
      const data = (await res.json()) as PrintQueueResponse;
      if (seq !== pollSeqRef.current) return;
      if (!data.ok) {
        setLiveStatus("error");
        return;
      }
      if (data.jobs) setJobs(data.jobs);
      if (data.labs) setLabs(data.labs);
      setNowMs(Date.now());
      setLiveStatus("live");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq === pollSeqRef.current) setLiveStatus("error");
    } finally {
      if (seq === pollSeqRef.current) setLoading(false);
    }
  }, [contest.slug, selectedLab]);

  useEffect(() => {
    let active = true;
    let loopToken = 0;
    const schedule = (delayMs: number, token: number, silent: boolean) => {
      if (!active || token !== loopToken) return;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      pollTimerRef.current = setTimeout(async () => {
        pollTimerRef.current = null;
        if (!active || token !== loopToken) return;
        if (!document.hidden) await loadQueue({ silent });
        if (active && token === loopToken) schedule(6_000, token, true);
      }, delayMs);
    };
    const onVisChange = () => {
      if (!document.hidden && active) {
        const nextToken = ++loopToken;
        schedule(200, nextToken, true);
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    schedule(0, loopToken, false);
    return () => {
      active = false;
      loopToken += 1;
      document.removeEventListener("visibilitychange", onVisChange);
      pollAbortRef.current?.abort();
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [loadQueue]);

  function openPrintSheet(job: PrintJobItem, code: string) {
    setPrintRequest((prev) => ({ job, code, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  async function handleReprint(job: PrintJobItem) {
    if (loadingCodeId) return;
    setLoadingCodeId(job.id);
    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(contest.slug)}/print-jobs?jobId=${encodeURIComponent(job.id)}`,
        { cache: "no-store" },
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        job?: { code: string };
      };
      if (!res.ok || !data.ok || !data.job) {
        setFlash({ kind: "err", text: data.error ?? "Could not load source code for printing." });
        return;
      }
      openPrintSheet(job, data.job.code);
    } catch {
      setFlash({ kind: "err", text: "Network error loading source code for printing." });
    } finally {
      setLoadingCodeId(null);
    }
  }

  function handleClaimAndPrint(job: PrintJobItem) {
    startTransition(async () => {
      try {
        const res = await claimPrintJobAction(contest.slug, job.id);
        if (res.ok) {
          setFlash({ kind: "ok", text: res.message });
          openPrintSheet(job, res.data.code);
          await loadQueue();
        } else {
          setFlash({ kind: "err", text: res.error });
        }
      } catch {
        setFlash({ kind: "err", text: "Network error claiming print job." });
      }
    });
  }

  const loadQueueRef = useRef(loadQueue);
  useEffect(() => {
    loadQueueRef.current = loadQueue;
  }, [loadQueue]);

  useEffect(() => {
    const scopeKey = `print:${contest.slug}`;
    let cancelled = false;
    const flush = async () => {
      if (cancelled || readRunnerQueue(scopeKey).length === 0) return;
      await withCrossTabLock(`runner:${scopeKey}`, 15_000, async () => {
        const queued = readRunnerQueue(scopeKey);
        if (queued.length === 0 || cancelled) return;
        let synced = 0;
        let failed = 0;
        for (const act of queued) {
          if (cancelled) break;
          if (act.kind !== "print_done") {
            removeRunnerAction(scopeKey, act.id);
            continue;
          }
          try {
            const res = await deliverPrintJobAction(contest.slug, act.targetId);
            removeRunnerAction(scopeKey, act.id);
            if (res.ok) synced += 1;
            else failed += 1;
          } catch {
            break;
          }
        }
        if (cancelled) return;
        if (synced > 0) {
          setFlash({
            kind: "ok",
            text: `Reconnected! Synced ${synced} queued print update${synced === 1 ? "" : "s"}${failed > 0 ? ` (${failed} already handled)` : ""}.`,
          });
          await loadQueueRef.current();
        } else if (failed > 0) {
          setFlash({
            kind: "err",
            text: `${failed} queued offline print update${failed === 1 ? "" : "s"} could not be applied (already handled or changed).`,
          });
          await loadQueueRef.current();
        }
      });
    };
    void flush();
    const onOnline = () => {
      void flush();
    };
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => {
      if (typeof navigator === "undefined" || navigator.onLine) void flush();
    }, 15_000);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.clearInterval(timer);
    };
  }, [contest.slug]);

  function runJobAction(
    fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>,
    offlineMeta?: { kind: "print_done"; targetId: string },
  ) {
    startTransition(async () => {
      try {
        const res = await fn();
        if (res.ok) {
          setFlash({ kind: "ok", text: res.message });
          await loadQueue();
        } else {
          setFlash({ kind: "err", text: res.error });
        }
      } catch {
        if (offlineMeta) {
          const saved = enqueueRunnerAction(`print:${contest.slug}`, {
            id: generateClientDedupKey(),
            kind: offlineMeta.kind,
            targetId: offlineMeta.targetId,
            queuedAtMs: Date.now(),
          });
          if (saved.ok) {
            setFlash({
              kind: "ok",
              text: "Offline — update queued locally and will sync when Wi-Fi returns.",
            });
            return;
          }
        }
        setFlash({ kind: "err", text: "Network error updating print job." });
      }
    });
  }

  const visibleJobs = useMemo(() => {
    return jobs.filter((j) => {
      if (statusFilter === "active") return j.status === "queued" || j.status === "printing";
      if (statusFilter === "delivered") return j.status === "delivered";
      return true;
    });
  }, [jobs, statusFilter]);

  const counts = useMemo(
    () => ({
      queued: jobs.filter((j) => j.status === "queued").length,
      printing: jobs.filter((j) => j.status === "printing").length,
      delivered: jobs.filter((j) => j.status === "delivered").length,
    }),
    [jobs],
  );

  const printLines = useMemo(() => {
    if (!printRequest) return [];
    const trimmed = printRequest.code.endsWith("\n")
      ? printRequest.code.slice(0, -1)
      : printRequest.code;
    return trimmed.split("\n");
  }, [printRequest]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      {/* Screen-only Queue Management UI */}
      <div className="space-y-5 print:hidden">
        <header className="space-y-2 border-b-2 border-line/30 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-ink/65">
                  {contest.title} · PC² Code Printing
                </p>
                <span
                  className={`border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    liveStatus === "error"
                      ? "border-signal bg-signal/15 text-rose-800 dark:text-rose-200"
                      : "border-emerald-600/60 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                  }`}
                >
                  {liveStatus === "error" ? "● RETRYING" : liveStatus === "syncing" ? "● SYNCING" : "● LIVE"}
                </span>
              </div>
              <h1 className="font-pixel text-base text-title sm:text-lg">RUNNER PRINT QUEUE</h1>
            </div>
            <button type="button" onClick={() => void loadQueue()} className="btn btn-ghost min-h-11 text-xs">
              ↻ Refresh
            </button>
          </div>
          <nav aria-label="Contest operations" className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink/65">
            <Link
              href={`/icpc/${encodeURIComponent(contest.slug)}/balloons`}
              className="hover:text-ink hover:underline"
            >
              Balloon Queue
            </Link>
            <span aria-hidden="true">·</span>
            <Link
              href={`/icpc/${encodeURIComponent(contest.slug)}/seat-map`}
              className="hover:text-ink hover:underline"
            >
              Seat Map
            </Link>
            {canAdminStudio && (
              <>
                <span aria-hidden="true">·</span>
                <Link
                  href={`/icpc/${encodeURIComponent(contest.slug)}/admin`}
                  className="hover:text-ink hover:underline"
                >
                  Admin Studio
                </Link>
              </>
            )}
          </nav>
        </header>

        <IcpcNotificationPrompt
          role="print_queue"
          contestSlug={contest.slug}
          pushPublicKey={pushPublicKey}
        />

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-3 gap-3 font-mono text-xs">
          <div className="border-2 border-line bg-panel p-3">
            <p className="text-ink/60">QUEUED</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-300">
              {counts.queued}
            </p>
          </div>
          <div className="border-2 border-line bg-panel p-3">
            <p className="text-ink/60">PRINTING / IN HAND</p>
            <p className="mt-1 text-2xl font-bold text-sky-700 dark:text-sky-300">
              {counts.printing}
            </p>
          </div>
          <div className="border-2 border-line bg-panel p-3">
            <p className="text-ink/60">DELIVERED</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-300">
              {counts.delivered}
            </p>
          </div>
        </div>

        {/* Lab & Status Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-line/50 bg-panel px-4 py-3 font-mono text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-ink/70">LAB:</span>
            <button
              type="button"
              onClick={() => setSelectedLab("all")}
              className={`min-h-11 border px-3 py-1.5 ${
                selectedLab === "all"
                  ? "border-line bg-acm text-white font-bold"
                  : "border-line/40 bg-surface text-ink/80"
              }`}
            >
              All Labs
            </button>
            {labs.map((lab) => (
              <button
                key={lab}
                type="button"
                onClick={() => setSelectedLab(lab)}
                className={`min-h-11 border px-3 py-1.5 ${
                  selectedLab === lab
                    ? "border-line bg-acm text-white font-bold"
                    : "border-line/40 bg-surface text-ink/80"
                }`}
              >
                {lab}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectedLab("__unassigned__")}
              className={`min-h-11 border px-3 py-1.5 ${
                selectedLab === "__unassigned__"
                  ? "border-line bg-acm text-white font-bold"
                  : "border-line/40 bg-surface text-ink/80"
              }`}
            >
              Unassigned
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["active", "delivered", "all"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-11 border px-3 py-1.5 uppercase ${
                  statusFilter === st
                    ? "border-line bg-acm text-white font-bold"
                    : "border-line/40 bg-surface text-ink/80"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {flash && (
          <div
            role={flash.kind === "ok" ? "status" : "alert"}
            className={`border-2 px-4 py-2 font-mono text-xs ${
              flash.kind === "ok"
                ? "border-emerald-600 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                : "border-rose-600 bg-rose-500/10 text-rose-800 dark:text-rose-200"
            }`}
          >
            {flash.text}
          </div>
        )}

        {/* Queue List */}
        <div className="space-y-3">
          {loading && (
            <div className="border-2 border-line/40 bg-panel p-8 text-center font-mono text-xs text-ink/60">
              Loading print queue…
            </div>
          )}
          {!loading && visibleJobs.length === 0 && (
            <div className="border-2 border-line/40 bg-panel p-8 text-center font-mono text-xs text-ink/60">
              No print requests in this view. Contestants can send code directly from PXL IDE via &ldquo;Print Code&rdquo;.
            </div>
          )}

          {visibleJobs.map((job) => {
            const isMine = job.claimedBy === currentUserId;
            const isActiveJob = job.status === "queued" || job.status === "printing";
            const wait = isActiveJob ? computeWaitUrgency(job.createdAt, nowMs) : null;
            const waitBadgeClass =
              wait?.level === "urgent"
                ? "border-rose-600/80 bg-rose-500/15 text-rose-900 dark:text-rose-200"
                : wait?.level === "warn"
                  ? "border-amber-600/80 bg-amber-500/15 text-amber-950 dark:text-amber-200"
                  : "border-line/40 bg-surface text-ink/75";
            return (
              <article key={job.id} className="border-2 border-line bg-panel p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="border border-line bg-console px-2 py-0.5 font-mono text-xs font-bold text-paper">
                        {job.lab || "No Lab"} · {job.seat || "No Seat"}
                      </span>
                      <span className="font-sans text-base font-bold text-title">
                        {job.teamName}
                      </span>
                      <span
                        className={`border px-2 py-0.5 font-mono text-[11px] font-bold uppercase ${
                          job.status === "queued"
                            ? "border-amber-600 bg-amber-500/15 text-amber-950 dark:text-amber-200"
                            : job.status === "printing"
                              ? "border-sky-500 bg-sky-500/15 text-sky-900 dark:text-sky-200"
                              : job.status === "delivered"
                                ? "border-emerald-600 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                                : "border-line/40 bg-surface text-ink/60"
                        }`}
                      >
                        {job.status}
                      </span>
                      {wait && (
                        <span
                          title={`Waiting ${wait.label} since requested`}
                          className={`border px-1.5 py-0.5 font-mono text-[11px] font-bold ${waitBadgeClass}`}
                        >
                          ⏱ {wait.label}
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-xs text-ink/70">
                      <span className="font-bold text-ink">{job.filename}</span> ({job.language}) ·{" "}
                      {job.lineCount} lines (~{job.pages} {job.pages === 1 ? "page" : "pages"}) ·{" "}
                      Requested {new Date(job.createdAt).toLocaleTimeString()}
                      {job.claimedByName ? ` · Claimed by ${job.claimedByName}` : ""}
                      {job.deliveredByName ? ` · Delivered by ${job.deliveredByName}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    {job.status === "queued" && (
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => handleClaimAndPrint(job)}
                        className="btn btn-primary min-h-11 text-xs"
                      >
                        🖨 CLAIM &amp; PRINT
                      </button>
                    )}
                    {job.status === "printing" && (
                      <>
                        {(isMine || canOverride) && (
                          <button
                            type="button"
                            disabled={loadingCodeId === job.id}
                            onClick={() => void handleReprint(job)}
                            className="btn btn-ghost min-h-11 text-xs"
                          >
                            {loadingCodeId === job.id ? "LOADING…" : "🖨 RE-PRINT"}
                          </button>
                        )}
                        {(isMine || canOverride) && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              runJobAction(
                                () => deliverPrintJobAction(contest.slug, job.id),
                                { kind: "print_done", targetId: job.id },
                              )
                            }
                            className="btn btn-primary min-h-11 text-xs"
                          >
                            ✓ MARK DELIVERED
                          </button>
                        )}
                        {(isMine || canOverride) && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() =>
                              runJobAction(() => releasePrintJobAction(contest.slug, job.id))
                            }
                            className="btn btn-ghost min-h-11 text-xs"
                          >
                            RELEASE
                          </button>
                        )}
                      </>
                    )}
                    {job.status === "delivered" && canOverride && (
                      <button
                        type="button"
                        disabled={loadingCodeId === job.id}
                        onClick={() => void handleReprint(job)}
                        className="btn btn-ghost min-h-11 text-xs"
                      >
                        {loadingCodeId === job.id ? "LOADING…" : "🖨 RE-PRINT"}
                      </button>
                    )}
                    {((job.status === "queued" && canOverride) ||
                      (job.status === "printing" && (isMine || canOverride))) &&
                      (confirmCancelId === job.id ? (
                        <div className="inline-flex flex-wrap items-center gap-2 border-2 border-signal bg-signal/15 px-2.5 py-1">
                          <span className="font-bold text-rose-800 dark:text-rose-200">Cancel print?</span>
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => {
                              setConfirmCancelId(null);
                              runJobAction(() => cancelPrintJobAction(contest.slug, job.id));
                            }}
                            className="min-h-11 border border-line bg-signal px-3 py-1 font-bold text-white hover:brightness-110 disabled:opacity-50"
                          >
                            CONFIRM
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelId(null)}
                            className="min-h-11 border border-line/40 bg-surface px-3 py-1 text-ink hover:border-line"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => setConfirmCancelId(job.id)}
                          className="min-h-11 px-2 font-mono text-xs font-bold text-rose-800 underline hover:opacity-80 dark:text-rose-200"
                        >
                          Cancel
                        </button>
                      ))}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* Print-Only Sheet (clean black-and-white laser printout with Team/Lab/Seat header + line numbers) */}
      {printRequest && (
        <section className="hidden print:block print:text-black print:bg-white">
          <div className="mb-4 border-b-2 border-black pb-3">
            <div className="flex items-baseline justify-between gap-4">
              <h1 className="font-mono text-xl font-bold uppercase">
                {printRequest.job.lab || "NO LAB"} — {printRequest.job.seat || "NO SEAT"}
              </h1>
              <span className="font-mono text-xs">
                {contest.title} · {new Date(printRequest.job.createdAt).toLocaleTimeString()}
              </span>
            </div>
            <p className="mt-1 font-sans text-lg font-bold">{printRequest.job.teamName}</p>
            <p className="font-mono text-xs">
              File: {printRequest.job.filename} ({printRequest.job.language}) ·{" "}
              {printRequest.job.lineCount} lines
            </p>
          </div>
          <pre className="font-mono text-[10px] leading-[1.35] whitespace-pre-wrap">
            {printLines.map((line, i) => (
              <div key={i} className="flex gap-3">
                <span className="w-8 shrink-0 select-none text-right opacity-60">{i + 1}</span>
                <span className="min-w-0 flex-1 break-all">{line || " "}</span>
              </div>
            ))}
          </pre>
        </section>
      )}
    </div>
  );
}
