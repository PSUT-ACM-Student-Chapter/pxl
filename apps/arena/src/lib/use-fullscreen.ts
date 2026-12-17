"use client";

import { useCallback, useSyncExternalStore } from "react";

function subscribeFullscreen(onStoreChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onStoreChange);
  return () => document.removeEventListener("fullscreenchange", onStoreChange);
}

function getFullscreenSnapshot(): boolean {
  return typeof document !== "undefined" && Boolean(document.fullscreenElement);
}

const getFullscreenServerSnapshot = () => false;

export function useFullscreen() {
  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenSnapshot,
    getFullscreenServerSnapshot,
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  }, []);

  return { isFullscreen, toggleFullscreen };
}
