"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import {
  mintIcpcClusterNodeAction,
  revokeIcpcClusterNodeAction,
  toggleContestProtectionModeAction,
} from "@/app/icpc/actions";
import { ConfirmModal } from "@/components/ConfirmButton";
import type { ClusterTopologySummary } from "@/lib/icpc-cluster-sync";
import type { ClusterPeerHealthStatus } from "@/lib/icpc-cluster-sync-policy";
import { psQuote, shellQuote } from "@/lib/icpc-worker-policy";
import { confirmIcpcProtectionMode } from "@/lib/state-confirm";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber";
const FIELD_FOCUS =
  "focus:border-acm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber";

const PEER_HEALTH_BADGE: Record<ClusterPeerHealthStatus, { label: string; cls: string }> = {
  online: {
    label: "ONLINE",
    cls: "border-emerald-600/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
  lagging: {
    label: "LAGGING",
    cls: "border-amber-600/60 bg-amber-500/15 text-amber-900 dark:text-amber-200",
  },
  offline: {
    label: "BLOCKED / OFFLINE",
    cls: "border-control/70 bg-panel text-ink/75",
  },
  revoked: {
    label: "REVOKED",
    cls: "border-signal bg-signal/10 text-signal",
  },
};

function formatRelativeAgo(iso: string | null, serverNowMs: number): string {
  if (!iso) return "Never";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "—";
  const diffSec = Math.max(0, Math.round((serverNowMs - ts) / 1000));
  if (diffSec < 5) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs}h ago`;
}

type LanLaunchMode = "docker" | "portableLinux" | "portableWin";

const LAN_LAUNCH_LABELS: Record<LanLaunchMode, string> = {
  docker: "Docker (LAN)",
  portableLinux: "Zero-Docker USB (Linux)",
  portableWin: "Zero-Docker USB (Windows)",
};

export function ClusterTopologyPanel({
  slug,
  origin,
  topology,
  serverNowMs,
  canManageGlobal,
  initialProtectionMode,
  onProtectionModeChange,
  onNotify,
}: {
  slug: string;
  origin: string;
  topology: ClusterTopologySummary;
  serverNowMs: number;
  canManageGlobal: boolean;
  initialProtectionMode: boolean;
  onProtectionModeChange?: (next: boolean) => void;
  onNotify?: (res: { ok: boolean; message?: string; error?: string }) => void;
}) {
  const router = useRouter();
  const protectionDescId = useId();
  const [, startTransition] = useTransition();
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [protectionMode, setProtectionMode] = useState<boolean>(initialProtectionMode);
  const [prevInitialProtectionMode, setPrevInitialProtectionMode] = useState<boolean>(initialProtectionMode);
  if (prevInitialProtectionMode !== initialProtectionMode) {
    setPrevInitialProtectionMode(initialProtectionMode);
    setProtectionMode(initialProtectionMode);
  }
  const [nodeName, setNodeName] = useState("");
  const [nodeRole, setNodeRole] = useState<"lan_contest" | "cloud_replica">("lan_contest");
  const [scopeGlobal, setScopeGlobal] = useState<boolean>(false);
  const [mintedNode, setMintedNode] = useState<{
    nodeId: string;
    name: string;
    role: "lan_contest" | "cloud_replica";
    rawToken: string;
  } | null>(null);
  const [lanLaunchMode, setLanLaunchMode] = useState<LanLaunchMode>("docker");
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const busy = busyKey !== null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!confirmRevokeId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setConfirmRevokeId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmRevokeId, busy]);

  const report = (res: { ok: boolean; message?: string; error?: string }) => {
    setFeedback({
      ok: res.ok,
      text: res.ok ? (res.message ?? "Done.") : (res.error ?? "Action failed."),
    });
    onNotify?.(res);
  };

  const [pendingProtectionNext, setPendingProtectionNext] = useState<boolean | null>(null);

  const executeToggleProtection = (next: boolean) => {
    if (busy || !canManageGlobal) return;
    setBusyKey("protection");
    startTransition(async () => {
      try {
        const res = await toggleContestProtectionModeAction(slug, next);
        report(res);
        if (res.ok) {
          setProtectionMode(next);
          onProtectionModeChange?.(next);
          router.refresh();
        }
      } catch {
        report({ ok: false, error: "Network error — could not update Contest Protection Mode." });
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleToggleProtection = () => {
    if (busy || !canManageGlobal) return;
    setPendingProtectionNext(!protectionMode);
  };

  const handleMintNode = () => {
    if (busy || !nodeName.trim()) return;
    setBusyKey("mint");
    startTransition(async () => {
      try {
        const res = await mintIcpcClusterNodeAction(slug, {
          name: nodeName.trim(),
          role: nodeRole,
          globalScope: canManageGlobal && scopeGlobal,
        });
        report(res);
        if (res.ok && res.data) {
          setMintedNode(res.data);
          setNodeName("");
          setCopiedCmd(false);
          router.refresh();
        }
      } catch {
        report({ ok: false, error: "Network error — could not mint cluster node token." });
      } finally {
        setBusyKey(null);
      }
    });
  };

  const handleRevokeNode = (nodeId: string) => {
    if (busy) return;
    setBusyKey(`revoke:${nodeId}`);
    startTransition(async () => {
      try {
        const res = await revokeIcpcClusterNodeAction(slug, nodeId);
        report(res);
        if (res.ok) {
          setConfirmRevokeId(null);
          router.refresh();
        }
      } catch {
        report({ ok: false, error: "Network error — could not revoke cluster node." });
      } finally {
        setBusyKey(null);
      }
    });
  };

  const launchCommand = mintedNode
    ? mintedNode.role === "lan_contest"
      ? lanLaunchMode === "docker"
        ? `./infra/lan/start-lan.sh --primary ${shellQuote(origin)} --contest ${shellQuote(slug)} --node-id ${shellQuote(mintedNode.nodeId)} --token ${shellQuote(mintedNode.rawToken)}`
        : lanLaunchMode === "portableLinux"
          ? `PXL_NODE_TOKEN=${shellQuote(mintedNode.rawToken)} bash ./start-portable-lan.sh --primary ${shellQuote(origin)} --contest ${shellQuote(slug)} --node-id ${shellQuote(mintedNode.nodeId)}`
          : `$env:PXL_NODE_TOKEN=${psQuote(mintedNode.rawToken)}; .\\start-portable-lan.ps1 -Primary ${psQuote(origin)} -Contest ${psQuote(slug)} -NodeId ${psQuote(mintedNode.nodeId)}`
      : `PXL_NODE_ID=${shellQuote(mintedNode.nodeId)}\nPXL_PRIMARY_URL=${shellQuote(origin)}\nPXL_NODE_TOKEN=${shellQuote(mintedNode.rawToken)}`
    : "";

  const handleCopyCommand = async () => {
    if (!launchCommand) return;
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      report({ ok: false, error: "Clipboard API unavailable on this origin — copy the text manually." });
      return;
    }
    try {
      await navigator.clipboard.writeText(launchCommand);
      setCopiedCmd(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      report({ ok: false, error: "Could not copy to clipboard — copy the text manually." });
    }
  };

  const handleDismissMinted = () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setCopiedCmd(false);
    setMintedNode(null);
  };

  return (
    <section
      aria-label="Cluster Topology, LAN Failover and Contest Protection"
      className="border-2 border-line bg-panel p-5 sm:p-6 shadow-pixel-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-pixel text-sm text-title">CLUSTER TOPOLOGY, LAN SYNC &amp; PROTECTION</h2>
          <p className="font-term text-base text-ink/80">
            Run slim, zero-Tailscale LAN Arena nodes for instant failover, monitor sync lag across Cloud &amp; LAN peers, and shed non-contest load during peak traffic.
          </p>
        </div>

        <button
          type="button"
          disabled={busy || isRefreshing}
          onClick={() => startRefreshTransition(() => router.refresh())}
          className={`min-h-8 border-2 border-control/70 bg-surface px-3 py-1 font-mono text-xs font-bold text-ink hover:border-acm disabled:opacity-50 ${FOCUS_RING}`}
        >
          {isRefreshing ? "Refreshing…" : "Refresh Topology"}
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.ok ? "status" : "alert"}
          aria-live={feedback.ok ? "polite" : "assertive"}
          className={`border-2 px-3 py-2 font-mono text-xs ${
            feedback.ok
              ? "border-emerald-600/60 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
              : "border-signal bg-signal/10 text-signal"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Node overview strip + Emergency Contest Protection Mode */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="border border-control/70 bg-surface p-3 space-y-1">
          <div className="font-mono text-[11px] uppercase text-ink/75">This Arena Node</div>
          <div className="truncate font-mono text-xs font-bold text-title" title={topology.localNodeId}>
            {topology.localNodeId}
          </div>
          <div className="font-mono text-[11px] text-ink/75">
            Profile:{" "}
            <span className="font-bold text-acm-dark">
              {topology.runtimeProfile === "lan-contest"
                ? "SLIM LAN"
                : topology.runtimeProfile === "judge-portal"
                  ? "JUDGE PORTAL"
                  : "FULL CLOUD"}
            </span>
          </div>
        </div>

        <div className="border border-control/70 bg-surface p-3 space-y-1">
          <div className="font-mono text-[11px] uppercase text-ink/75">Contest Snapshot Root</div>
          <div className="font-mono text-xs font-bold text-title tabular-nums">
            {topology.contestSnapshotHash ? topology.contestSnapshotHash.slice(0, 14) : "Not sealed"}
          </div>
          <div className="font-mono text-[11px] text-ink/75 tabular-nums">
            {topology.totalContestEvents} synced event{topology.totalContestEvents === 1 ? "" : "s"}
          </div>
        </div>

        <div className="border border-control/70 bg-surface p-3 space-y-1">
          <div className="font-mono text-[11px] uppercase text-ink/75">Connected Peer Nodes</div>
          <div className="font-mono text-base font-bold text-title tabular-nums">
            {topology.onlinePeerCount}{" "}
            <span className="text-xs font-normal text-ink/75">/ {topology.peers.length} registered</span>
          </div>
          <div className="font-mono text-[11px] text-ink/75">Outbound HTTPS delta sync</div>
        </div>

        <div
          className={`bg-surface p-3 flex flex-col justify-between gap-2 ${
            protectionMode ? "border-2 border-amber-600/70" : "border border-control/70"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] font-bold uppercase text-title">Contest Protection</span>
            <button
              type="button"
              role="switch"
              aria-checked={protectionMode}
              aria-label="Toggle Contest Protection Mode"
              aria-describedby={protectionDescId}
              disabled={busy || !canManageGlobal}
              title={!canManageGlobal ? "Requires global icpc.manage permission." : undefined}
              onClick={handleToggleProtection}
              className={`min-h-8 border-2 px-2.5 py-0.5 font-mono text-[11px] font-bold transition-colors disabled:opacity-50 ${FOCUS_RING} ${
                protectionMode
                  ? "border-amber-600 bg-amber-500/20 text-amber-950 dark:text-amber-200"
                  : "border-control/70 bg-panel text-ink/80 hover:border-acm"
              }`}
            >
              {busyKey === "protection" ? "Saving…" : protectionMode ? "ACTIVE" : "OFF"}
            </button>
          </div>
          <p id={protectionDescId} className="font-term text-xs text-ink/80">
            {protectionMode
              ? "Public IDE paused & spectator scoreboard cached 15s to protect live judging."
              : canManageGlobal
                ? "Pause public IDE & cache spectator traffic during high-load contests."
                : "Site-wide protection mode (managed by global contest admins)."}
          </p>
        </div>
      </div>

      {/* Mint LAN / Cloud Replica Token */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleMintNode();
        }}
        className="border-2 border-control/70 bg-surface p-4 space-y-3"
      >
        <h3 className="font-pixel text-xs text-title">JOIN A LAN ARENA OR CLOUD REPLICA</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
          <label className="block space-y-1 sm:col-span-2">
            <span className="font-mono text-[11px] uppercase text-ink/80">Node Name</span>
            <input
              type="text"
              value={nodeName}
              onChange={(e) => setNodeName(e.target.value)}
              maxLength={64}
              placeholder="PSUT Lab LAN Arena"
              className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
            />
          </label>

          <label className="block space-y-1">
            <span className="font-mono text-[11px] uppercase text-ink/80">Node Role</span>
            <select
              value={nodeRole}
              onChange={(e) => setNodeRole(e.target.value as "lan_contest" | "cloud_replica")}
              className={`w-full min-h-8 border-2 border-control/70 bg-panel px-2.5 py-1 font-mono text-xs text-ink ${FIELD_FOCUS}`}
            >
              <option value="lan_contest">Slim LAN Contest Node</option>
              <option value="cloud_replica">Cloud Replica Node</option>
            </select>
          </label>

          <button
            type="submit"
            disabled={busy || !nodeName.trim()}
            className={`min-h-8 border-2 border-acm bg-acm px-3.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 disabled:opacity-50 ${FOCUS_RING}`}
          >
            {busyKey === "mint" ? "Minting…" : "Mint Node Token"}
          </button>
        </div>

        {canManageGlobal && (
          <label className="flex min-h-8 items-center gap-2 font-term text-xs text-ink/85 cursor-pointer">
            <input
              type="checkbox"
              checked={scopeGlobal}
              onChange={(e) => setScopeGlobal(e.target.checked)}
              className={`h-4 w-4 shrink-0 accent-acm ${FOCUS_RING}`}
            />
            Allow this replica to sync across all contests (leave unchecked to lock strictly to this contest)
          </label>
        )}

        {mintedNode && (
          <div
            role="region"
            aria-label="One-time node join credentials"
            className="border-2 border-acm bg-panel p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-xs font-bold text-title">
                One-time credentials for {mintedNode.name} ({mintedNode.nodeId})
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyCommand}
                  className={`min-h-8 border-2 border-acm bg-acm px-2.5 py-1 font-mono text-xs font-bold text-white hover:opacity-90 ${FOCUS_RING}`}
                >
                  {copiedCmd
                    ? "Copied!"
                    : mintedNode.role === "lan_contest"
                      ? "Copy Start Command"
                      : "Copy Replica Env"}
                </button>
                <button
                  type="button"
                  onClick={handleDismissMinted}
                  className={`min-h-8 border border-control/70 bg-surface px-2.5 py-1 font-mono text-xs font-bold text-ink hover:border-acm ${FOCUS_RING}`}
                >
                  Dismiss
                </button>
              </div>
            </div>
            <span className="sr-only" role="status" aria-live="polite">
              {copiedCmd ? "Credentials copied to clipboard." : ""}
            </span>
            <p className="font-term text-xs text-ink/80">
              {mintedNode.role === "lan_contest"
                ? "Run this on your campus LAN machine now — the token hash is stored in Postgres and the raw token will not be shown again."
                : "Add these environment variables to your Cloud Replica deployment now — the raw token will not be shown again."}
            </p>
            {mintedNode.role === "lan_contest" && (
              <div
                role="group"
                aria-label="LAN Arena launch method"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(["docker", "portableLinux", "portableWin"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={lanLaunchMode === mode}
                    onClick={() => {
                      setLanLaunchMode(mode);
                      setCopiedCmd(false);
                    }}
                    className={`min-h-8 border-2 px-2.5 py-1 font-mono text-xs font-bold transition-colors ${FOCUS_RING} ${
                      lanLaunchMode === mode
                        ? "border-acm bg-acm/12 text-title"
                        : "border-control/70 bg-surface text-ink/80 hover:border-acm"
                    }`}
                  >
                    {LAN_LAUNCH_LABELS[mode]}
                  </button>
                ))}
              </div>
            )}
            <pre
              tabIndex={0}
              aria-label="Node join snippet"
              className={`overflow-x-auto border border-control/70 bg-surface p-2.5 font-mono text-[11px] text-ink select-all ${FOCUS_RING}`}
            >
              <code>{launchCommand}</code>
            </pre>
          </div>
        )}
      </form>

      {/* Peer nodes topology table */}
      {topology.peers.length === 0 ? (
        <div className="border border-dashed border-control/70 bg-surface/60 p-4 text-center font-term text-sm text-ink/80">
          No peer LAN or Cloud Replica Arena nodes registered yet. Mint a token above to spin up an offline-ready campus failover node.
        </div>
      ) : (
        <div
          tabIndex={0}
          aria-label="Registered Arena peer nodes table"
          className={`overflow-x-auto border border-control/70 bg-panel ${FOCUS_RING}`}
        >
          <table className="w-full text-left font-mono text-xs">
            <caption className="sr-only">Registered Cloud Replica and Slim LAN Arena nodes</caption>
            <thead className="border-b border-line bg-surface/80 text-[11px] uppercase text-ink/80">
              <tr>
                <th scope="col" className="px-3 py-2">Node</th>
                <th scope="col" className="px-3 py-2 whitespace-nowrap">Role</th>
                <th scope="col" className="px-3 py-2 whitespace-nowrap">Status</th>
                <th scope="col" className="px-3 py-2 whitespace-nowrap">Sync Lag</th>
                <th scope="col" className="px-3 py-2 whitespace-nowrap">Last Seen</th>
                <th scope="col" className="px-3 py-2 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {topology.peers.map((peer) => {
                const badge = PEER_HEALTH_BADGE[peer.health];
                const isConfirming = confirmRevokeId === peer.nodeId;
                const isRevoking = busyKey === `revoke:${peer.nodeId}`;
                const canRevoke =
                  peer.status !== "revoked" && (canManageGlobal || peer.scopedContestId !== null);

                return (
                  <tr key={peer.nodeId}>
                    <td className="px-3 py-2">
                      <div className="font-bold text-title">{peer.name}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink/75">
                        <span>{peer.nodeId}</span>
                        <span className="border border-control/70 bg-surface px-1 py-0 text-[10px]">
                          {peer.scopedContestId === null ? "Global" : "This contest"}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-ink">
                      {peer.role === "lan_contest"
                        ? "LAN Contest"
                        : peer.role === "cloud_replica"
                          ? "Cloud Replica"
                          : "Cloud Primary"}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={`inline-block border px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums text-ink/85">
                      {peer.eventLag === 0 ? "In sync" : `${peer.eventLag} behind`}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums text-ink/80">
                      {formatRelativeAgo(peer.lastSeenAtIso, serverNowMs)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {canRevoke ? (
                        isConfirming ? (
                          <div
                            role="group"
                            aria-label={`Confirm revoking ${peer.name}`}
                            className="inline-flex flex-wrap items-center justify-end gap-1.5"
                          >
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Confirm revoke cluster node ${peer.name}`}
                              onClick={() => handleRevokeNode(peer.nodeId)}
                              className={`min-h-8 border-2 border-signal bg-signal px-2 py-0.5 text-[11px] font-bold text-white disabled:opacity-50 ${FOCUS_RING}`}
                            >
                              {isRevoking ? "Revoking…" : "Confirm Revoke"}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setConfirmRevokeId(null)}
                              className={`min-h-8 border border-control/70 bg-surface px-2 py-0.5 text-[11px] font-bold text-ink disabled:opacity-50 ${FOCUS_RING}`}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Revoke cluster node ${peer.name}`}
                            onClick={() => setConfirmRevokeId(peer.nodeId)}
                            className={`min-h-8 border border-signal/70 bg-surface px-2.5 py-0.5 text-[11px] font-bold text-signal hover:border-signal disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            Revoke
                          </button>
                        )
                      ) : (
                        <span className="text-[11px] text-ink/75">
                          {peer.status === "revoked" ? "Revoked" : "Global · read-only"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pendingProtectionNext !== null && (() => {
        const copy = confirmIcpcProtectionMode(pendingProtectionNext);
        return (
          <ConfirmModal
            open
            title={copy.title}
            message={copy.message}
            confirmLabel={copy.confirmLabel}
            danger={copy.danger}
            confirmDisabled={busy}
            onCancel={() => setPendingProtectionNext(null)}
            onConfirm={() => {
              const next = pendingProtectionNext;
              setPendingProtectionNext(null);
              executeToggleProtection(next);
            }}
          />
        );
      })()}
    </section>
  );
}
