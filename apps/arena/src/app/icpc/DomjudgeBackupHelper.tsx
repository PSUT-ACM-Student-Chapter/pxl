"use client";

import Link from "next/link";
import { useState } from "react";

export type DomjudgeBackupContestOption = {
  slug: string;
  title: string;
  status: string;
  judgeBackend: "domjudge" | "native" | "shadow";
  domjudgeContestId: string | null;
};

const BACKEND_LABEL: Record<DomjudgeBackupContestOption["judgeBackend"], string> = {
  native: "NATIVE PXL (PRIMARY)",
  shadow: "SHADOW (NATIVE + DOMJUDGE MIRROR)",
  domjudge: "DOMJUDGE (LEGACY)",
};

const BACKEND_BADGE: Record<DomjudgeBackupContestOption["judgeBackend"], string> = {
  native: "bg-phosphor text-console border-line",
  shadow: "bg-amber text-console border-line",
  domjudge: "bg-panel text-ink border-line",
};

/**
 * Backup & emergency failover helper for DOMjudge (parallel to Pc2ExportHelper).
 * Lets admins inspect a contest's engine, download portable backup exports, or jump
 * straight to Admin Studio to toggle Shadow Mirroring or link a DOMjudge backup contest.
 */
export function DomjudgeBackupHelper({
  contests,
  canManage,
  domjudgeApiConfigured = false,
  domjudgeApiOnline = false,
}: {
  contests: DomjudgeBackupContestOption[];
  canManage: boolean;
  domjudgeApiConfigured?: boolean;
  domjudgeApiOnline?: boolean;
}) {
  const [selectedSlug, setSelectedSlug] = useState(contests[0]?.slug ?? "");
  const [downloading, setDownloading] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = contests.find((c) => c.slug === selectedSlug) ?? contests[0] ?? null;

  if (!canManage) {
    return (
      <p className="text-sm text-ink/75">
        Contest backup exports and Shadow Mirror failover controls are available to contest managers (
        <code className="font-mono text-xs">icpc.manage</code>).
      </p>
    );
  }

  if (contests.length === 0) {
    return (
      <p className="text-sm text-ink/75">
        No Arena ICPC contests exist yet. Create a contest on the{" "}
        <Link
          href="/icpc"
          className="font-bold text-acm-dark underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
        >
          Contests
        </Link>{" "}
        tab first.
      </p>
    );
  }

  async function handleExport(format: "json" | "xml" | "ghost" | "event-feed") {
    if (!selected || downloading !== null) return;
    const targetSlug = selected.slug;
    const targetTitle = selected.title;
    setDownloading(format);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch(
        `/api/icpc/${encodeURIComponent(targetSlug)}/export?format=${encodeURIComponent(format)}`,
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? `Export failed (HTTP ${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const safeSlug = targetSlug.replace(/[^a-zA-Z0-9_-]/g, "") || "contest";
      const ext =
        format === "json"
          ? "contest.json"
          : format === "xml"
            ? "contest.xml"
            : format === "event-feed"
              ? "event-feed.ndjson"
              : "ghost.dat";
      const filename = `${safeSlug}-${ext}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      try {
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
      } finally {
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      }
      setStatusMessage(`Downloaded ${filename} for "${targetTitle}".`);
    } catch {
      setError("Network error while downloading backup export.");
    } finally {
      setDownloading(null);
    }
  }

  const isNativeOrShadow = selected?.judgeBackend === "native" || selected?.judgeBackend === "shadow";
  const showEventFeed = Boolean(selected && (isNativeOrShadow || selected.domjudgeContestId));
  const canDownloadEventFeed = Boolean(
    selected && (isNativeOrShadow || (selected.domjudgeContestId && domjudgeApiConfigured && domjudgeApiOnline)),
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink/80">
        Export portable contest bundles and official CLICS Event Feeds (<code className="font-mono text-xs">.ndjson</code>,
        ready for <code className="font-mono text-xs">tools/resolver/pxl-resolver.sh</code> or ICPC Tools) directly from
        Arena&apos;s authoritative database even while DOMjudge is offline, or switch a contest into{" "}
        <strong>Shadow Mode</strong> in Admin Studio.
      </p>

      <div className="space-y-1">
        <label htmlFor="dj-backup-contest" className="block font-term text-sm uppercase text-ink/75">
          Arena ICPC Contest
        </label>
        <select
          id="dj-backup-contest"
          value={selected?.slug ?? ""}
          disabled={downloading !== null}
          onChange={(e) => {
            setSelectedSlug(e.target.value);
            setError(null);
            setStatusMessage(null);
          }}
          className="w-full border-2 border-control bg-surface px-3 py-2 font-term text-base disabled:opacity-60 focus-visible:outline-[3px] focus-visible:outline-amber focus-visible:outline-offset-2"
        >
          {contests.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.title} ({c.status})
            </option>
          ))}
        </select>
      </div>

      {selected && (
        <div className="space-y-3 border-[3px] border-line bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`border-2 px-2 py-0.5 font-pixel text-[8px] ${BACKEND_BADGE[selected.judgeBackend]}`}
              >
                {BACKEND_LABEL[selected.judgeBackend]}
              </span>
              <span className="font-mono text-xs text-ink/75">
                {selected.domjudgeContestId
                  ? `Backup CID: ${selected.domjudgeContestId}`
                  : "No DOMjudge backup linked (100% detached)"}
              </span>
            </div>
            <Link
              href={`/icpc/${encodeURIComponent(selected.slug)}/admin`}
              className="btn btn-primary min-h-8 text-xs"
            >
              CONFIGURE ENGINE IN ADMIN STUDIO →
            </Link>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={downloading !== null}
              aria-busy={downloading === "json"}
              onClick={() => void handleExport("json")}
              className="btn btn-ghost min-h-8 text-xs disabled:opacity-50"
            >
              {downloading === "json" ? "EXPORTING…" : "DOWNLOAD CONTEST JSON"}
            </button>
            <button
              type="button"
              disabled={downloading !== null}
              aria-busy={downloading === "xml"}
              onClick={() => void handleExport("xml")}
              className="btn btn-ghost min-h-8 text-xs disabled:opacity-50"
            >
              {downloading === "xml" ? "EXPORTING…" : "DOWNLOAD ICPC XML"}
            </button>
            <button
              type="button"
              disabled={downloading !== null}
              aria-busy={downloading === "ghost"}
              onClick={() => void handleExport("ghost")}
              className="btn btn-ghost min-h-8 text-xs disabled:opacity-50"
            >
              {downloading === "ghost" ? "EXPORTING…" : "DOWNLOAD GHOST .DAT"}
            </button>
            {showEventFeed && (
              <button
                type="button"
                disabled={downloading !== null || !canDownloadEventFeed}
                aria-busy={downloading === "event-feed"}
                aria-describedby={!canDownloadEventFeed ? "dj-event-feed-hint" : undefined}
                title={
                  canDownloadEventFeed
                    ? "Download official ICPC CLICS 2023-06 Event Feed (.ndjson) for offline pxl-resolver or ICPC Tools"
                    : "Requires DOMjudge API to be configured and online for legacy DOMjudge contests"
                }
                onClick={() => void handleExport("event-feed")}
                className={`btn btn-ghost min-h-8 text-xs disabled:opacity-50 ${
                  !canDownloadEventFeed ? "disabled:cursor-not-allowed" : ""
                }`}
              >
                {downloading === "event-feed"
                  ? "EXPORTING…"
                  : canDownloadEventFeed
                    ? "DOWNLOAD CLICS EVENT FEED"
                    : "CLICS EVENT FEED (API OFFLINE)"}
              </button>
            )}
          </div>
          {showEventFeed && !canDownloadEventFeed && (
            <p id="dj-event-feed-hint" className="font-mono text-[11px] text-ink/70">
              Legacy DOMjudge contests require the DOMjudge API to be configured and online to export the CLICS feed.
            </p>
          )}
        </div>
      )}

      {statusMessage && (
        <p role="status" aria-live="polite" className="border-2 border-acm bg-acm/10 px-3 py-2 font-mono text-xs font-bold text-acm-dark">
          {statusMessage}
        </p>
      )}

      {error && (
        <p role="alert" className="border-2 border-signal bg-signal/10 px-3 py-2 font-mono text-xs font-bold text-signal">
          {error}
        </p>
      )}
    </div>
  );
}
