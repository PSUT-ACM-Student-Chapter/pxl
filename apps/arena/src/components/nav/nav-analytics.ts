"use client";

import { captureArenaEvent } from "@/components/PostHogAnalytics";
import {
  sanitizeNavTarget,
  type NavLayoutVariant,
  type NavMruVariant,
} from "@/lib/nav-quick-access";

export type { NavLayoutVariant, NavMruVariant };

export type NavSurface =
  | "topbar"
  | "rail"
  | "sidebar"
  | "drawer"
  | "hybrid_strip"
  | "top_mru";

export function trackNavOpened(props: {
  layoutVariant: NavLayoutVariant;
  mruVariant: NavMruVariant;
  surface: NavSurface;
  group?: string;
}) {
  captureArenaEvent("nav_opened", {
    layout_variant: props.layoutVariant,
    mru_variant: props.mruVariant,
    surface: props.surface,
    ...(props.group ? { group: props.group } : {}),
  });
}

export function trackNavClicked(props: {
  layoutVariant: NavLayoutVariant;
  mruVariant: NavMruVariant;
  surface: NavSurface;
  targetPath: string;
  group?: string;
  timeOpenMs?: number;
  isPinned?: boolean;
  isRecent?: boolean;
}) {
  const cleanTarget = sanitizeNavTarget(props.targetPath);
  captureArenaEvent("nav_clicked", {
    layout_variant: props.layoutVariant,
    mru_variant: props.mruVariant,
    surface: props.surface,
    target_path: cleanTarget,
    ...(props.group ? { group: props.group } : {}),
    ...(props.timeOpenMs != null && props.timeOpenMs >= 0
      ? { time_open_ms: Math.min(600_000, Math.round(props.timeOpenMs)) }
      : {}),
    ...(props.isPinned != null ? { is_pinned: props.isPinned } : {}),
    ...(props.isRecent != null ? { is_recent: props.isRecent } : {}),
  });
}

export function trackNavAbandoned(props: {
  layoutVariant: NavLayoutVariant;
  mruVariant: NavMruVariant;
  surface: NavSurface;
  group?: string;
  timeOpenMs?: number;
}) {
  captureArenaEvent("nav_abandoned", {
    layout_variant: props.layoutVariant,
    mru_variant: props.mruVariant,
    surface: props.surface,
    ...(props.group ? { group: props.group } : {}),
    ...(props.timeOpenMs != null && props.timeOpenMs >= 0
      ? { time_open_ms: Math.min(600_000, Math.round(props.timeOpenMs)) }
      : {}),
  });
}

export function trackNavFeedback(props: {
  layoutVariant: NavLayoutVariant;
  mruVariant: NavMruVariant;
  vote: "like" | "prefer_classic";
}) {
  captureArenaEvent("nav_experiment_feedback", {
    layout_variant: props.layoutVariant,
    mru_variant: props.mruVariant,
    vote: props.vote,
  });
}
