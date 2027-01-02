"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  ButtonLink,
  buttonClasses,
  Card,
  Inset,
  PageHeader,
} from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import {
  confirmIcpcContestDayMode,
  confirmIcpcProtectionMode,
  confirmIcpcScalingPreset,
} from "@/lib/state-confirm";
import {
  applyIcpcScalingPresetAction,
  prewarmContestAllAction,
  setContestDayModeAction,
  toggleContestProtectionModeAction,
} from "@/app/icpc/actions";
import {
  buildLoadTestCommands,
  checkIcpcLabOriginCompatibility,
  evaluatePlaybookBenchmarks,
  ICPC_LAB_RELEASES_URL,
  LOADTEST_PRESETS,
  LOADTEST_TEAM_USERNAME_PREFIX,
  normalizeLoadTestPayload,
  type LoadTestPresetId,
  type LoadTestTelemetrySnapshot,
  type PlaybookStatus,
} from "@/lib/icpc-loadtest-core";
import type { TopologySnapshot } from "@/lib/icpc-topology-rules";
import {
  cleanupLoadTestDataAction,
  mintLoadTestBridgeTokenAction,
  provisionLoadTestTeamsAction,
} from "./actions";

const TopologyCanvasPanel = dynamic(
  () => import("../TopologyCanvasPanel").then((m) => m.TopologyCanvasPanel),
  {
    ssr: false,
    loading: () => (
      <Card padding="md" className="animate-pulse motion-reduce:animate-none">
        <p className="font-mono text-xs text-ink/65">Loading Live Topology &amp; Load Canvas…</p>
      </Card>
    ),
  },
);

type Props = {
  contest: {
    id: string;
    slug: string;
    title: string;
    status: string;
    judgeBackend: string;
  };
  origin: string;
  reportUrl: string;
  initialRunToken: string;
  initialSyntheticTeams: number;
  initialTotalTeams: number;
  problemCount: number;
  canGlobalManage: boolean;
  initialContestDayMode: boolean;
  initialProtectionMode: boolean;
  initialScalingPreset: "standard" | "large" | "custom";
  initialTelemetry: LoadTestTelemetrySnapshot | null;
};

const ACTIVE_TELEMETRY_POLL_MS = 2_500;
const IDLE_TELEMETRY_POLL_MS = 8_000;
const MAX_ERROR_BACKOFF_MS = 30_000;

function statusToBadgeTone(
  status: PlaybookStatus,
): "success" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "pass":
      return "success";
    case "warn":
      return "warning";
    case "fail":
      return "danger";
    default:
      return "neutral";
  }
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function LoadTestStudioClient({
  contest,
  origin,
  reportUrl: initialReportUrl,
  initialRunToken,
  initialSyntheticTeams,
  initialTotalTeams,
  problemCount,
  canGlobalManage,
  initialContestDayMode,
  initialProtectionMode,
  initialScalingPreset,
  initialTelemetry,
}: Props) {
  const encodedSlug = encodeURIComponent(contest.slug);
  const labCompat = useMemo(() => checkIcpcLabOriginCompatibility(origin), [origin]);

  const [selectedPresetId, setSelectedPresetId] = useState<LoadTestPresetId>("kickoff_300");
  const [runnerMode, setRunnerMode] = useState<"icpc-lab" | "worker-cli">(
    labCompat.compatible ? "icpc-lab" : "worker-cli",
  );
  const [cliOutputMode, setCliOutputMode] = useState<"live" | "json">("live");
  const [revealCliSecrets, setRevealCliSecrets] = useState(false);

  const [syntheticTeams, setSyntheticTeams] = useState(initialSyntheticTeams);
  const [totalTeams, setTotalTeams] = useState(initialTotalTeams);
  const [provisionedPassword, setProvisionedPassword] = useState<string | null>(null);
  const [runToken, setRunToken] = useState(initialRunToken);
  const [reportUrl, setReportUrl] = useState(initialReportUrl);

  const [contestDayMode, setContestDayMode] = useState(initialContestDayMode);
  const [protectionMode, setProtectionMode] = useState(initialProtectionMode);
  const [scalingPreset, setScalingPreset] = useState<"standard" | "large" | "custom">(
    initialScalingPreset,
  );

  const [liveTelemetry, setLiveTelemetry] = useState<LoadTestTelemetrySnapshot | null>(
    initialTelemetry,
  );
  const [importedTelemetry, setImportedTelemetry] = useState<LoadTestTelemetrySnapshot | null>(
    null,
  );
  const [topologySnapshot, setTopologySnapshot] = useState<TopologySnapshot | null>(null);
  const [pollWarning, setPollWarning] = useState<string | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isTelemetryRunningRef = useRef(Boolean(initialTelemetry?.running));
  const consecutiveErrorsRef = useRef(0);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Adaptive telemetry polling: 2.5s while a load test is running, 8s while idle,
  // exponential backoff on errors, and completely paused when tab is hidden.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeAbort: AbortController | null = null;

    const clearPending = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeAbort) {
        activeAbort.abort();
        activeAbort = null;
      }
    };

    const scheduleNext = (failed: boolean) => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      let delayMs = isTelemetryRunningRef.current
        ? ACTIVE_TELEMETRY_POLL_MS
        : IDLE_TELEMETRY_POLL_MS;
      if (failed) {
        delayMs = Math.min(
          MAX_ERROR_BACKOFF_MS,
          ACTIVE_TELEMETRY_POLL_MS * Math.pow(2, Math.min(consecutiveErrorsRef.current, 4)),
        );
      }
      timer = setTimeout(pollOnce, delayMs);
    };

    const pollOnce = () => {
      if (cancelled) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      clearPending();
      const ctrl = new AbortController();
      activeAbort = ctrl;
      let failed = false;
      void fetch(`/api/icpc/${encodedSlug}/loadtest/telemetry`, {
        cache: "no-store",
        signal: ctrl.signal,
      })
        .then(async (res) => {
          if (ctrl.signal.aborted || cancelled) return;
          if (!res.ok) {
            failed = true;
            consecutiveErrorsRef.current += 1;
            if (consecutiveErrorsRef.current >= 3) {
              setPollWarning(`Live telemetry bridge unreachable (HTTP ${res.status}). Retrying…`);
            }
            return;
          }
          const body = (await res.json()) as {
            ok?: boolean;
            latest?: LoadTestTelemetrySnapshot | null;
          };
          if (body.ok && !cancelled) {
            consecutiveErrorsRef.current = 0;
            setPollWarning(null);
            const next = body.latest ?? null;
            isTelemetryRunningRef.current = Boolean(next?.running);
            setLiveTelemetry(next);
          }
        })
        .catch(() => {
          if (ctrl.signal.aborted || cancelled) return;
          failed = true;
          consecutiveErrorsRef.current += 1;
          if (consecutiveErrorsRef.current >= 3) {
            setPollWarning("Live telemetry bridge connection lost. Retrying automatically…");
          }
        })
        .finally(() => {
          if (cancelled || ctrl.signal.aborted) return;
          scheduleNext(failed);
        });
    };

    const initTimer = setTimeout(pollOnce, 400);
    const onVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") clearPending();
      else pollOnce();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      clearPending();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [encodedSlug]);

  const selectedPreset = useMemo(
    () => LOADTEST_PRESETS.find((p) => p.id === selectedPresetId) ?? LOADTEST_PRESETS[2],
    [selectedPresetId],
  );

  // Keep Protection Mode synchronized with TopologyCanvasPanel & remote icpc-lab toggles.
  const effectiveProtectionMode = topologySnapshot?.protectionMode ?? protectionMode;

  // Prefer live stream when running, else imported report if user loaded one, else last live snapshot.
  const activeTelemetry = useMemo(() => {
    if (liveTelemetry?.running) return liveTelemetry;
    if (importedTelemetry) return importedTelemetry;
    return liveTelemetry;
  }, [liveTelemetry, importedTelemetry]);

  const playbookGrade = useMemo(
    () => evaluatePlaybookBenchmarks(activeTelemetry, topologySnapshot),
    [activeTelemetry, topologySnapshot],
  );

  const realCommands = useMemo(
    () =>
      buildLoadTestCommands({
        origin,
        slug: contest.slug,
        preset: selectedPreset,
        usernamePrefix: LOADTEST_TEAM_USERNAME_PREFIX,
        password: provisionedPassword,
        reportUrl: cliOutputMode === "live" ? reportUrl : null,
        runToken: cliOutputMode === "live" ? runToken : null,
        maskSecrets: false,
      }),
    [origin, contest.slug, selectedPreset, provisionedPassword, cliOutputMode, reportUrl, runToken],
  );

  const previewCommands = useMemo(
    () =>
      revealCliSecrets
        ? realCommands
        : buildLoadTestCommands({
            origin,
            slug: contest.slug,
            preset: selectedPreset,
            usernamePrefix: LOADTEST_TEAM_USERNAME_PREFIX,
            password: provisionedPassword,
            reportUrl: cliOutputMode === "live" ? reportUrl : null,
            runToken: cliOutputMode === "live" ? runToken : null,
            maskSecrets: true,
          }),
    [
      revealCliSecrets,
      realCommands,
      origin,
      contest.slug,
      selectedPreset,
      provisionedPassword,
      cliOutputMode,
      reportUrl,
      runToken,
    ],
  );

  const handleCopy = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setNotice({
        tone: "err",
        text: "Clipboard unavailable — reveal secrets if needed and copy manually.",
      });
    }
  }, []);

  const handleProvisionTeams = useCallback(
    async (count: number) => {
      setBusyKey(`provision:${count}`);
      setNotice(null);
      try {
        const res = await provisionLoadTestTeamsAction(contest.slug, count);
        if (!res.ok) {
          setNotice({ tone: "err", text: res.error });
          return;
        }
        setSyntheticTeams(res.total);
        setTotalTeams((prev) => prev + res.created);
        setProvisionedPassword(res.password);
        setNotice({ tone: "ok", text: res.message });
      } catch {
        setNotice({ tone: "err", text: "Failed to provision synthetic teams." });
      } finally {
        setBusyKey(null);
      }
    },
    [contest.slug],
  );

  const handleConfirmCleanup = useCallback(async () => {
    setBusyKey("cleanup");
    setNotice(null);
    try {
      const res = await cleanupLoadTestDataAction(contest.slug);
      if (!res.ok) {
        setNotice({ tone: "err", text: res.error });
        return;
      }
      setSyntheticTeams(0);
      setTotalTeams((prev) => Math.max(0, prev - res.deletedTeams));
      setProvisionedPassword(null);
      isTelemetryRunningRef.current = false;
      setLiveTelemetry(null);
      setImportedTelemetry(null);
      setCleanupDialogOpen(false);
      setNotice({ tone: "ok", text: res.message });
    } catch {
      setNotice({ tone: "err", text: "Failed to clean up synthetic load-test data." });
    } finally {
      setBusyKey(null);
    }
  }, [contest.slug]);

  const handleRefreshBridgeToken = useCallback(async () => {
    setBusyKey("token");
    setNotice(null);
    try {
      const res = await mintLoadTestBridgeTokenAction(contest.slug);
      if (!res.ok) {
        setNotice({ tone: "err", text: res.error });
        return;
      }
      setRunToken(res.runToken);
      setReportUrl(res.reportUrl);
      setNotice({ tone: "ok", text: "Refreshed 2-hour telemetry bridge token." });
    } catch {
      setNotice({ tone: "err", text: "Could not refresh telemetry bridge token." });
    } finally {
      setBusyKey(null);
    }
  }, [contest.slug]);

  const [pendingStateConfirm, setPendingStateConfirm] = useState<PendingConfirm | null>(null);

  const executeToggleDayMode = useCallback(async (next: boolean) => {
    if (busyKey !== null) return;
    setBusyKey("dayMode");
    setNotice(null);
    try {
      const res = await setContestDayModeAction(contest.slug, {
        enabled: next,
        applyLargePreset: next,
      });
      if (!res.ok) {
        setNotice({ tone: "err", text: res.error ?? "Could not toggle Contest Day Mode." });
        return;
      }
      setContestDayMode(next);
      if (typeof res.contestProtectionMode === "boolean") {
        setProtectionMode(res.contestProtectionMode);
      }
      if (next) setScalingPreset("large");
      setNotice({ tone: "ok", text: res.message ?? "Updated Contest Day Mode." });
    } catch {
      setNotice({ tone: "err", text: "Network error while toggling Contest Day Mode." });
    } finally {
      setBusyKey(null);
    }
  }, [busyKey, contest.slug]);

  const handleToggleDayMode = useCallback(() => {
    if (busyKey !== null) return;
    const next = !contestDayMode;
    const copy = confirmIcpcContestDayMode(next);
    setPendingStateConfirm({
      ...copy,
      onConfirm: () => void executeToggleDayMode(next),
    });
  }, [busyKey, contestDayMode, executeToggleDayMode]);

  const executeApplyScaling = useCallback(
    async (preset: "standard" | "large") => {
      if (busyKey !== null) return;
      setBusyKey(`scaling:${preset}`);
      setNotice(null);
      try {
        const res = await applyIcpcScalingPresetAction(contest.slug, preset);
        if (!res.ok) {
          setNotice({ tone: "err", text: res.error ?? "Could not apply scaling preset." });
          return;
        }
        setScalingPreset(preset);
        setNotice({ tone: "ok", text: res.message ?? `Applied ${preset} scaling preset.` });
      } catch {
        setNotice({ tone: "err", text: "Network error while applying scaling preset." });
      } finally {
        setBusyKey(null);
      }
    },
    [busyKey, contest.slug],
  );

  const handleApplyScaling = useCallback(
    (preset: "standard" | "large") => {
      if (busyKey !== null) return;
      const copy = confirmIcpcScalingPreset(preset);
      setPendingStateConfirm({
        ...copy,
        onConfirm: () => void executeApplyScaling(preset),
      });
    },
    [busyKey, executeApplyScaling],
  );

  const executeToggleProtection = useCallback(async (next: boolean) => {
    if (busyKey !== null) return;
    setBusyKey("protection");
    setNotice(null);
    try {
      const res = await toggleContestProtectionModeAction(contest.slug, next);
      if (!res.ok) {
        setNotice({ tone: "err", text: res.error ?? "Could not update Protection Mode." });
        return;
      }
      setProtectionMode(next);
      setTopologySnapshot((prev) => (prev ? { ...prev, protectionMode: next } : prev));
      setNotice({ tone: "ok", text: res.message ?? "Updated Protection Mode." });
    } catch {
      setNotice({ tone: "err", text: "Network error while updating Protection Mode." });
    } finally {
      setBusyKey(null);
    }
  }, [busyKey, contest.slug]);

  const handleToggleProtection = useCallback(() => {
    if (busyKey !== null) return;
    const next = !effectiveProtectionMode;
    const copy = confirmIcpcProtectionMode(next);
    setPendingStateConfirm({
      ...copy,
      onConfirm: () => void executeToggleProtection(next),
    });
  }, [busyKey, effectiveProtectionMode, executeToggleProtection]);

  const handlePrewarm = useCallback(async () => {
    setBusyKey("prewarm");
    setNotice(null);
    try {
      const res = await prewarmContestAllAction(contest.slug);
      if (!res.ok) {
        setNotice({ tone: "err", text: res.error ?? "Could not pre-warm contest." });
        return;
      }
      setNotice({ tone: "ok", text: res.message ?? "Contest pre-warmed." });
    } catch {
      setNotice({ tone: "err", text: "Network error while pre-warming contest." });
    } finally {
      setBusyKey(null);
    }
  }, [contest.slug]);

  const parseAndImportJson = useCallback((rawText: string, source: "dialog" | "file") => {
    const reportImportFailure = (msg: string) => {
      if (source === "dialog") {
        setImportError(msg);
      } else {
        setNotice({ tone: "err", text: msg });
      }
    };

    setImportError(null);
    try {
      const parsed = JSON.parse(rawText) as unknown;
      const normalized = normalizeLoadTestPayload(parsed, { fallbackSource: "imported" });
      if (!normalized) {
        reportImportFailure(
          "Unrecognized report format. Use JSON from `pxl-worker loadtest --json` or `icpc-lab` /api/report.json.",
        );
        return;
      }
      setImportedTelemetry({ ...normalized, source: "imported", running: false, final: true });
      setImportDialogOpen(false);
      setImportText("");
      setNotice({
        tone: "ok",
        text: `Imported load-test report (${normalized.teams} teams, ${normalized.totalRequests.toLocaleString()} requests).`,
      });
    } catch {
      reportImportFailure("Invalid JSON — please check the uploaded file or pasted text.");
    }
  }, []);

  const handleFileUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setNotice({ tone: "err", text: "Report JSON file must be under 2 MB." });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          parseAndImportJson(reader.result, "file");
        }
      };
      reader.onerror = () => {
        setNotice({ tone: "err", text: "Could not read the selected JSON file." });
      };
      reader.readAsText(file);
    },
    [parseAndImportJson],
  );

  // Manifest export defaults to synthetic loadtest-team* scope so real teams are never touched.
  const canExportManifest = problemCount > 0 && syntheticTeams > 0;
  const manifestDownloadHref = `/api/icpc/${encodedSlug}/loadtest/manifest`;
  const endpointRows = useMemo(
    () => Object.entries(activeTelemetry?.endpoints ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    [activeTelemetry],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staging Load-Test Studio"
        subtitle="Real end-to-end stress testing for Arena, Postgres, SSE, and judging workers — no fake math, no repo clone required."
        badge={
          activeTelemetry?.running ? (
            <Badge tone="live">LIVE LOAD STREAM</Badge>
          ) : importedTelemetry ? (
            <Badge tone="info">IMPORTED REPORT</Badge>
          ) : (
            <Badge tone="warning">STAGING ONLY</Badge>
          )
        }
        breadcrumbs={[
          { label: "ICPC", href: "/icpc" },
          { label: contest.title, href: `/icpc/${encodedSlug}/admin` },
          { label: "Load-Test Studio" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setImportDialogOpen(true)}
            >
              Import JSON Report
            </Button>
            <ButtonLink href={`/icpc/${encodedSlug}/admin`} variant="secondary" size="sm">
              ← Contest Studio
            </ButtonLink>
          </div>
        }
      />

      {notice && (
        <div
          role={notice.tone === "err" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-[2px] border-2 px-3.5 py-2 font-mono text-xs ${
            notice.tone === "err"
              ? "border-signal bg-signal/10 text-signal"
              : "border-emerald-600/60 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
          }`}
        >
          <span>{notice.text}</span>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
          >
            ✕
          </Button>
        </div>
      )}

      {pollWarning && (
        <div
          role="status"
          className="rounded-[2px] border border-amber-600/60 bg-amber-500/10 px-3 py-2 font-mono text-xs text-amber-950 dark:text-amber-200"
        >
          {pollWarning}
        </div>
      )}

      {/* 1. Playbook Benchmark Scorecard */}
      <Card padding="md" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              300-Team Playbook Scorecard
            </h2>
            <Badge tone={statusToBadgeTone(playbookGrade.overall)}>
              {playbookGrade.overall === "pass"
                ? `ALL ${playbookGrade.totalCount} PASS`
                : playbookGrade.overall === "pending"
                  ? "WAITING FOR LOAD"
                  : `${playbookGrade.passedCount}/${playbookGrade.totalCount} PASS`}
            </Badge>
            {activeTelemetry && (
              <span className="font-mono text-[11px] text-ink/70">
                Source: <strong>{activeTelemetry.source}</strong> · {activeTelemetry.teams} teams ·{" "}
                {activeTelemetry.totalRequests.toLocaleString()} reqs
              </span>
            )}
          </div>
          {importedTelemetry && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setImportedTelemetry(null)}
            >
              Clear Imported Report
            </Button>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          {playbookGrade.checks.map((check) => (
            <Inset key={check.id} className="space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-mono text-[11px] font-bold text-title">{check.label}</span>
                <Badge tone={statusToBadgeTone(check.status)}>
                  {check.status === "pass"
                    ? "PASS"
                    : check.status === "warn"
                      ? "WARN"
                      : check.status === "fail"
                        ? "FAIL"
                        : "IDLE"}
                </Badge>
              </div>
              <div className="font-mono text-xs font-bold text-ink">{check.actual}</div>
              <div className="font-mono text-[10px] text-ink/65">Target: {check.target}</div>
              <p className="text-[11px] leading-snug text-ink/75" title={check.detail}>
                {check.detail}
              </p>
            </Inset>
          ))}
        </div>
      </Card>

      {/* 2. Unified Live Topology + Load Generator Canvas */}
      <TopologyCanvasPanel
        slug={contest.slug}
        origin={origin}
        canManageGlobal={canGlobalManage}
        defaultExpanded
        showLoadGenerator
        hideLoadTestLink
        loadTelemetry={activeTelemetry}
        onSnapshotChange={setTopologySnapshot}
        onNotify={(res) =>
          setNotice({
            tone: res.ok ? "ok" : "err",
            text: res.ok ? (res.message ?? "Updated.") : (res.error ?? "Action failed."),
          })
        }
      />

      {/* 3. Live Arena Mode & Pre-Warm Controls (flip mid-test & watch canvas react!) */}
      <Card padding="md" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              Live Arena Tuning Switches
            </h2>
            <p className="text-xs text-ink/75">
              Toggle real staging Arena protections mid-run and observe CPU, SSE, and IDE 503 shedding on the canvas above.
            </p>
          </div>
          {!canGlobalManage && (
            <Badge tone="warning">Requires global icpc.manage for site-wide switches</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={contestDayMode ? "selected" : "secondary"}
            size="sm"
            aria-pressed={contestDayMode}
            disabled={!canGlobalManage || busyKey !== null}
            onClick={handleToggleDayMode}
          >
            {busyKey === "dayMode"
              ? "Updating…"
              : contestDayMode
                ? "✓ Contest Day Mode: ON"
                : "Contest Day Mode: OFF"}
          </Button>

          <Button
            variant={scalingPreset === "standard" ? "selected" : "secondary"}
            size="sm"
            aria-pressed={scalingPreset === "standard"}
            disabled={!canGlobalManage || busyKey !== null}
            onClick={() => handleApplyScaling("standard")}
          >
            {busyKey === "scaling:standard" ? "Applying…" : "Standard Preset (≤100)"}
          </Button>

          <Button
            variant={scalingPreset === "large" ? "selected" : "secondary"}
            size="sm"
            aria-pressed={scalingPreset === "large"}
            disabled={!canGlobalManage || busyKey !== null}
            onClick={() => handleApplyScaling("large")}
          >
            {busyKey === "scaling:large" ? "Applying…" : "Large Preset (300 Teams)"}
          </Button>

          <Button
            variant={effectiveProtectionMode ? "selected" : "secondary"}
            size="sm"
            aria-pressed={effectiveProtectionMode}
            disabled={!canGlobalManage || busyKey !== null}
            onClick={handleToggleProtection}
          >
            {busyKey === "protection"
              ? "Updating…"
              : effectiveProtectionMode
                ? "✓ Protection Mode: ON"
                : "Protection Mode: OFF"}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            disabled={busyKey !== null}
            onClick={handlePrewarm}
          >
            {busyKey === "prewarm" ? "Pre-warming…" : "⚡ Pre-Warm PDFs & CAS"}
          </Button>
        </div>
      </Card>

      {/* 4. Guided 2-Column Setup: Step 1 (Teams) + Step 2 (Preset & External Runner — No Repo) */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Step 1: Provision Synthetic Teams */}
        <Card padding="md" className="min-w-0 space-y-4 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-acm-dark dark:text-acm">
                Step 1 · Prepare Contest
              </p>
              <h2 className="mt-0.5 font-mono text-sm font-bold text-title">
                Synthetic Staging Teams
              </h2>
            </div>
            <Badge tone={syntheticTeams >= selectedPreset.teams ? "success" : "neutral"}>
              {syntheticTeams} synthetic
            </Badge>
          </div>

          <p className="text-xs leading-relaxed text-ink/80">
            Creates isolated <code className="font-mono">{LOADTEST_TEAM_USERNAME_PREFIX}001..N</code>{" "}
            guest teams so you can stress-test without touching real teams. Clean them up in one click when done.
          </p>

          <div className="grid grid-cols-3 gap-2">
            <Inset>
              <div className="font-mono text-[10px] uppercase text-ink/60">Problems</div>
              <div className="font-mono text-sm font-bold text-title">{problemCount}</div>
            </Inset>
            <Inset>
              <div className="font-mono text-[10px] uppercase text-ink/60">Synthetic</div>
              <div className="font-mono text-sm font-bold text-title">{syntheticTeams}</div>
            </Inset>
            <Inset>
              <div className="font-mono text-[10px] uppercase text-ink/60">All Teams</div>
              <div className="font-mono text-sm font-bold text-title">{totalTeams}</div>
            </Inset>
          </div>

          {problemCount === 0 && (
            <div className="rounded-[2px] border border-amber-600/60 bg-amber-500/10 px-3 py-2 font-mono text-xs text-amber-950 dark:text-amber-200">
              Add at least one problem in Contest Studio before exporting a manifest or submitting load.
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => handleProvisionTeams(selectedPreset.teams)}
              >
                {busyKey === `provision:${selectedPreset.teams}`
                  ? "Provisioning…"
                  : `Provision ${selectedPreset.teams} Teams (Preset)`}
              </Button>
              {[30, 100, 300]
                .filter((n) => n !== selectedPreset.teams)
                .map((n) => (
                  <Button
                    key={n}
                    variant="secondary"
                    size="sm"
                    disabled={busyKey !== null}
                    onClick={() => handleProvisionTeams(n)}
                  >
                    {busyKey === `provision:${n}` ? "…" : `Provision ${n}`}
                  </Button>
                ))}
            </div>

            {provisionedPassword && (
              <Inset className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-xs">
                  <span className="text-ink/65">Shared staging passcode: </span>
                  <strong className="text-title">
                    {revealCliSecrets ? provisionedPassword : "••••-••••"}
                  </strong>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setRevealCliSecrets((v) => !v)}
                  >
                    {revealCliSecrets ? "Hide" : "Reveal"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleCopy("pwd", provisionedPassword)}
                  >
                    {copiedKey === "pwd" ? "Copied ✓" : "Copy"}
                  </Button>
                </div>
              </Inset>
            )}
          </div>

          <div className="border-t border-line-soft pt-3">
            <Button
              variant="danger-outline"
              size="sm"
              disabled={busyKey !== null || (syntheticTeams === 0 && !liveTelemetry)}
              onClick={() => setCleanupDialogOpen(true)}
            >
              Cleanup Synthetic Teams &amp; Telemetry
            </Button>
          </div>
        </Card>

        {/* Step 2: Preset Picker & Zero-Repo External Runner */}
        <Card padding="md" className="min-w-0 space-y-4 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-widest text-acm-dark dark:text-acm">
                Step 2 · Run Real Traffic Externally (No Repo Required)
              </p>
              <h2 className="mt-0.5 font-mono text-sm font-bold text-title">
                Choose Preset &amp; Launch Runner
              </h2>
            </div>
            <Badge tone="info">
              {selectedPreset.teams} teams · {selectedPreset.submitsPerMin} subs/m
            </Badge>
          </div>

          {/* Preset selector pills */}
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {LOADTEST_PRESETS.map((preset) => {
              const active = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedPresetId(preset.id)}
                  className={`cursor-pointer rounded-[2px] border-2 px-3 py-2 text-left transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber pointer-coarse:min-h-11 ${
                    active
                      ? "border-acm bg-sky/75 text-title shadow-[var(--shadow-pixel-sm)]"
                      : "border-line-soft bg-surface text-ink hover:border-control"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-xs font-bold">{preset.label}</span>
                    <span className="font-mono text-[10px] opacity-75">{preset.badge}</span>
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-ink/75">
                    {preset.teams} teams · {preset.submitsPerMin}/m · {preset.durationSec}s
                  </div>
                </button>
              );
            })}
          </div>

          <p className="text-xs text-ink/80">{selectedPreset.summary}</p>

          {/* Runner mode switcher */}
          <div
            role="group"
            aria-label="Load-test runner mode"
            className="flex flex-wrap gap-2 border-b border-line-soft pb-3"
          >
            <Button
              variant={runnerMode === "icpc-lab" ? "selected" : "secondary"}
              size="sm"
              aria-pressed={runnerMode === "icpc-lab"}
              onClick={() => setRunnerMode("icpc-lab")}
            >
              Standalone icpc-lab UI (No Repo)
            </Button>
            <Button
              variant={runnerMode === "worker-cli" ? "selected" : "secondary"}
              size="sm"
              aria-pressed={runnerMode === "worker-cli"}
              onClick={() => setRunnerMode("worker-cli")}
            >
              pxl-worker loadtest CLI
            </Button>
          </div>

          {runnerMode === "icpc-lab" ? (
            <div className="space-y-3">
              {!labCompat.compatible && (
                <div className="rounded-[2px] border border-amber-600/60 bg-amber-500/10 px-3 py-2 font-mono text-xs text-amber-950 dark:text-amber-200">
                  {labCompat.reason}
                </div>
              )}
              <ol className="list-decimal space-y-1.5 pl-4 text-xs text-ink/85">
                <li>
                  Download the standalone{" "}
                  <a
                    href={ICPC_LAB_RELEASES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono font-semibold text-acm-dark underline dark:text-acm"
                  >
                    icpc-lab binary (Linux / macOS / Windows) ↗
                  </a>{" "}
                  — single executable, no Git or Node required.
                </li>
                <li>
                  Click <strong>Download .lab-manifest.json</strong> below (pre-wired with signed
                  synthetic team tokens, live canvas bridge, and remote Arena switches).
                </li>
                <li>
                  Launch <code className="font-mono">icpc-lab</code> with the manifest or drop the
                  file right into the <code className="font-mono">icpc-lab</code> browser UI.
                </li>
              </ol>

              <div className="flex flex-wrap items-center gap-2">
                {canExportManifest ? (
                  <a
                    href={manifestDownloadHref}
                    download
                    className={buttonClasses({ variant: "primary", size: "sm" })}
                  >
                    ⬇ Download .lab-manifest.json
                  </a>
                ) : (
                  <Button variant="primary" size="sm" disabled>
                    ⬇ Download .lab-manifest.json
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleCopy("lab-cmd", realCommands.icpcLabCommand)}
                >
                  {copiedKey === "lab-cmd" ? "Copied ✓" : "Copy Launch Command"}
                </Button>
              </div>

              {!canExportManifest && (
                <p className="font-mono text-[11px] text-ink/70">
                  Requires at least 1 contest problem and 1 synthetic team provisioned in Step 1.
                </p>
              )}

              <Inset>
                <pre className="overflow-x-auto font-mono text-xs text-ink">
                  <code>{previewCommands.icpcLabCommand}</code>
                </pre>
              </Inset>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="CLI output mode">
                  <Button
                    variant={cliOutputMode === "live" ? "selected" : "secondary"}
                    size="sm"
                    aria-pressed={cliOutputMode === "live"}
                    onClick={() => setCliOutputMode("live")}
                  >
                    Live Canvas Bridge
                  </Button>
                  <Button
                    variant={cliOutputMode === "json" ? "selected" : "secondary"}
                    size="sm"
                    aria-pressed={cliOutputMode === "json"}
                    onClick={() => setCliOutputMode("json")}
                  >
                    Save JSON File
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={revealCliSecrets}
                    onClick={() => setRevealCliSecrets((v) => !v)}
                  >
                    {revealCliSecrets ? "Mask Secrets" : "Reveal Secrets"}
                  </Button>
                  {cliOutputMode === "live" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busyKey === "token"}
                      onClick={handleRefreshBridgeToken}
                    >
                      {busyKey === "token" ? "Refreshing…" : "Refresh 2h Token"}
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      handleCopy(
                        "cli-cmd",
                        cliOutputMode === "live"
                          ? realCommands.workerCliCommand
                          : realCommands.workerCliJsonCommand,
                      )
                    }
                  >
                    {copiedKey === "cli-cmd" ? "Copied ✓" : "Copy CLI Command"}
                  </Button>
                </div>
              </div>

              <Inset>
                <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-ink">
                  <code>
                    {cliOutputMode === "live"
                      ? previewCommands.workerCliCommand
                      : previewCommands.workerCliJsonCommand}
                  </code>
                </pre>
              </Inset>
              <p className="font-mono text-[11px] text-ink/65">
                Secrets are masked in the preview for safe screen-sharing; clicking{" "}
                <strong>Copy CLI Command</strong> copies the full runnable command with{" "}
                <code className="font-mono">PXL_LOADTEST_PASSWORD</code> and{" "}
                <code className="font-mono">PXL_LOADTEST_RUN_TOKEN</code>.
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* 5. Per-Endpoint Latency & Cache Breakdown */}
      <Card padding="md" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-title">
              Endpoint Latency &amp; ETag 304 Breakdown
            </h2>
            <p className="text-xs text-ink/70">
              Updates live while an external runner streams telemetry, or immediately when you import a saved JSON report.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileUpload}
              className="hidden"
            />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              Upload JSON File
            </Button>
          </div>
        </div>

        {endpointRows.length === 0 ? (
          <Inset>
            <p className="font-mono text-xs text-ink/70">
              No endpoint samples received yet. Start <strong>icpc-lab</strong> or{" "}
              <strong>pxl-worker loadtest</strong> above, or upload a saved JSON report to inspect
              per-endpoint p50/p95/p99 latency and 304 cache hits.
            </p>
          </Inset>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b-2 border-line-soft text-left text-[10px] uppercase text-ink/65">
                  <th className="px-2.5 py-2">Endpoint</th>
                  <th className="px-2.5 py-2 text-right">Count</th>
                  <th className="px-2.5 py-2 text-right">2xx</th>
                  <th className="px-2.5 py-2 text-right">304 Cache</th>
                  <th className="px-2.5 py-2 text-right">Errors</th>
                  <th className="px-2.5 py-2 text-right">p50</th>
                  <th className="px-2.5 py-2 text-right">p95</th>
                  <th className="px-2.5 py-2 text-right">p99</th>
                </tr>
              </thead>
              <tbody>
                {endpointRows.map(([name, ep]) => (
                  <tr key={name} className="border-b border-line-soft/60">
                    <td className="px-2.5 py-2 font-bold text-title">{name}</td>
                    <td className="px-2.5 py-2 text-right">{ep.count.toLocaleString()}</td>
                    <td className="px-2.5 py-2 text-right">{ep.ok2xx.toLocaleString()}</td>
                    <td className="px-2.5 py-2 text-right">{ep.notMod304.toLocaleString()}</td>
                    <td
                      className={`px-2.5 py-2 text-right font-bold ${
                        ep.errors > 0 ? "text-signal" : "text-ink/75"
                      }`}
                    >
                      {ep.errors}
                    </td>
                    <td className="px-2.5 py-2 text-right">{formatMs(ep.p50Ms)}</td>
                    <td className="px-2.5 py-2 text-right font-semibold">{formatMs(ep.p95Ms)}</td>
                    <td className="px-2.5 py-2 text-right">{formatMs(ep.p99Ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Cleanup Confirmation Dialog */}
      <Dialog
        open={cleanupDialogOpen}
        onClose={() => setCleanupDialogOpen(false)}
        title="Cleanup Synthetic Load-Test Data?"
        description="Removes all synthetic loadtest-team* accounts, their submissions and judge jobs, and clears in-memory telemetry. Real contest teams are untouched."
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={busyKey === "cleanup"}
              onClick={() => setCleanupDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={busyKey === "cleanup"}
              onClick={handleConfirmCleanup}
            >
              {busyKey === "cleanup" ? "Cleaning up…" : "Delete Synthetic Data"}
            </Button>
          </div>
        }
      >
        <p className="text-xs leading-relaxed text-ink/85">
          Currently provisioned: <strong className="font-mono">{syntheticTeams}</strong> synthetic
          teams matching <code className="font-mono">{LOADTEST_TEAM_USERNAME_PREFIX}*</code>.
        </p>
      </Dialog>

      {/* Offline JSON Import Dialog */}
      <Dialog
        open={importDialogOpen}
        onClose={() => {
          setImportDialogOpen(false);
          setImportError(null);
        }}
        title="Import Load-Test JSON Report"
        description="Paste JSON output from `pxl-worker loadtest --json` or `icpc-lab` /api/report.json to grade against the 300-team playbook."
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setImportDialogOpen(false);
                setImportError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!importText.trim()}
              onClick={() => parseAndImportJson(importText, "dialog")}
            >
              Grade &amp; Render Report
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {importError && (
            <div role="alert" className="rounded-[2px] border border-signal bg-signal/10 px-3 py-2 font-mono text-xs text-signal">
              {importError}
            </div>
          )}
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={10}
            aria-label="Load-test JSON report"
            placeholder='{"baseUrl": "http://127.0.0.1:3000", "teams": 300, "cacheHitRatioPct": 94.2, ...}'
            className="w-full rounded-[2px] border-2 border-line-soft bg-surface p-2.5 font-mono text-xs text-ink focus:border-acm focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber"
          />
        </div>
      </Dialog>
      <PendingConfirmModal
        pending={pendingStateConfirm}
        onClear={() => setPendingStateConfirm(null)}
        confirmDisabled={busyKey !== null}
      />
    </div>
  );
}
