"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { manageIcpcWorkerAction, toggleContestProtectionModeAction } from "@/app/icpc/actions";
import { PendingConfirmModal, type PendingConfirm } from "@/components/ConfirmButton";
import type { LoadTestTelemetrySnapshot } from "@/lib/icpc-loadtest-core";
import { confirmIcpcProtectionMode, confirmIcpcWorkerAction } from "@/lib/state-confirm";
import {
  classifyLatencyTone,
  classifyLoadTone,
  type TopologyLens,
  type TopologyPeerNode,
  type TopologySnapshot,
  type TopologySuggestion,
  type TopologyTone,
  type TopologyWorkerNode,
} from "@/lib/icpc-topology-rules";
import { buildWorkerJoinCommands } from "@/lib/icpc-worker-policy";
import { resolveTopologyPollIntervalMs } from "@/lib/icpc-smart-poll";
import { useSmartPoll } from "./_hooks/useSmartPoll";

type InspectorSelection =
  | { kind: "node"; id: string }
  | { kind: "link"; id: string };

type CanvasNode = {
  id: string;
  zone: "loadgen" | "traffic" | "core" | "lan" | "workers";
  icon: "loadgen" | "traffic" | "arena" | "db" | "queue" | "cas" | "lan" | "worker";
  pool?: TopologyWorkerNode["pool"];
  title: string;
  subtitle: string;
  metricLabel: string;
  barPct: number;
  tone: TopologyTone;
  x: number;
  y: number;
  w: number;
  h: number;
  worker?: TopologyWorkerNode;
  peer?: TopologyPeerNode;
};

type CanvasEdge = {
  id: string;
  from: string;
  to: string;
  label: string;
  tone: TopologyTone;
  active: boolean;
  severed?: boolean;
  speedSec: number;
  weight: number;
};

type SiteBox = {
  site: string;
  x: number;
  y: number;
  w: number;
  h: number;
  count: number;
};

const NODE_W = 192;
const NODE_H = 74;

const TONE_BADGE: Record<TopologyTone, string> = {
  ok: "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  warn: "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200",
  danger: "border-rose-600/60 bg-rose-500/15 text-rose-800 dark:text-rose-300",
};

const TONE_STROKE: Record<TopologyTone, string> = {
  ok: "var(--topo-ok, #15803d)",
  warn: "var(--topo-warn, #b45309)",
  danger: "var(--topo-danger, #b91c1c)",
};

const TONE_TINT: Record<TopologyTone, string> = {
  ok: "rgba(22, 163, 74, 0.10)",
  warn: "rgba(217, 119, 6, 0.11)",
  danger: "rgba(220, 38, 38, 0.12)",
};

function formatMs(ms: number): string {
  if (ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatDrainSec(sec: number | null, pendingTotal: number): string {
  if (pendingTotal <= 0) return "Queue clear";
  if (sec === null) return `${pendingTotal} queued · Stalled`;
  return `${pendingTotal} queued · ~${sec}s drain`;
}

function formatAgeSec(sec: number | null): string {
  if (sec === null) return "Never";
  if (sec < 5) return "Just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

function NodeIcon({
  icon,
  pool,
  color,
}: {
  icon: CanvasNode["icon"];
  pool?: TopologyWorkerNode["pool"];
  color: string;
}) {
  switch (icon) {
    case "loadgen":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10.2 2.2 4.5 10h4.3l-.9 5.8 5.6-7.8H9.2z" />
        </g>
      );
    case "traffic":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="9" cy="9" r="3" />
          <path d="M4.5 14a7 7 0 0 1 9 0" />
          <path d="M2 5.5a10 10 0 0 1 14 0" />
        </g>
      );
    case "arena":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.5" y="3" width="13" height="5" rx="1" />
          <rect x="2.5" y="10" width="13" height="5" rx="1" />
          <circle cx="5.5" cy="5.5" r="0.8" fill={color} />
          <circle cx="5.5" cy="12.5" r="0.8" fill={color} />
        </g>
      );
    case "db":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="9" cy="4.5" rx="6" ry="2.2" />
          <path d="M3 4.5v9c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-9" />
          <path d="M3 9c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2" />
        </g>
      );
    case "queue":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.5" y="3" width="13" height="3" rx="0.8" />
          <rect x="2.5" y="7.5" width="10" height="3" rx="0.8" />
          <rect x="2.5" y="12" width="7" height="3" rx="0.8" />
        </g>
      );
    case "cas":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 2.5 15 6v6l-6 3.5L3 12V6z" />
          <path d="M3 6l6 3.5L15 6" />
          <path d="M9 9.5v6" />
        </g>
      );
    case "lan":
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.5" y="3" width="5.5" height="5" rx="1" />
          <rect x="10" y="10" width="5.5" height="5" rx="1" />
          <path d="M8 5.5h3.5a1.5 1.5 0 0 1 1.5 1.5V10" />
          <path d="M10 12.5H6.5A1.5 1.5 0 0 1 5 11V8" />
        </g>
      );
    case "worker":
    default:
      return (
        <g stroke={color} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="12" height="9" rx="1.2" />
          <path d="M1.5 15h15" />
          {pool === "reference" ? (
            <path d="M9 5.3 10 7.2l2 .3-1.4 1.3.3 2L9 9.8 7.1 10.8l.3-2L6 7.5l2-.3z" fill={color} strokeWidth="0.9" />
          ) : (
            <path d="M6.5 7.5h5" />
          )}
        </g>
      );
  }
}

function Sparkline({
  values,
  color,
  maxHint = 100,
  height = 36,
  width = 160,
  label,
}: {
  values: readonly number[];
  color: string;
  maxHint?: number;
  height?: number;
  width?: number;
  label: string;
}) {
  if (values.length < 2) {
    return (
      <div className="flex h-9 items-center justify-center border border-dashed border-line/35 bg-surface px-2 font-mono text-[10px] text-ink/55">
        Collecting…
      </div>
    );
  }
  const pad = 3;
  const maxVal = Math.max(maxHint, ...values, 1);
  const pts = values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (width - pad * 2);
      const y = height - pad - Math.min(1, Math.max(0, v) / maxVal) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      className="h-9 w-full overflow-visible"
      preserveAspectRatio="none"
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        points={pts}
      />
    </svg>
  );
}

function buildGraph(
  snapshot: TopologySnapshot,
  lens: TopologyLens,
  loadTelemetry: LoadTestTelemetrySnapshot | null = null,
  showLoadGenerator = false,
): {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  siteBoxes: SiteBox[];
  worldW: number;
  worldH: number;
  shiftX: number;
  hiddenPeerCount: number;
  hiddenWorkerCount: number;
} {
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  const siteBoxes: SiteBox[] = [];

  const arenaPressure = Math.max(snapshot.arena.cpuPct, snapshot.arena.ramPct);
  const ssePct = Math.min(100, Math.round((snapshot.traffic.sseTotal / 400) * 100));
  const queuePct = Math.min(100, Math.round((snapshot.queue.pendingTotal / 25) * 100));

  // Zone 1: Traffic & Spectators (x: 36)
  const trafficMetric =
    lens === "latency"
      ? { label: formatMs(snapshot.queue.verdictP50Ms), pct: Math.min(100, Math.round(snapshot.queue.verdictP50Ms / 40)), tone: classifyLatencyTone(snapshot.queue.verdictP50Ms) }
      : lens === "bandwidth"
        ? { label: `${snapshot.traffic.sseTotal} SSE`, pct: ssePct, tone: classifyLoadTone(ssePct) }
        : { label: `${snapshot.traffic.subsPerMin}/m`, pct: Math.min(100, Math.round((snapshot.traffic.subsPerMin / Math.max(20, snapshot.capacity.safeSubsPerMin || 100)) * 100)), tone: classifyLoadTone(ssePct) };

  nodes.push({
    id: "traffic",
    zone: "traffic",
    icon: "traffic",
    title: "Traffic & SSE",
    subtitle: `${snapshot.traffic.sseTotal} live · ${snapshot.traffic.subsPerMin} subs/m`,
    metricLabel: trafficMetric.label,
    barPct: trafficMetric.pct,
    tone: trafficMetric.tone,
    x: 36,
    y: 120,
    w: NODE_W,
    h: NODE_H,
  });

  // Zone 2: Cloud Core + DB + Queue (x: 298 — extra left room for arena->queue detour)
  const arenaMetric =
    lens === "latency"
      ? {
          label: `${snapshot.arena.eventLoopLagMs}ms`,
          pct: Math.min(100, Math.round(snapshot.arena.eventLoopLagMs * 2)),
          tone: snapshot.arena.eventLoopLagMs >= 50 ? ("danger" as const) : snapshot.arena.eventLoopLagMs >= 15 ? ("warn" as const) : ("ok" as const),
        }
      : lens === "bandwidth"
        ? {
            label: snapshot.arena.scoreboardCacheWarm ? "Warm" : "Cold",
            pct: snapshot.arena.scoreboardCacheHitPct,
            tone: classifyLoadTone(snapshot.arena.scoreboardCacheHitPct, { inverted: true }),
          }
        : {
            label: `${arenaPressure}%`,
            pct: arenaPressure,
            tone: classifyLoadTone(arenaPressure),
          };

  nodes.push({
    id: "arena",
    zone: "core",
    icon: "arena",
    title: snapshot.arena.runtimeProfile === "lan-contest" ? "LAN Arena" : "Cloud Arena",
    subtitle: `CPU ${snapshot.arena.cpuPct}% · RAM ${snapshot.arena.ramPct}%`,
    metricLabel: arenaMetric.label,
    barPct: arenaMetric.pct,
    tone: arenaMetric.tone,
    x: 298,
    y: 54,
    w: NODE_W,
    h: NODE_H,
  });

  const dbMetric =
    lens === "latency"
      ? {
          label: `${snapshot.database.pingMs}ms`,
          pct: Math.min(100, Math.round(snapshot.database.pingMs * 1.5)),
          tone: !snapshot.database.ok ? ("danger" as const) : snapshot.database.pingMs >= 60 ? ("danger" as const) : snapshot.database.pingMs >= 20 ? ("warn" as const) : ("ok" as const),
        }
      : {
          label: snapshot.database.ok ? `${snapshot.database.poolPct}%` : "DOWN",
          pct: snapshot.database.poolPct,
          tone: classifyLoadTone(snapshot.database.poolPct, { offline: !snapshot.database.ok }),
        };

  nodes.push({
    id: "db",
    zone: "core",
    icon: "db",
    title: "Postgres DB",
    subtitle: `${snapshot.database.active}/${snapshot.database.max} active · ${snapshot.database.pingMs}ms`,
    metricLabel: dbMetric.label,
    barPct: dbMetric.pct,
    tone: dbMetric.tone,
    x: 298,
    y: 168,
    w: NODE_W,
    h: NODE_H,
  });

  const queueMetric =
    lens === "latency"
      ? {
          label: snapshot.queue.oldestQueuedAgeSec != null ? `${snapshot.queue.oldestQueuedAgeSec}s` : "0s",
          pct: Math.min(100, (snapshot.queue.oldestQueuedAgeSec ?? 0) * 5),
          tone: (snapshot.queue.oldestQueuedAgeSec ?? 0) >= 15 ? ("danger" as const) : (snapshot.queue.oldestQueuedAgeSec ?? 0) >= 5 ? ("warn" as const) : ("ok" as const),
        }
      : {
          label: `${snapshot.queue.pendingTotal}q · ${snapshot.queue.running}r`,
          pct: queuePct,
          tone: classifyLoadTone(queuePct),
        };

  nodes.push({
    id: "queue",
    zone: "core",
    icon: "queue",
    title: "Job Queue",
    subtitle: `P0:${snapshot.queue.p0} P1:${snapshot.queue.p1} P2:${snapshot.queue.p2} P3:${snapshot.queue.p3}`,
    metricLabel: queueMetric.label,
    barPct: queueMetric.pct,
    tone: queueMetric.tone,
    x: 298,
    y: 282,
    w: NODE_W,
    h: NODE_H,
  });

  // Zone 3: LAN Failover & CAS Cache (x: 554)
  // Sort unhealthy/lagging peers first so suggestions targeting peer:<id> always land on a visible node.
  const peerPriority = (h: TopologyPeerNode["health"]) =>
    h === "offline" ? 0 : h === "lagging" ? 1 : h === "revoked" ? 2 : 3;
  const sortedPeers = [...snapshot.cluster.peers].sort(
    (a, b) => peerPriority(a.health) - peerPriority(b.health) || b.eventLag - a.eventLag,
  );
  const visiblePeers = sortedPeers.slice(0, 3);
  const hiddenPeerCount = Math.max(0, sortedPeers.length - visiblePeers.length);
  const casY = Math.max(282, 54 + Math.max(1, visiblePeers.length) * 86);
  const casPct = snapshot.fleet.avgCasHitPct ?? 100;
  const casTone =
    snapshot.fleet.avgCasHitPct === null
      ? "ok"
      : classifyLoadTone(casPct, { inverted: true });

  nodes.push({
    id: "cas",
    zone: "lan",
    icon: "cas",
    title: "CAS & P2P",
    subtitle:
      snapshot.fleet.p2pWorkerCount > 0
        ? `${snapshot.fleet.p2pWorkerCount} LAN P2P peers`
        : "Cloud CAS direct",
    metricLabel: snapshot.fleet.avgCasHitPct !== null ? `${snapshot.fleet.avgCasHitPct}%` : "Ready",
    barPct: casPct,
    tone: casTone,
    x: 554,
    y: casY,
    w: NODE_W,
    h: NODE_H,
  });

  if (visiblePeers.length === 0) {
    nodes.push({
      id: "lan-zone",
      zone: "lan",
      icon: "lan",
      title: "LAN Mirror",
      subtitle: "Cloud-only (no peer)",
      metricLabel: "None",
      barPct: 0,
      tone: "warn",
      x: 554,
      y: 54,
      w: NODE_W,
      h: NODE_H,
    });
  } else {
    visiblePeers.forEach((peer, idx) => {
      const peerLagPct = Math.min(100, peer.eventLag * 4);
      const tone: TopologyTone =
        peer.health === "online" ? "ok" : peer.health === "lagging" ? "warn" : "danger";
      nodes.push({
        id: `peer:${peer.nodeId}`,
        zone: "lan",
        icon: "lan",
        title: peer.name.slice(0, 14),
        subtitle:
          peer.health === "online"
            ? `Synced · seq ${peer.lastSeq}`
            : peer.health === "lagging"
              ? `Lagging ${peer.eventLag} events`
              : peer.health.toUpperCase(),
        metricLabel: peer.health === "online" ? "SYNC" : peer.health === "lagging" ? `+${peer.eventLag}` : "OFF",
        barPct: peer.health === "online" ? 10 : Math.max(60, peerLagPct),
        tone,
        x: 554,
        y: 54 + idx * 86,
        w: NODE_W,
        h: NODE_H,
        peer,
      });
    });
  }

  // Zone 4: Worker Fleet grouped by --peer-site (x: 816)
  const nonRevokedWorkers = snapshot.fleet.workers.filter((w) => w.status !== "revoked");
  const visibleWorkers = nonRevokedWorkers.slice(0, 8);
  const hiddenWorkerCount = Math.max(0, nonRevokedWorkers.length - visibleWorkers.length);
  const grouped = new Map<string, TopologyWorkerNode[]>();
  for (const w of visibleWorkers) {
    const key = w.peerSite ? w.peerSite : "__direct__";
    const list = grouped.get(key) ?? [];
    list.push(w);
    grouped.set(key, list);
  }

  let curY = 54;
  if (visibleWorkers.length === 0) {
    nodes.push({
      id: "workers-group",
      zone: "workers",
      icon: "worker",
      pool: "official",
      title: "No Workers",
      subtitle:
        snapshot.judgeBackend === "domjudge"
          ? "Using DOMjudge backend"
          : "Connect a pxl-worker",
      metricLabel: snapshot.judgeBackend === "domjudge" ? "DJ" : "0%",
      barPct: 0,
      tone: snapshot.judgeBackend === "domjudge" ? "ok" : "danger",
      x: 816,
      y: 120,
      w: NODE_W,
      h: NODE_H,
    });
    curY = 230;
  } else {
    for (const [siteKey, list] of grouped.entries()) {
      const boxStartY = curY;
      if (siteKey !== "__direct__") {
        curY += 22;
      }
      for (const w of list) {
        const shortStatus =
          w.status === "quarantined" ? "QUAR" : w.status === "draining" ? "DRAIN" : "OFF";
        const wMetric =
          lens === "latency"
            ? {
                label: w.avgJudgeMs ? formatMs(w.avgJudgeMs) : "Idle",
                pct: w.avgJudgeMs ? Math.min(100, Math.round(w.avgJudgeMs / 40)) : 0,
                tone: w.effectiveOnline ? classifyLatencyTone(w.avgJudgeMs) : ("danger" as const),
              }
            : lens === "bandwidth"
              ? {
                  label: w.casHitPct !== null ? `${w.casHitPct}%` : "—",
                  pct: w.casHitPct ?? 0,
                  tone: w.effectiveOnline
                    ? classifyLoadTone(w.casHitPct, { inverted: true })
                    : ("danger" as const),
                }
              : {
                  label: w.effectiveOnline ? `${w.utilizationPct}%` : shortStatus,
                  pct: w.effectiveOnline ? w.utilizationPct : 100,
                  tone: classifyLoadTone(w.utilizationPct, { offline: !w.effectiveOnline }),
                };

        nodes.push({
          id: `worker:${w.id}`,
          zone: "workers",
          icon: "worker",
          pool: w.pool,
          title: w.name.slice(0, 14),
          subtitle: `${w.pool.toUpperCase()} · ${w.activeSlots}/${w.slots} slots`,
          metricLabel: wMetric.label,
          barPct: wMetric.pct,
          tone: wMetric.tone,
          x: 816,
          y: curY,
          w: NODE_W,
          h: NODE_H,
          worker: w,
        });
        curY += NODE_H + 14;
      }
      if (siteKey !== "__direct__") {
        siteBoxes.push({
          site: siteKey,
          x: 802,
          y: boxStartY,
          w: NODE_W + 28,
          h: curY - boxStartY + 2,
          count: list.length,
        });
        curY += 16;
      }
    }
  }

  // Edges
  const activeTraffic = snapshot.traffic.subsPerMin > 0 || snapshot.traffic.sseTotal > 0;
  edges.push({
    id: "link:traffic-arena",
    from: "traffic",
    to: "arena",
    label: `${snapshot.traffic.subsPerMin}/m · ${snapshot.traffic.sseTotal} SSE`,
    tone: classifyLoadTone(Math.max(ssePct, arenaPressure)),
    active: activeTraffic,
    speedSec: snapshot.traffic.subsPerMin >= 60 ? 0.9 : 1.8,
    weight: snapshot.traffic.subsPerMin >= 60 ? 2.6 : 1.8,
  });

  edges.push({
    id: "link:arena-db",
    from: "arena",
    to: "db",
    label:
      snapshot.database.ok && snapshot.database.engine === "pglite"
        ? "Degraded: PGlite 1-conn"
        : snapshot.database.ok
          ? `Pool ${snapshot.database.poolPct}%`
          : "DB DOWN",
    tone:
      snapshot.database.ok && snapshot.database.engine === "pglite"
        ? "warn"
        : classifyLoadTone(snapshot.database.poolPct, { offline: !snapshot.database.ok }),
    active: snapshot.database.ok,
    severed: !snapshot.database.ok,
    speedSec: snapshot.database.poolPct >= 60 ? 1.0 : 2.0,
    weight: 2,
  });

  edges.push({
    id: "link:arena-queue",
    from: "arena",
    to: "queue",
    label: `${snapshot.queue.pendingTotal} queued`,
    tone: classifyLoadTone(queuePct),
    active: snapshot.queue.pendingTotal > 0 || snapshot.queue.running > 0,
    speedSec: snapshot.queue.running > 0 ? 1.0 : 2.2,
    weight: snapshot.queue.running > 0 ? 2.4 : 1.6,
  });

  if (visiblePeers.length === 0) {
    edges.push({
      id: "link:arena-lan",
      from: "arena",
      to: "lan-zone",
      label: "No LAN peer",
      tone: "warn",
      active: false,
      severed: true,
      speedSec: 2.5,
      weight: 1.6,
    });
  } else {
    for (const peer of visiblePeers) {
      const severed = peer.health === "offline" || peer.health === "revoked";
      edges.push({
        id: `link:peer:${peer.nodeId}`,
        from: "arena",
        to: `peer:${peer.nodeId}`,
        label: severed ? "Blocked: Firewall/VLAN" : peer.eventLag > 0 ? `Lag ${peer.eventLag}` : "Synced",
        tone: severed ? "danger" : peer.eventLag > 0 ? "warn" : "ok",
        active: !severed,
        severed,
        speedSec: peer.eventLag > 0 ? 1.1 : 2.2,
        weight: 2,
      });
    }
  }

  edges.push({
    id: "link:queue-cas",
    from: "queue",
    to: "cas",
    label: snapshot.fleet.avgCasHitPct !== null ? `${snapshot.fleet.avgCasHitPct}% CAS` : "CAS",
    tone: casTone,
    active: snapshot.queue.running > 0 || snapshot.fleet.onlineCount > 0,
    speedSec: 1.8,
    weight: 1.8,
  });

  if (visibleWorkers.length === 0) {
    edges.push({
      id: "link:queue-workers-empty",
      from: "cas",
      to: "workers-group",
      label: snapshot.judgeBackend === "domjudge" ? "DOMjudge" : "No workers",
      tone: snapshot.judgeBackend === "domjudge" ? "ok" : "danger",
      active: false,
      severed: snapshot.judgeBackend !== "domjudge",
      speedSec: 2,
      weight: 1.8,
    });
  } else {
    for (const w of visibleWorkers) {
      const severed = !w.effectiveOnline;
      edges.push({
        id: `link:worker:${w.id}`,
        from: "cas",
        to: `worker:${w.id}`,
        label: severed ? w.status : `${w.activeSlots}/${w.slots}`,
        tone: classifyLoadTone(w.utilizationPct, { offline: severed }),
        active: w.effectiveOnline && w.activeSlots > 0,
        severed,
        speedSec: w.activeSlots > 0 ? 1.0 : 2.4,
        weight: w.activeSlots > 0 ? 2.4 : 1.5,
      });
    }
  }

  const shiftX = showLoadGenerator ? 256 : 0;
  if (shiftX > 0) {
    for (const n of nodes) n.x += shiftX;
    for (const b of siteBoxes) b.x += shiftX;

    const hasLive = Boolean(loadTelemetry && loadTelemetry.totalRequests > 0);
    const loadTone: TopologyTone = !loadTelemetry
      ? "ok"
      : loadTelemetry.errorRatePct > 1 || loadTelemetry.sseDrops > 3
        ? "danger"
        : loadTelemetry.totalErrors > 0 || (hasLive && loadTelemetry.cacheHitRatioPct < 90)
          ? "warn"
          : "ok";
    const worstPollP95 = loadTelemetry
      ? Math.max(loadTelemetry.stateP95Ms, loadTelemetry.scoreboardP95Ms)
      : 0;
    const loadMetric = !loadTelemetry
      ? { label: "Standby", pct: 0 }
      : lens === "latency"
        ? {
            label: worstPollP95 > 0 ? formatMs(worstPollP95) : formatMs(loadTelemetry.submitP95Ms),
            pct: Math.min(100, Math.round(worstPollP95 / 3)),
          }
        : lens === "bandwidth"
          ? {
              label: `${loadTelemetry.cacheHitRatioPct.toFixed(0)}% 304`,
              pct: Math.min(100, Math.round(loadTelemetry.cacheHitRatioPct)),
            }
          : {
              label: loadTelemetry.running
                ? `${Math.round(loadTelemetry.subsPerMinActual || loadTelemetry.subsPerMinTarget)}/m`
                : loadTelemetry.source === "imported"
                  ? "IMPORT"
                  : "DONE",
              pct: Math.min(
                100,
                Math.round(
                  (Math.max(loadTelemetry.teams, loadTelemetry.sseConnected) / 350) * 100,
                ),
              ),
            };

    const sourceLabel =
      loadTelemetry?.source === "icpc-lab"
        ? "icpc-lab"
        : loadTelemetry?.source === "pxl-worker"
          ? "pxl-worker"
          : loadTelemetry?.source === "imported"
            ? "Imported JSON"
            : "External Runner";

    nodes.unshift({
      id: "loadgen",
      zone: "loadgen",
      icon: "loadgen",
      title: "Load Generator",
      subtitle: loadTelemetry
        ? `${sourceLabel} · ${loadTelemetry.teams} teams`
        : "Standby · launch runner below",
      metricLabel: loadMetric.label,
      barPct: loadMetric.pct,
      tone: loadTone,
      x: 36,
      y: 120,
      w: NODE_W,
      h: NODE_H,
    });

    const edgeLabel = !loadTelemetry
      ? "Waiting"
      : loadTelemetry.totalErrors > 0
        ? `${loadTelemetry.totalErrors} err`
        : loadTelemetry.running
          ? `${loadTelemetry.sseConnected} SSE`
          : loadTelemetry.totalRequests >= 1000
            ? `${(loadTelemetry.totalRequests / 1000).toFixed(1)}k req`
            : `${loadTelemetry.totalRequests} req`;

    edges.unshift({
      id: "link:loadgen-traffic",
      from: "loadgen",
      to: "traffic",
      label: edgeLabel,
      tone: loadTone,
      active: Boolean(loadTelemetry?.running),
      speedSec: loadTelemetry && loadTelemetry.subsPerMinActual >= 60 ? 0.85 : 1.7,
      weight: loadTelemetry?.running ? 2.6 : 1.6,
    });
  }

  const worldH = Math.max(396, curY + 32, casY + NODE_H + 32);
  return {
    nodes,
    edges,
    siteBoxes,
    worldW: 1052 + shiftX,
    worldH,
    shiftX,
    hiddenPeerCount,
    hiddenWorkerCount,
  };
}

export function TopologyCanvasPanel({
  slug,
  origin,
  contestStatus = "running",
  canManageGlobal,
  defaultExpanded = false,
  loadTelemetry = null,
  showLoadGenerator = false,
  hideLoadTestLink = false,
  onSnapshotChange,
  onNotify,
  onJumpToWorkers,
}: {
  slug: string;
  origin: string;
  contestStatus?: string;
  canManageGlobal: boolean;
  defaultExpanded?: boolean;
  loadTelemetry?: LoadTestTelemetrySnapshot | null;
  showLoadGenerator?: boolean;
  hideLoadTestLink?: boolean;
  onSnapshotChange?: (snapshot: TopologySnapshot) => void;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
  onJumpToWorkers?: () => void;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [inViewport, setInViewport] = useState(true);
  const [snapshot, setSnapshot] = useState<TopologySnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lens, setLens] = useState<TopologyLens>("load");
  const [frozen, setFrozen] = useState(false);
  const [isActiveLoad, setIsActiveLoad] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [selection, setSelection] = useState<InspectorSelection | null>(null);
  const [hoveredTargetId, setHoveredTargetId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Canvas pan, zoom, and optional node drag offsets
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 8, y: 8 });
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const panDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);
  const nodeDragRef = useRef<{
    pointerId: number;
    nodeId: string;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
    moved: boolean;
  } | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSnapshotChangeRef = useRef(onSnapshotChange);
  useEffect(() => {
    onSnapshotChangeRef.current = onSnapshotChange;
  }, [onSnapshotChange]);

  const fetchTopology = useCallback(
    async (signal?: AbortSignal, etag: string | null = null) => {
      try {
        const headers: Record<string, string> = {};
        if (etag) headers["If-None-Match"] = etag;
        const res = await fetch(`/api/icpc/${encodeURIComponent(slug)}/topology`, {
          cache: "no-store",
          headers,
          signal,
        });
        if (signal?.aborted) return { ok: true, unchanged: true, etag };
        const nextEtag = res.headers.get("etag") ?? etag;
        if (res.status === 304) {
          setLoadError(null);
          return { ok: true, unchanged: true, etag: nextEtag };
        }
        if (res.status === 401 || res.status === 403) {
          setLoadError(`Telemetry unavailable (HTTP ${res.status})`);
          return { ok: false, stop: true, etag: nextEtag };
        }
        if (!res.ok) {
          setLoadError(`Telemetry unavailable (HTTP ${res.status})`);
          return { ok: false, etag: nextEtag };
        }
        const body = (await res.json()) as {
          ok?: boolean;
          snapshot?: TopologySnapshot;
          error?: string;
        };
        if (signal?.aborted) return { ok: true, unchanged: true, etag: nextEtag };
        if (!body.ok || !body.snapshot) {
          setLoadError(body.error ?? "Invalid topology response.");
          return { ok: false, etag: nextEtag };
        }
        setIsActiveLoad(
          body.snapshot.queue.pendingTotal > 0 ||
            body.snapshot.queue.running > 0 ||
            body.snapshot.traffic.subsPerMin > 0,
        );
        setSnapshot(body.snapshot);
        onSnapshotChangeRef.current?.(body.snapshot);
        setLoadError(null);
        return { ok: true, etag: nextEtag };
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || signal?.aborted) {
          return { ok: true, unchanged: true, etag };
        }
        setLoadError("Network error while fetching topology telemetry.");
        return { ok: false, etag };
      }
    },
    [slug],
  );

  // Pause live polling automatically whenever the canvas scrolls off-screen.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setInViewport(visible);
      },
      { rootMargin: "120px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pollIntervalMs = resolveTopologyPollIntervalMs(contestStatus, isActiveLoad);
  const handleTopologyPoll = useCallback(
    ({ signal, etag }: { signal: AbortSignal; etag: string | null }) =>
      fetchTopology(signal, etag),
    [fetchTopology],
  );

  // Poll ONLY when expanded, on-screen, not frozen, and browser tab is visible; uses ETag/304.
  const topologyPoll = useSmartPoll({
    resetKey: slug,
    enabled: expanded && inViewport,
    paused: frozen,
    intervalMs: pollIntervalMs,
    onPoll: handleTopologyPoll,
  });

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const hasSnapshot = snapshot !== null;

  // Native non-passive wheel listener for Ctrl/Cmd + wheel zoom without browser page zoom error.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((z) => Math.max(0.6, Math.min(1.8, Math.round((z + delta) * 100) / 100)));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [expanded, hasSnapshot]);

  // Escape closes Inspector or Insights drawer
  useEffect(() => {
    if (!selection && !insightsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (selection) setSelection(null);
        else if (insightsOpen) setInsightsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection, insightsOpen]);

  const graph = useMemo(() => {
    if (!snapshot) return null;
    return buildGraph(snapshot, lens, loadTelemetry, showLoadGenerator || loadTelemetry !== null);
  }, [snapshot, lens, loadTelemetry, showLoadGenerator]);

  const getSvgScale = useCallback(() => {
    const svg = svgRef.current;
    if (!svg || !graph) return 1;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return 1;
    return Math.min(rect.width / graph.worldW, rect.height / graph.worldH);
  }, [graph]);

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 8, y: 8 });
    setNodeOffsets({});
  }, []);

  const handleExportSnapshot = useCallback(() => {
    if (!snapshot) return;
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pxl-topology-${slug}-${snapshot.generatedAtIso.replace(/[:.]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [snapshot, slug]);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);

  const executeWorkerAction = (workerId: string, action: "drain" | "online" | "quarantine") => {
    if (busyAction) return;
    setBusyAction(`worker:${workerId}:${action}`);
    startTransition(async () => {
      try {
        const res = await manageIcpcWorkerAction(slug, workerId, action);
        onNotify?.(res);
        if (res.ok) {
          topologyPoll.refreshNow();
          router.refresh();
        }
      } catch {
        onNotify?.({ ok: false, error: "Network error — could not update worker status." });
      } finally {
        setBusyAction(null);
      }
    });
  };

  const handleWorkerAction = (workerId: string, action: "drain" | "online" | "quarantine") => {
    if (busyAction) return;
    const workerName = snapshot?.fleet.workers.find((w) => w.id === workerId)?.name ?? workerId;
    const copy = confirmIcpcWorkerAction(action, workerName);
    setPendingConfirm({
      ...copy,
      onConfirm: () => executeWorkerAction(workerId, action),
    });
  };

  const executeToggleProtection = (next: boolean) => {
    if (busyAction || !canManageGlobal) return;
    setBusyAction("protection");
    startTransition(async () => {
      try {
        const res = await toggleContestProtectionModeAction(slug, next);
        onNotify?.(res);
        if (res.ok) {
          topologyPoll.refreshNow();
          router.refresh();
        }
      } catch {
        onNotify?.({ ok: false, error: "Network error — could not toggle Contest Protection Mode." });
      } finally {
        setBusyAction(null);
      }
    });
  };

  const handleToggleProtection = () => {
    if (busyAction || !snapshot || !canManageGlobal) return;
    const next = !snapshot.protectionMode;
    const copy = confirmIcpcProtectionMode(next);
    setPendingConfirm({
      ...copy,
      onConfirm: () => executeToggleProtection(next),
    });
  };

  const handleCopyJoinTemplate = async (worker: TopologyWorkerNode) => {
    const cmds = buildWorkerJoinCommands({
      arenaUrl: origin,
      token: "<MINT_TOKEN_IN_WORKERS_PANEL>",
      pool: worker.pool,
      name: `${worker.name}-2`,
      slots: worker.slots,
    });
    try {
      await navigator.clipboard.writeText(cmds.linux);
      setCopiedId(worker.id);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(null), 2000);
      onNotify?.({ ok: true, message: "Copied join command template (replace token from Workers panel)." });
    } catch {
      onNotify?.({ ok: false, error: "Clipboard unavailable — copy from the Workers panel below." });
    }
  };

  const handleSuggestionAction = (tip: TopologySuggestion) => {
    if (tip.action === "open_join_worker") {
      onJumpToWorkers?.();
      return;
    }
    if (tip.action === "toggle_protection") {
      if (canManageGlobal) {
        handleToggleProtection();
      } else {
        setSelection({ kind: "node", id: "arena" });
      }
      return;
    }
    setSelection({ kind: "node", id: tip.targetNodeId });
  };

  const getNodePos = useCallback(
    (node: CanvasNode) => {
      const off = nodeOffsets[node.id];
      return {
        x: node.x + (off?.dx ?? 0),
        y: node.y + (off?.dy ?? 0),
      };
    },
    [nodeOffsets],
  );

  const selectedNode =
    selection?.kind === "node" && graph
      ? graph.nodes.find((n) => n.id === selection.id) ?? null
      : null;
  const selectedWorker = selectedNode?.worker ?? null;
  const canControlSelectedWorker = selectedWorker
    ? canManageGlobal || selectedWorker.scopedContestId !== null
    : false;
  const selectedLink =
    selection?.kind === "link" && graph
      ? graph.edges.find((e) => e.id === selection.id) ?? null
      : null;

  const subsTrend = snapshot?.trends.map((t) => t.subsPerMin) ?? [];
  const queueTrend = snapshot?.trends.map((t) => t.queueDepth) ?? [];
  const p95Trend = snapshot?.trends.map((t) => t.verdictP95Ms) ?? [];
  const dbCpuTrend = snapshot?.trends.map((t) => Math.max(t.dbPoolPct, t.arenaCpuPct)) ?? [];
  const workerTrend = snapshot?.trends.map((t) => t.workerUtilPct) ?? [];

  return (
    <section
      ref={sectionRef}
      aria-label="Interactive Topology and Load Canvas"
      className="border-2 border-line bg-panel shadow-[2px_2px_0_0_var(--color-shadow)]"
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-line/25 bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="font-pixel text-xs text-title">LIVE TOPOLOGY &amp; LOAD CANVAS</h2>
          {snapshot && (
            <span
              className={`border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${TONE_BADGE[snapshot.capacity.status]}`}
            >
              {frozen ? "FROZEN" : snapshot.capacity.status === "ok" ? "HEALTHY" : snapshot.capacity.status === "warn" ? "BUSY" : "BOTTLENECK"}
            </span>
          )}
          {snapshot?.protectionMode && (
            <span className="border border-amber-600/60 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-900 dark:text-amber-200">
              PROTECTION ON
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {snapshot?.isNonProd && !hideLoadTestLink && (
            <Link
              href={`/icpc/${encodeURIComponent(slug)}/admin/load-test`}
              className="border border-acm/50 bg-acm/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-acm-dark hover:border-acm hover:bg-acm/15 dark:text-acm"
              title="Open Staging Load-Test Studio (manifest export, 300-team presets & live telemetry bridge)"
            >
              Load-Test Studio →
            </Link>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="border border-line/50 bg-panel px-2.5 py-1 font-mono text-[11px] font-bold text-ink hover:bg-surface"
          >
            {expanded ? "Collapse" : "Expand"}
          </button>
        </div>
      </div>

      {!expanded ? (
        <div className="px-4 py-2.5 font-mono text-xs text-ink/65">
          Canvas collapsed — live polling paused (0 background DB load).
        </div>
      ) : (
        <div className="space-y-3 p-4">
          {loadError && (
            <div role="alert" className="border border-signal bg-signal/10 px-3 py-2 font-mono text-xs text-signal">
              {loadError}
            </div>
          )}

          {/* Top 4 Compact KPI Pills */}
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <div className="border border-line/35 bg-surface px-3 py-2">
              <div className="font-mono text-[10px] uppercase text-ink/60">Headroom &amp; Limit</div>
              <div className="mt-0.5 font-mono text-xs font-bold text-title">
                {snapshot
                  ? `${snapshot.capacity.headroomPct}% · ~${snapshot.capacity.safeSubsPerMin} subs/min`
                  : "Loading…"}
              </div>
              <div className="truncate font-mono text-[11px] text-ink/70">
                {snapshot ? `Limit: ${snapshot.capacity.limitingLabel}` : "Probing telemetry"}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border border-line/35 bg-surface px-3 py-2">
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase text-ink/60">Throughput</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-title">
                  {snapshot ? `${snapshot.traffic.subsPerMin} subs/min` : "—"}
                </div>
                <div className="font-mono text-[11px] text-ink/70">
                  {snapshot ? `${snapshot.traffic.sseTotal} SSE clients` : "—"}
                </div>
              </div>
              <div className="w-20 shrink-0">
                <Sparkline values={subsTrend} color="#2563eb" maxHint={20} height={30} width={80} label="Submissions per minute sparkline" />
              </div>
            </div>

            <div className="border border-line/35 bg-surface px-3 py-2">
              <div className="font-mono text-[10px] uppercase text-ink/60">Judging Speed</div>
              <div className="mt-0.5 font-mono text-xs font-bold text-title">
                {snapshot
                  ? `p50 ${formatMs(snapshot.queue.verdictP50Ms)} · p95 ${formatMs(snapshot.queue.verdictP95Ms)}`
                  : "—"}
              </div>
              <div className="font-mono text-[11px] text-ink/70">
                {snapshot
                  ? formatDrainSec(snapshot.queue.estimatedDrainSec, snapshot.queue.pendingTotal)
                  : "—"}
              </div>
            </div>

            <div className="border border-line/35 bg-surface px-3 py-2">
              <div className="font-mono text-[10px] uppercase text-ink/60">Fleet Utilization</div>
              <div className="mt-0.5 font-mono text-xs font-bold text-title">
                {snapshot
                  ? `${snapshot.fleet.onlineCount}/${snapshot.fleet.totalCount} workers · ${snapshot.fleet.activeSlots}/${snapshot.fleet.totalOnlineSlots} slots (${snapshot.fleet.utilizationPct}%)`
                  : "—"}
              </div>
              <div className="font-mono text-[11px] text-ink/70">
                {snapshot
                  ? `DB pool ${snapshot.database.poolPct}% · Arena CPU ${snapshot.arena.cpuPct}%`
                  : "—"}
              </div>
            </div>
          </div>

          {/* Toolbar: 3 Lenses + Insights + Freeze/Export + Pan/Zoom controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Topology lenses">
              {(
                [
                  { id: "load", label: "Load" },
                  { id: "latency", label: "Latency" },
                  { id: "bandwidth", label: "Bandwidth / Cache" },
                ] as const
              ).map((item) => {
                const active = lens === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setLens(item.id)}
                    className={`border px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                      active
                        ? "border-acm bg-acm text-white"
                        : "border-line/45 bg-surface text-ink hover:border-acm"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-expanded={insightsOpen}
                onClick={() => setInsightsOpen((v) => !v)}
                className={`border px-2.5 py-1 font-mono text-xs font-bold ${
                  insightsOpen
                    ? "border-acm bg-acm/15 text-acm"
                    : "border-line/45 bg-surface text-ink hover:border-acm"
                }`}
              >
                Insights
              </button>
              <button
                type="button"
                aria-pressed={frozen}
                onClick={() => setFrozen((v) => !v)}
                className="border border-line/45 bg-surface px-2.5 py-1 font-mono text-xs text-ink hover:border-acm"
              >
                {frozen ? "Resume" : "Freeze"}
              </button>
              <button
                type="button"
                disabled={!snapshot}
                onClick={handleExportSnapshot}
                className="border border-line/45 bg-surface px-2.5 py-1 font-mono text-xs text-ink hover:border-acm disabled:opacity-50"
              >
                Export JSON
              </button>
              <div className="flex items-center border border-line/45 bg-surface font-mono text-xs">
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.15) * 100) / 100))}
                  className="px-2 py-1 text-ink hover:bg-panel"
                >
                  −
                </button>
                <span className="border-x border-line/25 px-2 py-1 text-[11px] text-ink/75">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => Math.min(1.8, Math.round((z + 0.15) * 100) / 100))}
                  className="px-2 py-1 text-ink hover:bg-panel"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={handleResetView}
                  className="border-l border-line/25 px-2 py-1 text-[11px] text-ink hover:bg-panel"
                >
                  Fit / Reset
                </button>
              </div>
            </div>
          </div>

          {/* Interactive Dot-Grid SVG Canvas + Slide-Over Inspector */}
          <div className="relative overflow-hidden border-2 border-line/40 bg-page">
            {!graph ? (
              <div className="flex h-[360px] items-center justify-center font-mono text-xs text-ink/60">
                Loading live topology canvas…
              </div>
            ) : (
              <svg
                ref={svgRef}
                role="region"
                aria-label="Interactive infrastructure topology diagram. Drag background to pan, drag nodes to rearrange, or select any node or link to inspect."
                viewBox={`0 0 ${graph.worldW} ${graph.worldH}`}
                className="block h-[360px] w-full select-none touch-none sm:h-[410px]"
                onPointerDown={(e) => {
                  if (e.pointerType === "mouse" && e.button !== 0) return;
                  if ((e.target as HTMLElement | SVGElement).closest("[data-topo-interactive='true']")) return;
                  panDragRef.current = {
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    origPanX: pan.x,
                    origPanY: pan.y,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const svgScale = getSvgScale();
                  const nd = nodeDragRef.current;
                  if (nd && nd.pointerId === e.pointerId) {
                    const dxPx = e.clientX - nd.startX;
                    const dyPx = e.clientY - nd.startY;
                    if (Math.hypot(dxPx, dyPx) > 4) {
                      nd.moved = true;
                    }
                    if (nd.moved) {
                      const denom = svgScale * zoom;
                      setNodeOffsets((prev) => ({
                        ...prev,
                        [nd.nodeId]: { dx: nd.origDx + dxPx / denom, dy: nd.origDy + dyPx / denom },
                      }));
                    }
                    return;
                  }
                  const pd = panDragRef.current;
                  if (pd && pd.pointerId === e.pointerId) {
                    const dxPx = e.clientX - pd.startX;
                    const dyPx = e.clientY - pd.startY;
                    setPan({
                      x: pd.origPanX + dxPx / svgScale,
                      y: pd.origPanY + dyPx / svgScale,
                    });
                  }
                }}
                onPointerUp={(e) => {
                  if (nodeDragRef.current?.pointerId === e.pointerId) {
                    const nd = nodeDragRef.current;
                    nodeDragRef.current = null;
                    if (!nd.moved) {
                      setSelection({ kind: "node", id: nd.nodeId });
                    }
                  }
                  if (panDragRef.current?.pointerId === e.pointerId) {
                    panDragRef.current = null;
                  }
                }}
                onPointerCancel={() => {
                  nodeDragRef.current = null;
                  panDragRef.current = null;
                }}
              >
                <defs>
                  <pattern id="pxl-topo-dots" width="20" height="20" patternUnits="userSpaceOnUse">
                    <circle cx="2" cy="2" r="1.15" fill="var(--color-line)" opacity="0.22" />
                  </pattern>
                </defs>

                {/* Dot-grid background */}
                <rect x="0" y="0" width={graph.worldW} height={graph.worldH} fill="url(#pxl-topo-dots)" />

                <g transform={`translate(${pan.x} ${pan.y}) scale(${zoom})`}>
                  {/* Zone labels */}
                  {graph.shiftX > 0 && (
                    <text x="36" y="30" fill="var(--color-acm)" opacity="0.85" fontSize="11" fontFamily="var(--font-mono)" fontWeight="700">
                      LOAD GENERATOR
                    </text>
                  )}
                  <text x={36 + graph.shiftX} y="30" fill="var(--color-ink)" opacity="0.55" fontSize="11" fontFamily="var(--font-mono)" fontWeight="700">
                    TRAFFIC
                  </text>
                  <text x={298 + graph.shiftX} y="30" fill="var(--color-ink)" opacity="0.55" fontSize="11" fontFamily="var(--font-mono)" fontWeight="700">
                    CLOUD CORE + DB
                  </text>
                  <text x={554 + graph.shiftX} y="30" fill="var(--color-ink)" opacity="0.55" fontSize="11" fontFamily="var(--font-mono)" fontWeight="700">
                    LAN FAILOVER &amp; CACHE{graph.hiddenPeerCount > 0 ? ` (+${graph.hiddenPeerCount})` : ""}
                  </text>
                  <text x={816 + graph.shiftX} y="30" fill="var(--color-ink)" opacity="0.55" fontSize="11" fontFamily="var(--font-mono)" fontWeight="700">
                    WORKERS FLEET{graph.hiddenWorkerCount > 0 ? ` (+${graph.hiddenWorkerCount} more)` : ""}
                  </text>

                  {/* --peer-site LAN P2P group boxes */}
                  {graph.siteBoxes.map((box) => (
                    <g key={box.site}>
                      <rect
                        x={box.x}
                        y={box.y}
                        width={box.w}
                        height={box.h}
                        rx="4"
                        fill="var(--color-panel)"
                        fillOpacity="0.45"
                        stroke="var(--color-acm)"
                        strokeOpacity="0.55"
                        strokeWidth="1.5"
                        strokeDasharray="6 4"
                      />
                      <text
                        x={box.x + 10}
                        y={box.y + 15}
                        fill="var(--color-acm)"
                        fontSize="10"
                        fontFamily="var(--font-mono)"
                        fontWeight="700"
                      >
                        LAN P2P · {box.site} ({box.count})
                      </text>
                    </g>
                  ))}

                  {/* Animated live edges */}
                  {graph.edges.map((edge) => {
                    const fromNode = graph.nodes.find((n) => n.id === edge.from);
                    const toNode = graph.nodes.find((n) => n.id === edge.to);
                    if (!fromNode || !toNode) return null;
                    const p1 = getNodePos(fromNode);
                    const p2 = getNodePos(toNode);
                    const sameCol = Math.abs(p1.x - p2.x) < 40;
                    let pathD: string;
                    let labelX: number;
                    let labelY: number;

                    if (sameCol && edge.id === "link:arena-db") {
                      const x1 = p1.x + fromNode.w / 2;
                      const y1 = p1.y + fromNode.h;
                      const x2 = p2.x + toNode.w / 2;
                      const y2 = p2.y;
                      pathD = `M ${x1} ${y1} L ${x2} ${y2}`;
                      labelX = (x1 + x2) / 2;
                      labelY = (y1 + y2) / 2;
                    } else if (sameCol && edge.id === "link:arena-queue") {
                      const x1 = p1.x;
                      const y1 = p1.y + fromNode.h * 0.72;
                      const x2 = p2.x;
                      const y2 = p2.y + toNode.h * 0.5;
                      const cx = Math.min(x1, x2) - 48;
                      pathD = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
                      labelX = cx + 6;
                      labelY = (y1 + y2) / 2;
                    } else {
                      const x1 = p1.x + fromNode.w;
                      const y1 = p1.y + fromNode.h / 2;
                      const x2 = p2.x;
                      const y2 = p2.y + toNode.h / 2;
                      const midX = (x1 + x2) / 2;
                      pathD = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
                      labelX = midX;
                      labelY = (y1 + y2) / 2;
                    }

                    const strokeColor = TONE_STROKE[edge.tone];
                    const isSelected = selection?.kind === "link" && selection.id === edge.id;

                    return (
                      <g
                        key={edge.id}
                        data-topo-interactive="true"
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect link ${edge.label}`}
                        className="cursor-pointer"
                        onClick={() => setSelection({ kind: "link", id: edge.id })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelection({ kind: "link", id: edge.id });
                          }
                        }}
                      >
                        <path d={pathD} fill="none" stroke="transparent" strokeWidth="14" />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={isSelected ? edge.weight + 1.4 : edge.weight}
                          strokeDasharray={edge.severed ? "5 5" : edge.active ? "8 4" : undefined}
                          opacity={edge.severed ? 0.85 : 0.78}
                          className={edge.active && !edge.severed && !frozen ? "pxl-topo-edge-flow" : undefined}
                          style={
                            edge.active && !edge.severed
                              ? ({ ["--pxl-flow-dur" as string]: `${edge.speedSec}s` })
                              : undefined
                          }
                        />
                        <g transform={`translate(${labelX} ${labelY})`}>
                          <rect
                            x="-38"
                            y="-9"
                            width="76"
                            height="18"
                            rx="3"
                            fill="var(--color-panel)"
                            stroke={isSelected ? "var(--color-amber)" : strokeColor}
                            strokeWidth={isSelected ? "1.6" : "1"}
                          />
                          <text
                            textAnchor="middle"
                            y="3.5"
                            fill="var(--color-ink)"
                            fontSize="9.5"
                            fontFamily="var(--font-mono)"
                            fontWeight="600"
                          >
                            {edge.label.slice(0, 12)}
                          </text>
                        </g>
                      </g>
                    );
                  })}

                  {/* Nodes */}
                  {graph.nodes.map((node) => {
                    const pos = getNodePos(node);
                    const strokeColor = TONE_STROKE[node.tone];
                    const isSelected = selection?.kind === "node" && selection.id === node.id;
                    const isHighlighted =
                      hoveredTargetId === node.id ||
                      (hoveredTargetId === "workers-group" && node.zone === "workers");
                    const barW = Math.max(0, Math.min(100, node.barPct)) * ((node.w - 24) / 100);

                    return (
                      <g
                        key={node.id}
                        data-topo-interactive="true"
                        role="button"
                        tabIndex={0}
                        aria-label={`${node.title}, ${node.metricLabel}, ${node.subtitle}`}
                        transform={`translate(${pos.x} ${pos.y})`}
                        className="cursor-grab active:cursor-grabbing"
                        onPointerDown={(e) => {
                          if (e.pointerType === "mouse" && e.button !== 0) return;
                          e.stopPropagation();
                          const existing = nodeOffsets[node.id] ?? { dx: 0, dy: 0 };
                          nodeDragRef.current = {
                            pointerId: e.pointerId,
                            nodeId: node.id,
                            startX: e.clientX,
                            startY: e.clientY,
                            origDx: existing.dx,
                            origDy: existing.dy,
                            moved: false,
                          };
                          svgRef.current?.setPointerCapture(e.pointerId);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelection({ kind: "node", id: node.id });
                          }
                        }}
                      >
                        {(isSelected || isHighlighted) && (
                          <rect
                            x="-4"
                            y="-4"
                            width={node.w + 8}
                            height={node.h + 8}
                            rx="5"
                            fill="none"
                            stroke="var(--color-amber)"
                            strokeWidth="2.5"
                          />
                        )}
                        <rect
                          x="0"
                          y="0"
                          width={node.w}
                          height={node.h}
                          rx="3"
                          fill="var(--color-panel)"
                          stroke={strokeColor}
                          strokeWidth="2"
                        />
                        <rect x="2" y="2" width={node.w - 4} height={node.h - 4} rx="2" fill={TONE_TINT[node.tone]} />

                        <g transform="translate(10 12)">
                          <NodeIcon icon={node.icon} pool={node.pool} color={strokeColor} />
                        </g>

                        <text
                          x="34"
                          y="23"
                          fill="var(--color-title)"
                          fontSize="11"
                          fontFamily="var(--font-mono)"
                          fontWeight="700"
                        >
                          {node.title.slice(0, 14)}
                        </text>
                        <text
                          x={node.w - 10}
                          y="23"
                          textAnchor="end"
                          fill={strokeColor}
                          fontSize="11.5"
                          fontFamily="var(--font-mono)"
                          fontWeight="800"
                        >
                          {node.metricLabel}
                        </text>

                        <text
                          x="34"
                          y="41"
                          fill="var(--color-ink)"
                          opacity="0.82"
                          fontSize="9.8"
                          fontFamily="var(--font-mono)"
                        >
                          {node.subtitle.slice(0, 24)}
                        </text>

                        <rect
                          x="12"
                          y={node.h - 14}
                          width={node.w - 24}
                          height="5"
                          rx="2"
                          fill="var(--color-line)"
                          opacity="0.18"
                        />
                        <rect
                          x="12"
                          y={node.h - 14}
                          width={barW}
                          height="5"
                          rx="2"
                          fill={strokeColor}
                        />
                      </g>
                    );
                  })}
                </g>
              </svg>
            )}

            {/* Slide-Over Inspector Drawer */}
            {snapshot && (selectedNode || selectedLink) && (
              <aside
                aria-label="Node and link inspector"
                className="absolute inset-y-0 right-0 z-20 flex w-full max-w-xs flex-col border-l-2 border-line bg-panel shadow-lg"
              >
                <div className="flex items-center justify-between gap-2 border-b border-line/30 bg-surface px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-bold text-title">
                      {selectedNode ? selectedNode.title : `Link · ${selectedLink?.label}`}
                    </div>
                    <div className="font-mono text-[10px] uppercase text-ink/60">
                      {selectedNode ? selectedNode.zone : "Network / Sync Link"}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Close inspector"
                    onClick={() => setSelection(null)}
                    className="border border-line/40 bg-panel px-2 py-0.5 font-mono text-xs text-ink hover:border-acm"
                  >
                    ✕
                  </button>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto p-3.5 font-mono text-xs">
                  {selectedNode && selectedWorker && (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`border px-1.5 py-0.5 text-[10px] font-bold uppercase ${TONE_BADGE[selectedNode.tone]}`}>
                          {selectedWorker.status}
                        </span>
                        <span className="border border-line/35 bg-surface px-1.5 py-0.5 text-[10px] uppercase">
                          {selectedWorker.pool}
                        </span>
                        {selectedWorker.peerSite && (
                          <span className="border border-acm/50 bg-acm/10 px-1.5 py-0.5 text-[10px] text-acm">
                            site:{selectedWorker.peerSite}
                          </span>
                        )}
                      </div>
                      <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                        <div>
                          <dt className="text-ink/60">Slots</dt>
                          <dd className="font-bold text-title">
                            {selectedWorker.activeSlots}/{selectedWorker.slots} ({selectedWorker.utilizationPct}%)
                          </dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Heartbeat</dt>
                          <dd className="font-bold text-title">{formatAgeSec(selectedWorker.heartbeatAgeSec)}</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Avg Judge</dt>
                          <dd className="font-bold text-title">
                            {selectedWorker.avgJudgeMs ? formatMs(selectedWorker.avgJudgeMs) : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">CAS Warmth</dt>
                          <dd className="font-bold text-title">
                            {selectedWorker.casHitPct !== null ? `${selectedWorker.casHitPct}%` : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">CPU Scale</dt>
                          <dd className="font-bold text-title">{(selectedWorker.cpuScaleMilli / 1000).toFixed(2)}x</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Sandbox</dt>
                          <dd className="truncate font-bold text-title">{selectedWorker.isolationMode}</dd>
                        </div>
                      </dl>

                      <div>
                        <div className="mb-1 text-[10px] uppercase text-ink/60">Fleet Utilization (5m)</div>
                        <Sparkline values={workerTrend} color={TONE_STROKE[selectedNode.tone]} label="Worker utilization sparkline" />
                      </div>

                      {selectedWorker.activeJobs.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] uppercase text-ink/60">Active Jobs</div>
                          {selectedWorker.activeJobs.map((j) => (
                            <div key={j.id} className="flex items-center justify-between border border-line/25 bg-surface px-2 py-1 text-[11px]">
                              <span className="truncate">{j.stage} ({j.progressIndex}/{j.totalCases})</span>
                              <span className="text-ink/65">{j.ageSec}s</span>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="space-y-1.5 border-t border-line/25 pt-2.5">
                        <div className="text-[10px] uppercase text-ink/60">Direct Worker Controls</div>
                        <div className="flex flex-wrap gap-1.5">
                          {selectedWorker.status !== "draining" && (
                            <button
                              type="button"
                              disabled={busyAction !== null || !canControlSelectedWorker}
                              title={canControlSelectedWorker ? undefined : "Global fleet workers require global icpc.manage permission"}
                              onClick={() => handleWorkerAction(selectedWorker.id, "drain")}
                              className="border border-amber-600/60 bg-amber-500/15 px-2 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-200 disabled:opacity-50"
                            >
                              Drain
                            </button>
                          )}
                          {selectedWorker.status !== "online" && (
                            <button
                              type="button"
                              disabled={busyAction !== null || !canControlSelectedWorker}
                              title={canControlSelectedWorker ? undefined : "Global fleet workers require global icpc.manage permission"}
                              onClick={() => handleWorkerAction(selectedWorker.id, "online")}
                              className="border border-emerald-600/60 bg-emerald-500/15 px-2 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 disabled:opacity-50"
                            >
                              Bring Online
                            </button>
                          )}
                          {selectedWorker.status !== "quarantined" && (
                            <button
                              type="button"
                              disabled={busyAction !== null || !canControlSelectedWorker}
                              title={canControlSelectedWorker ? undefined : "Global fleet workers require global icpc.manage permission"}
                              onClick={() => handleWorkerAction(selectedWorker.id, "quarantine")}
                              className="border border-rose-600/60 bg-rose-500/15 px-2 py-1 text-[11px] font-bold text-rose-800 dark:text-rose-300 disabled:opacity-50"
                            >
                              Quarantine
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyJoinTemplate(selectedWorker)}
                          className="w-full border border-line/45 bg-surface px-2.5 py-1.5 text-[11px] font-bold text-ink hover:border-acm"
                        >
                          {copiedId === selectedWorker.id ? "Copied Join Template ✓" : "Copy Join Command"}
                        </button>
                      </div>
                    </>
                  )}

                  {selectedNode?.id === "db" && (
                    <>
                      <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                        <div>
                          <dt className="text-ink/60">Active / In-Tx</dt>
                          <dd className="font-bold text-title">{snapshot.database.active}</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Idle</dt>
                          <dd className="font-bold text-title">{snapshot.database.idle}</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Lock Wait</dt>
                          <dd className="font-bold text-title">{snapshot.database.waiting}</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Pool Max</dt>
                          <dd className="font-bold text-title">{snapshot.database.max} ({snapshot.database.poolPct}%)</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">DB Probe</dt>
                          <dd className="font-bold text-title">{snapshot.database.pingMs}ms</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Disk Free</dt>
                          <dd className="font-bold text-title">
                            {snapshot.database.diskFreeGb != null ? `${snapshot.database.diskFreeGb} GB` : "—"}
                          </dd>
                        </div>
                      </dl>
                      <div>
                        <div className="mb-1 text-[10px] uppercase text-ink/60">DB Pool &amp; CPU Pressure (5m)</div>
                        <Sparkline values={dbCpuTrend} color={TONE_STROKE[selectedNode.tone]} label="Database pool pressure sparkline" />
                      </div>
                    </>
                  )}

                  {(selectedNode?.id === "arena" || selectedNode?.id === "traffic") && (
                    <>
                      <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                        <div>
                          <dt className="text-ink/60">Profile</dt>
                          <dd className="font-bold uppercase text-title">{snapshot.arena.runtimeProfile}</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Event Loop</dt>
                          <dd className="font-bold text-title">{snapshot.arena.eventLoopLagMs}ms</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">CPU</dt>
                          <dd className="font-bold text-title">{snapshot.arena.cpuPct}%</dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">RAM</dt>
                          <dd className="font-bold text-title">
                            {snapshot.arena.ramMb}/{snapshot.arena.ramLimitMb} MB
                          </dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">SSE Clients</dt>
                          <dd className="font-bold text-title">
                            {snapshot.traffic.sseTotal} (C:{snapshot.traffic.sseContestants} J:{snapshot.traffic.sseJudges} B:{snapshot.traffic.sseBalloons})
                          </dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Scoreboard</dt>
                          <dd className="font-bold text-title">
                            {snapshot.arena.scoreboardCacheWarm ? `Warm #${snapshot.arena.scoreboardSeq}` : "Cold"}
                          </dd>
                        </div>
                      </dl>

                      <div>
                        <div className="mb-1 text-[10px] uppercase text-ink/60">Throughput (5m)</div>
                        <Sparkline values={subsTrend} color="#2563eb" maxHint={20} label="Throughput sparkline" />
                      </div>

                      <div className="space-y-1.5 border-t border-line/25 pt-2.5">
                        <button
                          type="button"
                          disabled={busyAction !== null || !canManageGlobal}
                          onClick={handleToggleProtection}
                          title={canManageGlobal ? undefined : "Requires global icpc.manage permission"}
                          className="w-full border border-acm bg-acm px-2.5 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
                        >
                          {snapshot.protectionMode
                            ? "Disable Contest Protection Mode"
                            : "Enable Contest Protection Mode"}
                        </button>
                        {snapshot.isNonProd && !hideLoadTestLink && (
                          <Link
                            href={`/icpc/${encodeURIComponent(slug)}/admin/load-test`}
                            className="block w-full border border-line/45 bg-surface px-2.5 py-1.5 text-center text-[11px] font-bold text-ink hover:border-acm"
                          >
                            Open Staging Load-Test Studio →
                          </Link>
                        )}
                      </div>
                    </>
                  )}

                  {selectedNode?.id === "loadgen" && (
                    <div className="space-y-2">
                      {!loadTelemetry ? (
                        <p className="border border-dashed border-line/40 bg-surface p-2.5 text-[11px] leading-relaxed text-ink/75">
                          No live traffic streaming yet. Launch <strong>icpc-lab</strong> (with the exported manifest) or <strong>pxl-worker loadtest --report-url</strong>, or import a saved JSON report below.
                        </p>
                      ) : (
                        <>
                          <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                            <div>
                              <dt className="text-ink/60">Runner</dt>
                              <dd className="font-bold uppercase text-title">{loadTelemetry.source}</dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">Status</dt>
                              <dd className="font-bold uppercase text-title">
                                {loadTelemetry.running ? "LIVE" : "FINISHED"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">Teams / SSE</dt>
                              <dd className="font-bold text-title">
                                {loadTelemetry.teams} / {loadTelemetry.sseConnected} ({loadTelemetry.sseDrops} drops)
                              </dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">ETag 304</dt>
                              <dd className="font-bold text-title">{loadTelemetry.cacheHitRatioPct.toFixed(1)}%</dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">Requests / Err</dt>
                              <dd className="font-bold text-title">
                                {loadTelemetry.totalRequests.toLocaleString()} / {loadTelemetry.totalErrors}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">Submits OK</dt>
                              <dd className="font-bold text-title">
                                {loadTelemetry.submittedOk} ({Math.round(loadTelemetry.subsPerMinActual)}/m)
                              </dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">/state p95</dt>
                              <dd className="font-bold text-title">{formatMs(loadTelemetry.stateP95Ms)}</dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">/board p95</dt>
                              <dd className="font-bold text-title">{formatMs(loadTelemetry.scoreboardP95Ms)}</dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">/submit p95</dt>
                              <dd className="font-bold text-title">{formatMs(loadTelemetry.submitP95Ms)}</dd>
                            </div>
                            <div>
                              <dt className="text-ink/60">IDE OK / 503</dt>
                              <dd className="font-bold text-title">
                                {loadTelemetry.ideOk} / {loadTelemetry.ideShed503}
                              </dd>
                            </div>
                          </dl>
                          {loadTelemetry.verdictAccuracyPct !== null && (
                            <div className="border border-line/25 bg-surface px-2.5 py-1.5 text-[11px]">
                              Verdict accuracy: <strong className="text-title">{loadTelemetry.verdictAccuracyPct.toFixed(1)}%</strong>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {selectedNode?.id === "queue" && (
                    <>
                      <div className="space-y-1.5 border border-line/25 bg-surface p-2.5 text-[11px]">
                        {(
                          [
                            { label: "P0 (Official)", val: snapshot.queue.p0 },
                            { label: "P1 (Rejudge)", val: snapshot.queue.p1 },
                            { label: "P2 (Shadow)", val: snapshot.queue.p2 },
                            { label: "P3 (IDE Burst)", val: snapshot.queue.p3 },
                          ] as const
                        ).map((row) => (
                          <div key={row.label} className="space-y-0.5">
                            <div className="flex justify-between">
                              <span className="text-ink/70">{row.label}</span>
                              <span className="font-bold text-title">{row.val}</span>
                            </div>
                            <div className="h-1.5 bg-line/15">
                              <div
                                className="h-full bg-acm"
                                style={{ width: `${Math.min(100, row.val * 10)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                      <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                        <div>
                          <dt className="text-ink/60">Oldest Wait</dt>
                          <dd className="font-bold text-title">
                            {snapshot.queue.oldestQueuedAgeSec != null ? `${snapshot.queue.oldestQueuedAgeSec}s` : "0s"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-ink/60">Est. Drain</dt>
                          <dd className="font-bold text-title">
                            {snapshot.queue.estimatedDrainSec === null
                              ? "Stalled"
                              : `${snapshot.queue.estimatedDrainSec}s`}
                          </dd>
                        </div>
                      </dl>
                      {Object.keys(snapshot.queue.recentVerdicts).length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(snapshot.queue.recentVerdicts).map(([k, v]) => (
                            <span key={k} className="border border-line/35 bg-surface px-1.5 py-0.5 text-[10px] font-bold">
                              {k}: {v}
                            </span>
                          ))}
                        </div>
                      )}
                      <div>
                        <div className="mb-1 text-[10px] uppercase text-ink/60">Queue Depth (5m)</div>
                        <Sparkline values={queueTrend} color="#d97706" maxHint={10} label="Queue depth sparkline" />
                      </div>
                    </>
                  )}

                  {selectedNode?.id === "cas" && (
                    <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                      <div>
                        <dt className="text-ink/60">CAS Warmth</dt>
                        <dd className="font-bold text-title">
                          {snapshot.fleet.avgCasHitPct !== null ? `${snapshot.fleet.avgCasHitPct}%` : "N/A"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-ink/60">LAN P2P Peers</dt>
                        <dd className="font-bold text-title">{snapshot.fleet.p2pWorkerCount}</dd>
                      </div>
                      <div>
                        <dt className="text-ink/60">Problems</dt>
                        <dd className="font-bold text-title">{snapshot.fleet.problemCount}</dd>
                      </div>
                      <div>
                        <dt className="text-ink/60">Online Workers</dt>
                        <dd className="font-bold text-title">{snapshot.fleet.onlineCount}</dd>
                      </div>
                    </dl>
                  )}

                  {selectedNode?.peer && (
                    <dl className="grid grid-cols-2 gap-2 border border-line/25 bg-surface p-2.5 text-[11px]">
                      <div>
                        <dt className="text-ink/60">Health</dt>
                        <dd className="font-bold uppercase text-title">{selectedNode.peer.health}</dd>
                      </div>
                      <div>
                        <dt className="text-ink/60">Event Lag</dt>
                        <dd className="font-bold text-title">{selectedNode.peer.eventLag}</dd>
                      </div>
                      <div>
                        <dt className="text-ink/60">Last Seq</dt>
                        <dd className="font-bold text-title">{selectedNode.peer.lastSeq}</dd>
                      </div>
                      <div>
                        <dt className="text-ink/60">Last Seen</dt>
                        <dd className="font-bold text-title">{formatAgeSec(selectedNode.peer.lastSeenAgeSec)}</dd>
                      </div>
                    </dl>
                  )}

                  {selectedNode?.id === "lan-zone" && (
                    <p className="text-[11px] leading-relaxed text-ink/80">
                      Running Cloud-only. Pair a campus LAN mirror in the Cluster Topology section below so judging survives ISP blackouts.
                    </p>
                  )}

                  {selectedNode?.id === "workers-group" && (
                    <div className="space-y-2">
                      <p className="text-[11px] leading-relaxed text-ink/80">
                        {snapshot.judgeBackend === "domjudge"
                          ? "Contest uses DOMjudge backend."
                          : "No native pxl-worker nodes are currently online."}
                      </p>
                      {onJumpToWorkers && (
                        <button
                          type="button"
                          onClick={onJumpToWorkers}
                          className="w-full border border-acm bg-acm px-2.5 py-1.5 text-[11px] font-bold text-white"
                        >
                          Open Workers Join Panel
                        </button>
                      )}
                    </div>
                  )}

                  {selectedLink && (
                    <div className="space-y-2">
                      <div className={`inline-block border px-2 py-0.5 text-[10px] font-bold uppercase ${TONE_BADGE[selectedLink.tone]}`}>
                        {selectedLink.severed ? "Severed / Offline" : selectedLink.active ? "Active Flow" : "Idle"}
                      </div>
                      <p className="text-[11px] text-ink/80">
                        Edge: <strong>{selectedLink.from}</strong> → <strong>{selectedLink.to}</strong> ({selectedLink.label}).
                      </p>
                      {snapshot.cluster.contestSnapshotHash && (
                        <p className="break-all text-[10px] text-ink/65">
                          Snapshot root: {snapshot.cluster.contestSnapshotHash.slice(0, 16)}…
                        </p>
                      )}
                      {snapshot.isNonProd && (
                        <p className="border border-dashed border-line/40 bg-surface p-2 text-[11px] text-ink/75">
                          Want click-on-wire Toxiproxy fault injection? Open <strong>icpc-lab</strong> at <code>127.0.0.1:7070</code>.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>

          {/* 1-Click Insights Drawer (What-If Capacity + Synchronized 5m Mini-Charts) */}
          {insightsOpen && snapshot && (
            <div className="space-y-3 border-2 border-acm/50 bg-surface p-3.5">
              <div>
                <h3 className="font-mono text-xs font-bold uppercase text-title">
                  Capacity Insights &amp; 5-Minute Trends
                </h3>
                <p className="mt-0.5 font-mono text-xs text-ink/85">{snapshot.capacity.whatIfSummary}</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="border border-line/30 bg-panel p-2.5">
                  <div className="mb-1 flex justify-between font-mono text-[10px] uppercase text-ink/65">
                    <span>Subs / min</span>
                    <strong className="text-title">{snapshot.traffic.subsPerMin}</strong>
                  </div>
                  <Sparkline values={subsTrend} color="#2563eb" maxHint={20} label="5-minute submissions per minute" />
                </div>
                <div className="border border-line/30 bg-panel p-2.5">
                  <div className="mb-1 flex justify-between font-mono text-[10px] uppercase text-ink/65">
                    <span>Queue Depth</span>
                    <strong className="text-title">{snapshot.queue.pendingTotal}</strong>
                  </div>
                  <Sparkline values={queueTrend} color="#d97706" maxHint={10} label="5-minute queue depth" />
                </div>
                <div className="border border-line/30 bg-panel p-2.5">
                  <div className="mb-1 flex justify-between font-mono text-[10px] uppercase text-ink/65">
                    <span>Verdict p95</span>
                    <strong className="text-title">{formatMs(snapshot.queue.verdictP95Ms)}</strong>
                  </div>
                  <Sparkline values={p95Trend} color="#dc2626" maxHint={2000} label="5-minute verdict p95 latency" />
                </div>
                <div className="border border-line/30 bg-panel p-2.5">
                  <div className="mb-1 flex justify-between font-mono text-[10px] uppercase text-ink/65">
                    <span>DB / CPU %</span>
                    <strong className="text-title">
                      {Math.max(snapshot.database.poolPct, snapshot.arena.cpuPct)}%
                    </strong>
                  </div>
                  <Sparkline values={dbCpuTrend} color="#16a34a" maxHint={100} label="5-minute database and CPU utilization" />
                </div>
              </div>
            </div>
          )}

          {/* Slim Collapsible Bottom Suggestions Tray (max 3 prioritized tips) */}
          {snapshot && (
            <div className="border border-line/35 bg-surface">
              <div className="flex items-center justify-between px-3 py-1.5">
                <span className="font-mono text-[10px] font-bold uppercase text-ink/65">
                  Live Suggestions ({snapshot.suggestions.length})
                </span>
                <button
                  type="button"
                  aria-expanded={suggestionsOpen}
                  onClick={() => setSuggestionsOpen((v) => !v)}
                  className="font-mono text-[10px] text-ink/70 hover:text-acm"
                >
                  {suggestionsOpen ? "Hide" : "Show"}
                </button>
              </div>
              {suggestionsOpen && (
                <div className="grid gap-1.5 border-t border-line/20 p-2 md:grid-cols-3">
                  {snapshot.suggestions.map((tip) => (
                    <div
                      key={tip.id}
                      onMouseEnter={() => setHoveredTargetId(tip.targetNodeId)}
                      onMouseLeave={() => setHoveredTargetId(null)}
                      className={`flex items-center justify-between gap-2 border px-2.5 py-2 font-mono text-[11px] transition-colors ${TONE_BADGE[tip.severity]}`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold leading-snug">{tip.title}</div>
                        <div className="mt-0.5 text-[10px] opacity-85">{tip.detail}</div>
                      </div>
                      {tip.action && tip.actionLabel && (
                        <button
                          type="button"
                          onClick={() => handleSuggestionAction(tip)}
                          className="shrink-0 border border-current bg-panel/80 px-2 py-1 text-[10px] font-bold hover:bg-panel"
                        >
                          {tip.actionLabel}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <PendingConfirmModal
        pending={pendingConfirm}
        onClear={() => setPendingConfirm(null)}
        confirmDisabled={busyAction !== null}
      />
    </section>
  );
}
