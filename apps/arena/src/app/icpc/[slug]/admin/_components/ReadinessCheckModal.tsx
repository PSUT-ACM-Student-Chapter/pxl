"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, type BadgeTone } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { DependencyHealthStrip } from "@/components/icpc/DependencyHealthStrip";
import { useCampusLanProbe } from "@/lib/icpc-lan-probe";
import type { ContestPreflightReport, PreflightSeverity } from "@/lib/icpc-preflight";
import type { InfraSubTab, StudioFlowReport, StudioTab } from "@/lib/icpc-studio-flow";

type SsePingState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "ok"; firstEventMs: number; totalMs: number }
  | { status: "fail"; error: string };

type HealthCheckState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "ok" | "degraded" | "down"; summary: string };

const SEVERITY_TONE: Record<PreflightSeverity, BadgeTone> = {
  ok: "success",
  warn: "warning",
  fail: "danger",
};

/**
 * Unified 1-click Contest Readiness Check modal (#779, #832):
 * Runs Studio Flow checks + live Pre-Flight API + SSE ping + fresh health check + Campus LAN probe
 * in one pass, highlighting only items needing attention by default with inline Fix buttons.
 */
export function ReadinessCheckModal({
  open,
  onClose,
  slug,
  flowReport,
  canGlobalManage,
  onJumpToSection,
  onRunPrewarm,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  flowReport: StudioFlowReport;
  canGlobalManage: boolean;
  onJumpToSection: (tab: StudioTab, anchorId?: string, infraSub?: InfraSubTab) => void;
  onRunPrewarm: () => Promise<void>;
}) {
  const [running, setRunning] = useState(false);
  const [preflight, setPreflight] = useState<ContestPreflightReport | null>(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [ssePing, setSsePing] = useState<SsePingState>({ status: "idle" });
  const [health, setHealth] = useState<HealthCheckState>({ status: "idle" });
  const [showPassed, setShowPassed] = useState(false);
  const [fixingId, setFixingId] = useState<string | null>(null);
  const lanProbe = useCampusLanProbe(
    preflight?.campusLanUrl ?? process.env.NEXT_PUBLIC_CAMPUS_LAN_URL,
    { enabled: open },
  );

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const sseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      esRef.current?.close();
      if (sseTimerRef.current !== null) window.clearTimeout(sseTimerRef.current);
    };
  }, []);

  const runLiveSsePing = useCallback((): Promise<SsePingState> => {
    return new Promise((resolve) => {
      if (typeof window === "undefined" || typeof EventSource === "undefined") {
        resolve({ status: "fail", error: "EventSource unavailable in this browser." });
        return;
      }
      esRef.current?.close();
      if (sseTimerRef.current !== null) window.clearTimeout(sseTimerRef.current);
      const started = performance.now();
      let firstEventMs = 0;
      let events = 0;
      let settled = false;
      const es = new EventSource(`/api/icpc/${encodeURIComponent(slug)}/preflight?sse=1`);
      esRef.current = es;

      const finish = (result: SsePingState) => {
        if (settled) return;
        settled = true;
        if (sseTimerRef.current !== null) {
          window.clearTimeout(sseTimerRef.current);
          sseTimerRef.current = null;
        }
        es.close();
        if (esRef.current === es) esRef.current = null;
        resolve(result);
      };

      sseTimerRef.current = window.setTimeout(() => {
        finish({ status: "fail", error: "SSE ping timed out (proxy may be buffering EventStream)." });
      }, 6000);

      es.addEventListener("ping", () => {
        if (events === 0) firstEventMs = Math.round(performance.now() - started);
        events += 1;
      });
      es.addEventListener("done", () => {
        finish({ status: "ok", firstEventMs, totalMs: Math.round(performance.now() - started) });
      });
      es.onerror = () => {
        finish({ status: "fail", error: "SSE stream dropped before completing." });
      };
    });
  }, [slug]);

  const runAllChecks = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setRunning(true);
    setPreflightError(null);
    setSsePing({ status: "running" });
    setHealth({ status: "running" });

    try {
      const [preflightRes, sseRes, healthRes] = await Promise.allSettled([
        fetch(`/api/icpc/${encodeURIComponent(slug)}/preflight`, {
          cache: "no-store",
          signal: ac.signal,
        }).then(async (r) => {
          const json = (await r.json().catch(() => null)) as {
            ok?: boolean;
            report?: ContestPreflightReport;
            error?: string;
          } | null;
          if (!r.ok || !json?.ok || !json.report) {
            throw new Error(json?.error || `HTTP ${r.status}`);
          }
          return json.report;
        }),
        runLiveSsePing(),
        fetch("/api/health/icpc?fresh=1", { cache: "no-store", signal: ac.signal }).then(async (r) => {
          const json = (await r.json().catch(() => null)) as {
            status?: "ok" | "degraded" | "down";
            checks?: { db?: { ok: boolean }; storage?: { ok: boolean } };
          } | null;
          if (!json?.checks) return { status: "down" as const, summary: `HTTP ${r.status}` };
          return {
            status: json.status ?? (r.ok ? ("ok" as const) : ("down" as const)),
            summary: `DB ${json.checks.db?.ok ? "OK" : "DOWN"} · Disk ${json.checks.storage?.ok ? "OK" : "RO"}`,
          };
        }),
      ]);

      if (!mountedRef.current || ac.signal.aborted) return;

      if (preflightRes.status === "fulfilled") {
        setPreflight(preflightRes.value);
      } else {
        setPreflight(null);
        setPreflightError(
          preflightRes.reason instanceof Error ? preflightRes.reason.message : "Pre-flight request failed.",
        );
      }

      if (sseRes.status === "fulfilled") {
        setSsePing(sseRes.value);
      } else {
        setSsePing({ status: "fail", error: "SSE ping failed." });
      }

      if (healthRes.status === "fulfilled") {
        setHealth(healthRes.value);
      } else {
        setHealth({ status: "down", summary: "Could not reach /api/health/icpc" });
      }
    } finally {
      if (mountedRef.current && !ac.signal.aborted) {
        setRunning(false);
      }
    }
  }, [slug, runLiveSsePing]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      esRef.current?.close();
      const resetTimer = setTimeout(() => setFixingId(null), 0);
      return () => clearTimeout(resetTimer);
    }
    const t = setTimeout(() => {
      void runAllChecks();
    }, 0);
    return () => clearTimeout(t);
  }, [open, runAllChecks]);

  type UnifiedItem = {
    id: string;
    severity: PreflightSeverity;
    label: string;
    detail: string;
    fixLabel?: string;
    onFix?: () => void;
  };

  const items: UnifiedItem[] = [];

  const addFlowStepItem = (step: StudioFlowReport["launchBlockers"][number], severity: "fail" | "warn") => {
    const target = step.primaryAction;
    let fixLabel: string | undefined;
    let onFix: (() => void) | undefined;
    if (target.kind === "tab") {
      fixLabel = target.label || (severity === "fail" ? "Fix" : "Review");
      onFix = () => {
        onClose();
        onJumpToSection(target.tab, target.anchorId);
      };
    } else if (target.kind === "link") {
      fixLabel = target.label || "Open";
      onFix = () => {
        onClose();
        if (target.external) {
          window.open(target.href, "_blank", "noopener,noreferrer");
        } else {
          window.location.assign(target.href);
        }
      };
    }
    items.push({
      id: `flow-${severity}-${step.id}`,
      severity,
      label: step.title,
      detail: step.detail,
      fixLabel,
      onFix,
    });
  };

  for (const b of flowReport.launchBlockers) {
    addFlowStepItem(b, "fail");
  }
  for (const w of flowReport.launchWarnings) {
    addFlowStepItem(w, "warn");
  }

  if (ssePing.status === "fail") {
    items.push({
      id: "sse-ping",
      severity: "fail",
      label: "Live SSE Stream",
      detail: ssePing.error,
    });
  } else if (ssePing.status === "ok") {
    items.push({
      id: "sse-ping",
      severity: "ok",
      label: "Live SSE Stream",
      detail: `Unbuffered (${ssePing.firstEventMs}ms first ping, ${ssePing.totalMs}ms total)`,
    });
  }

  if (health.status === "down" || health.status === "degraded") {
    items.push({
      id: "health-ping",
      severity: health.status === "down" ? "fail" : "warn",
      label: "Core Server Health",
      detail: health.summary,
      fixLabel: "Open Infra",
      onFix: () => {
        onClose();
        onJumpToSection("infra", "studio-native-engine", "engine");
      },
    });
  } else if (health.status === "ok") {
    items.push({
      id: "health-ping",
      severity: "ok",
      label: "Core Server Health",
      detail: health.summary,
    });
  }

  if (preflightError) {
    items.push({
      id: "preflight-err",
      severity: "fail",
      label: "Server Pre-Flight Diagnostics",
      detail: preflightError,
    });
  }

  if (preflight) {
    for (const chk of preflight.checks) {
      const itemId = `pf-${chk.id}`;
      let fixLabel: string | undefined;
      let onFix: (() => void) | undefined;
      if (chk.status !== "ok") {
        if (chk.id === "pdfs" || chk.id === "cas" || chk.id === "workers") {
          fixLabel = fixingId === itemId ? "Pre-warming…" : "Pre-Warm Now";
          onFix = () => {
            if (fixingId !== null || running) return;
            setFixingId(itemId);
            void (async () => {
              try {
                await onRunPrewarm();
              } catch {
                // Caller notifies user; ensure state cleans up cleanly
              } finally {
                if (mountedRef.current) {
                  setFixingId(null);
                  void runAllChecks();
                }
              }
            })();
          };
        } else if (
          canGlobalManage &&
          (chk.id === "ulimit" || chk.id === "somaxconn" || chk.id === "db-pool")
        ) {
          fixLabel = "Open Safeguards";
          onFix = () => {
            onClose();
            onJumpToSection("infra", "studio-safeguards", "safeguards");
          };
        }
      }
      items.push({
        id: itemId,
        severity: chk.status,
        label: chk.label,
        detail: `${chk.value}${chk.status !== "ok" && chk.detail ? ` — ${chk.detail}` : ""}`,
        fixLabel,
        onFix,
      });
    }
  }

  const attentionItems = items.filter((i) => i.severity !== "ok");
  const passedItems = items.filter((i) => i.severity === "ok");
  const failCount = attentionItems.filter((i) => i.severity === "fail").length;
  const warnCount = attentionItems.filter((i) => i.severity === "warn").length;

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (fixingId === null) onClose();
      }}
      disableClose={fixingId !== null}
      title="Unified Contest Readiness Check"
      icon="🩺"
      size="lg"
      description="Runs Pre-Flight server checks, live SSE ping, worker/CAS health, and setup blockers in one pass."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={running || fixingId !== null}
            onClick={() => void runAllChecks()}
          >
            {running ? "Checking…" : "↻ Re-run Check"}
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={fixingId !== null} onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <DependencyHealthStrip
          readiness={preflight?.readiness ?? null}
          lanProbe={lanProbe}
        />

        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border-[1.5px] border-line-soft bg-panel px-3.5 py-2.5 font-mono text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            {running ? (
              <Badge tone="info">CHECKING…</Badge>
            ) : failCount > 0 ? (
              <Badge tone="danger">{failCount} Action Needed</Badge>
            ) : warnCount > 0 ? (
              <Badge tone="warning">{warnCount} Warning{warnCount === 1 ? "" : "s"}</Badge>
            ) : (
              <Badge tone="success">All Ready ✓</Badge>
            )}
            <span className="text-ink/80">
              {running
                ? "Pinging live SSE stream, database, workers, and pre-flight checks…"
                : attentionItems.length === 0
                  ? `${passedItems.length} check${passedItems.length === 1 ? "" : "s"} passed — ready to go live.`
                  : `${attentionItems.length} item${attentionItems.length === 1 ? "" : "s"} need attention · ${passedItems.length} passed.`}
            </span>
          </div>
          {passedItems.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showPassed}
              onClick={() => setShowPassed((v) => !v)}
            >
              {showPassed ? "Hide passed" : `Show ${passedItems.length} passed`}
            </Button>
          )}
        </div>

        {attentionItems.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-mono text-xs font-bold uppercase text-ink/75">Needs Attention</h3>
            <ul className="space-y-2">
              {attentionItems.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border-[1.5px] border-line-soft bg-surface px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={SEVERITY_TONE[item.severity]}>
                        {item.severity === "fail" ? "FIX" : "WARN"}
                      </Badge>
                      <span className="font-mono text-xs font-bold text-title">{item.label}</span>
                    </div>
                    <p className="text-xs text-ink/75">{item.detail}</p>
                  </div>
                  {item.onFix && item.fixLabel && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={running || fixingId !== null}
                      onClick={item.onFix}
                    >
                      {item.fixLabel}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {showPassed && passedItems.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-mono text-xs font-bold uppercase text-ink/75">Passed Checks</h3>
            <ul className="divide-y divide-line-soft rounded-[2px] border border-line-soft bg-panel/60">
              {passedItems.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Badge tone="success">OK</Badge>
                    <span className="font-semibold text-title">{item.label}</span>
                  </div>
                  <span className="text-[11px] text-ink/70">{item.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}
