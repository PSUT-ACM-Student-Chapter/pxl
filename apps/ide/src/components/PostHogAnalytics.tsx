"use client";

import { usePathname, useSearchParams } from "next/navigation";
import type { PostHog } from "posthog-js";
import { Suspense, useEffect, useRef } from "react";

let clientPromise: Promise<PostHog> | null = null;
let loadedClient: PostHog | null = null;

type Props = {
  apiKey: string;
  uiHost: string;
};

const URL_KEYS = ["$current_url", "$referrer", "$initial_current_url", "$session_entry_url"] as const;

/** Strip `#hash` from URLs — IDE share links carry compressed source code in the fragment. */
function stripHash(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const idx = value.indexOf("#");
  return idx === -1 ? value : value.slice(0, idx);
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
        disable_capture_url_hashes: true,
        persistence: "localStorage",
        person_profiles: "identified_only",
        property_denylist: ["$ip"],
        session_recording: {
          maskAllInputs: true,
          maskTextSelector: "[data-ph-mask], .ph-mask",
        },
        before_send: (event) => {
          if (event?.properties) {
            for (const key of URL_KEYS) {
              if (key in event.properties) {
                event.properties[key] = stripHash(event.properties[key]);
              }
            }
          }
          return event;
        },
      });
      posthog.register({ app: "ide" });
      loadedClient = posthog;
      return posthog;
    });
  }
  return clientPromise;
}

/** Fire a named IDE interaction event (no-op when analytics is not configured). */
export function captureIdeEvent(event: string, properties?: Record<string, string | number | boolean>) {
  if (loadedClient) {
    loadedClient.capture(event, properties);
    return;
  }
  if (clientPromise) {
    void clientPromise.then((ph) => ph.capture(event, properties));
  }
}

function Tracker({ apiKey, uiHost }: Props) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const lastUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname) return;
    let cancelled = false;
    void getClient(apiKey, uiHost).then((ph) => {
      if (cancelled) return;
      const url = `${window.location.origin}${pathname}${search ? `?${search}` : ""}`;
      if (lastUrl.current === url) return;
      lastUrl.current = url;
      ph.capture("$pageview", { $current_url: url });
    });
    return () => {
      cancelled = true;
    };
  }, [apiKey, uiHost, pathname, search]);

  return null;
}

/**
 * Anonymous PostHog analytics for PXL IDE: UI heatmaps, button click rates,
 * dead clicks, and masked session replays. Source code, stdin/expected inputs,
 * program output, and share-link `#hash` fragments are never captured.
 */
export function PostHogAnalytics({ apiKey, uiHost }: Props) {
  if (!apiKey) return null;
  return (
    <Suspense fallback={null}>
      <Tracker apiKey={apiKey} uiHost={uiHost} />
    </Suspense>
  );
}
