"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CampusLanProbeStatus =
  | "not_configured"
  | "probing"
  | "reachable"
  | "blocked";

export type CampusLanProbeResult = {
  status: CampusLanProbeStatus;
  lanUrl: string | null;
  latencyMs: number | null;
  label: string;
  reprobe: () => void;
};

const DEFAULT_PROBE_TIMEOUT_MS = 500;

/**
 * Validate that a configured LAN origin is a clean http(s) URL before probing.
 */
export function normalizeLanProbeOrigin(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Lightweight 500ms browser-side Campus LAN reachability probe (#832 / #643).
 * Because the Cloud VPS cannot directly probe private campus 10.x.x.x LAN IPs,
 * Admin Studio and Contest Hub run this probe from the user's browser so
 * VLAN/Wi-Fi-isolated clients explicitly show "LAN blocked on this network — using Cloud".
 */
export function useCampusLanProbe(
  rawLanUrl: string | null | undefined,
  opts?: { timeoutMs?: number; enabled?: boolean },
): CampusLanProbeResult {
  const lanOrigin = normalizeLanProbeOrigin(rawLanUrl);
  const enabled = opts?.enabled ?? true;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const [probeSeq, setProbeSeq] = useState(0);
  const [result, setResult] = useState<{
    status: CampusLanProbeStatus;
    latencyMs: number | null;
  }>(() => ({
    status: lanOrigin && enabled ? "probing" : "not_configured",
    latencyMs: null,
  }));
  const seqRef = useRef(0);

  const reprobe = useCallback(() => {
    setProbeSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!lanOrigin || !enabled) {
      const t = setTimeout(() => setResult({ status: "not_configured", latencyMs: null }), 0);
      return () => clearTimeout(t);
    }

    const mySeq = ++seqRef.current;
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), timeoutMs);
    const started = performance.now();

    const startTick = setTimeout(() => {
      if (seqRef.current === mySeq) {
        setResult({ status: "probing", latencyMs: null });
      }
      void fetch(`${lanOrigin}/api/health`, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        credentials: "omit",
        signal: ac.signal,
      })
        .then((res) => {
          if (seqRef.current !== mySeq) return;
          const ms = Math.max(1, Math.round(performance.now() - started));
          if (res.ok) {
            setResult({ status: "reachable", latencyMs: ms });
          } else {
            setResult({ status: "blocked", latencyMs: ms });
          }
        })
        .catch(() => {
          if (seqRef.current !== mySeq) return;
          setResult({ status: "blocked", latencyMs: null });
        })
        .finally(() => {
          window.clearTimeout(timer);
        });
    }, 0);

    return () => {
      clearTimeout(startTick);
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [lanOrigin, enabled, timeoutMs, probeSeq]);

  const label =
    result.status === "reachable"
      ? `LAN reachable (${result.latencyMs ?? 1}ms)`
      : result.status === "blocked"
        ? "LAN blocked on this network — using Cloud"
        : result.status === "probing"
          ? "Probing Campus LAN…"
          : "Cloud direct (no LAN URL configured)";

  return {
    status: result.status,
    lanUrl: lanOrigin,
    latencyMs: result.latencyMs,
    label,
    reprobe,
  };
}
