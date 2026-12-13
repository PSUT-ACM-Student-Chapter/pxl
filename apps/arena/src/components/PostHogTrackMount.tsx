"use client";

import { useEffect, useRef } from "react";
import { captureArenaEvent } from "@/components/PostHogAnalytics";

/** Zero-render helper for Server Components to capture a client event once on mount. */
export function PostHogTrackMount({
  event,
  properties,
}: {
  event: string;
  properties?: Record<string, unknown>;
}) {
  const sentRef = useRef(false);
  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;
    captureArenaEvent(event, properties);
  }, [event, properties]);
  return null;
}
