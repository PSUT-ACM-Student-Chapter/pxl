"use client";

import { useCallback, useEffect, useState } from "react";
import type { Pc2HealthCheckResult, Pc2ServiceKey } from "@/lib/pc2-config";

export type Pc2EndpointCard = {
  key: Pc2ServiceKey;
  title: string;
  description: string;
  envName: string;
  exampleUrl: string;
  cta: string;
  url: string | null;
};

type HealthPayload = {
  ok: boolean;
  checkedAt?: string;
  services?: Record<Pc2ServiceKey, Pc2HealthCheckResult>;
};

const BADGE_CLASS: Record<Pc2HealthCheckResult["state"], string> = {
  online: "bg-phosphor text-console",
  down: "bg-signal text-white",
  degraded: "bg-amber text-console",
  unconfigured: "bg-panel text-ink/50",
};

export function Pc2LaunchpadStatus({ endpoints }: { endpoints: Pc2EndpointCard[] }) {
  const [services, setServices] = useState<Partial<Record<Pc2ServiceKey, Pc2HealthCheckResult>>>({});
  const [checking, setChecking] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  const runProbe = useCallback(async (signal?: AbortSignal) => {
    setChecking(true);
    setProbeError(null);
    try {
      const res = await fetch("/api/icpc/pc2/health", { cache: "no-store", signal });
      if (!res.ok) {
        setProbeError(`Health check failed (HTTP ${res.status}).`);
        return;
      }
      const data = (await res.json()) as HealthPayload;
      if (data.ok && data.services) {
        setServices(data.services);
      } else {
        setProbeError("Unexpected health probe response.");
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setProbeError("Could not reach health probe endpoint.");
      }
    } finally {
      if (!signal?.aborted) {
        setChecking(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void runProbe(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [runProbe]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink/80">
          Standalone <strong>PC²</strong> backup stack (no Arena SSO or database integration). Uses its own Traefik Basic Auth, VNC, and PC²
          contest credentials.
        </p>
        <button
          type="button"
          onClick={() => void runProbe()}
          disabled={checking}
          className="btn btn-ghost text-xs"
        >
          {checking ? "CHECKING…" : "CHECK STATUS ↻"}
        </button>
      </div>

      {probeError && (
        <p role="alert" className="font-term text-base text-signal">
          &gt; {probeError}
        </p>
      )}

      <div className="space-y-3">
        {endpoints.map((ep) => {
          const result = services[ep.key];
          const badgeState = !ep.url ? "unconfigured" : result?.state;
          const badgeLabel = !ep.url
            ? "UNCONFIGURED"
            : result
              ? `${result.label}${result.latencyMs !== null ? ` · ${result.latencyMs}ms` : ""}`
              : checking
                ? "CHECKING…"
                : "UNKNOWN";

          return (
            <div
              key={ep.key}
              className="flex flex-wrap items-center justify-between gap-4 border-[3px] border-line bg-surface p-3"
            >
              <div className="min-w-56 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-pixel text-[9px] tracking-wider text-title">{ep.title}</p>
                  <span
                    className={`border-2 border-line px-2 py-0.5 font-pixel text-[8px] ${
                      badgeState ? BADGE_CLASS[badgeState] : "bg-panel text-ink/70"
                    }`}
                  >
                    {badgeLabel}
                  </span>
                </div>
                <p className="text-sm text-ink/80">{ep.description}</p>
                {ep.url ? (
                  <p className="break-all font-term text-lg text-acm-dark">&gt; target: {ep.url}</p>
                ) : (
                  <p className="font-term text-lg text-signal">
                    &gt; not configured yet: set <code className="font-mono text-xs">{ep.envName}={ep.exampleUrl}</code> in Coolify.
                  </p>
                )}
              </div>

              {ep.url ? (
                <a href={ep.url} target="_blank" rel="noopener noreferrer" className="btn">
                  {ep.cta}
                </a>
              ) : (
                <span className="border-[3px] border-line bg-panel px-3 py-2 font-pixel text-[9px] text-ink/50">UNCONFIGURED</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
