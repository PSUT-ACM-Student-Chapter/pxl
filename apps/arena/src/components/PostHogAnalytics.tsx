"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { PostHog } from "posthog-js";
import { Suspense, useEffect, useRef } from "react";

let clientPromise: Promise<PostHog> | null = null;
let loadedClient: PostHog | null = null;

type Props = {
  apiKey: string;
  uiHost: string;
  signedIn: boolean;
  /** Skip tracking for committee QA / test accounts so they don't skew metrics. */
  disabled?: boolean;
};

function isSensitiveRoute(pathname: string | null): boolean {
  return Boolean(pathname && (pathname.startsWith("/admin") || pathname.startsWith("/contest-mode")));
}

function getClient(apiKey: string, uiHost: string): Promise<PostHog> {
  if (!clientPromise) {
    clientPromise = import("posthog-js").then(({ default: posthog }) => {
      posthog.init(apiKey, {
        api_host: "/ingest",
        ui_host: uiHost,
        autocapture: true,
        capture_pageview: false,
        capture_pageleave: true,
        capture_dead_clicks: true,
        capture_heatmaps: true,
        mask_all_text: true,
        persistence: "localStorage",
        person_profiles: "identified_only",
        property_denylist: ["$ip"],
        session_recording: {
          maskAllInputs: true,
          maskTextSelector: "*",
        },
      });
      loadedClient = posthog;
      return posthog;
    });
  }
  return clientPromise;
}

/** Fire a named Arena interaction event (no-op when analytics is not configured or opted out). */
export function captureArenaEvent(event: string, properties?: Record<string, string | number | boolean>) {
  if (loadedClient) {
    if (!loadedClient.has_opted_out_capturing()) loadedClient.capture(event, properties);
    return;
  }
  if (clientPromise) {
    void clientPromise.then((ph) => {
      if (!ph.has_opted_out_capturing()) ph.capture(event, properties);
    });
  }
}

function Tracker({ apiKey, uiHost, signedIn, disabled = false }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const lastUrl = useRef<string | null>(null);
  const paused = disabled || isSensitiveRoute(pathname);

  useEffect(() => {
    let cancelled = false;
    if (paused) {
      if (clientPromise) {
        void clientPromise.then((ph) => {
          if (cancelled) return;
          ph.opt_out_capturing();
          ph.stopSessionRecording();
        });
      }
      return () => {
        cancelled = true;
      };
    }

    void getClient(apiKey, uiHost).then((ph) => {
      if (cancelled) return;
      if (ph.has_opted_out_capturing()) {
        ph.opt_in_capturing();
        ph.startSessionRecording();
      }
      ph.register({ app: "arena", signed_in: signedIn });
      if (!pathname) return;
      const url = `${window.location.origin}${pathname}${search ? `?${search}` : ""}`;
      if (lastUrl.current === url) return;
      lastUrl.current = url;
      ph.capture("$pageview", { $current_url: url });
    });

    return () => {
      cancelled = true;
    };
  }, [apiKey, uiHost, signedIn, paused, pathname, search]);

  return null;
}

/**
 * Anonymous PostHog analytics for PXL Arena: click/scroll heatmaps, autocaptured
 * click rates, dead clicks, navigation funnels, and fully masked session replays.
 * Routed through `/ingest` so CSP stays tight and no session cookies leave the server.
 */
export function PostHogAnalytics(props: Props) {
  if (!props.apiKey) return null;
  return (
    <Suspense fallback={null}>
      <Tracker {...props} />
    </Suspense>
  );
}
